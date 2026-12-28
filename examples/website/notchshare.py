"""NotchShare Site v2 server connector. Standard library, private SQLite storage.

Mount Connector as a WSGI app or serve the loopback demo behind an HTTPS proxy.
Issue pairing files ONLY from your authenticated admin backend, never public HTML.
"""
import argparse
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from http import HTTPStatus
from urllib.parse import urlsplit
from wsgiref.simple_server import make_server, WSGIRequestHandler

BASE = '/notchshare/v2/'
KEY = re.compile(r'[A-Za-z0-9_-]{1,96}')
SCOPES = ['status', 'tasks']
SCHEMA = """
CREATE TABLE IF NOT EXISTS codes(digest TEXT PRIMARY KEY, actor TEXT, tasks INTEGER, expires INTEGER);
CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, token TEXT UNIQUE, actor TEXT, tasks INTEGER, expires INTEGER);
CREATE TABLE IF NOT EXISTS pages(id TEXT PRIMARY KEY, seq INTEGER, failures INTEGER, successes INTEGER, body TEXT);
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, actor TEXT, expires INTEGER, body TEXT);
CREATE TABLE IF NOT EXISTS receipts(device TEXT, request TEXT, task TEXT, digest TEXT, expires INTEGER, body TEXT,
   PRIMARY KEY(device,request));
"""


class Refuse(Exception):
    def __init__(self, status=400):
        self.status = status


def check(condition, status=400):
    if not condition:
        raise Refuse(status)


def dump(obj):
    return json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def stamp(seconds):
    return datetime.fromtimestamp(seconds, timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def clean(text, size=128):
    check(type(text) is str and 0 < len(text) <= size and text.strip() and
          not re.search(r'[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069\ud800-\udfff]', text))
    return text


def ident(text):
    check(isinstance(text, str) and KEY.fullmatch(text) and text not in
          ('constructor','__proto__','prototype','hasOwnProperty','valueOf','toString','isPrototypeOf',
           'toLocaleString','propertyIsEnumerable','__defineGetter__','__defineSetter__','__lookupGetter__','__lookupSetter__'))
    return text


class Connector:
    def __init__(self, database, name, *, authorize=None, handle=None, clock=time.time, can_connect=None):
        self.db = Path(database)
        self.name = clean(name)
        self.clock = clock
        self.authorize = authorize
        self.handle = handle
        self.can_connect = can_connect
        self.db.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if not self.db.exists():
            try:
                os.close(os.open(self.db, os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o600))
            except FileExistsError:
                pass
        if not self.db.is_file() or self.db.is_symlink():
            raise ValueError('invalid database location')
        if os.name != 'nt' and (self.db.stat().st_uid != os.getuid() or self.db.stat().st_mode & 0o077):
            raise ValueError('use a private database, mode 0600')
        with self.connect(False) as con:
            con.executescript(SCHEMA)

    @contextmanager
    def connect(self, write=True):
        con = sqlite3.connect(self.db, timeout=2, isolation_level=None)
        con.row_factory = sqlite3.Row
        try:
            con.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
            if write:
                now = int(self.clock())
                for name in ('codes','receipts','devices','jobs'):
                    con.execute('DELETE FROM '+name+' WHERE expires <= ?', (now,))
            yield con
            con.commit()
        except BaseException:
            con.rollback()
            raise
        finally:
            con.close()

    def check_actor(self, actor):
        """Optionally re-check site membership, including for read-only devices."""
        if self.can_connect is not None:
            check(self.can_connect(actor) is True, 403)

    def invite(self, origin, actor='owner', tasks=False):
        """Return a single-use file body to an authenticated administrator."""
        url = urlsplit(origin)
        if url.scheme!='https' or not url.hostname or url.port not in (None,443) or url.username is not None or url.password is not None or url.query or url.path not in ('','/') or url.fragment or not re.fullmatch('[A-Za-z0-9.-]+', url.hostname):
            raise ValueError('public HTTPS origin required')
        if tasks and (not self.authorize or not self.handle):
            raise ValueError('configure business authorization and handling before enabling tasks')
        self.check_actor(ident(actor))
        code = secrets.token_urlsafe(24)
        with self.connect() as con:
            con.execute('INSERT INTO codes VALUES(?,?,?,?)',(digest(code),actor,int(tasks),int(self.clock())+600))
        return {'schema':'notchshare.connect.v2','endpoint':'https://'+url.hostname+BASE,'code':code}

    def revoke(self, device):
        with self.connect() as con:
            con.execute('DELETE FROM devices WHERE id=?',(ident(device),))
            con.execute('DELETE FROM receipts WHERE device=?',(device,))

    def observe(self, key, name, sequence, outcome, reason='', path=''):
        """One monotonic sequence per completed scheduled run. Partial runs never count as failures."""
        ident(key)
        check(type(sequence) is int and 0 <= sequence < 2**63)
        check(outcome in ('ok','partial','failure','action'))
        now = int(self.clock())
        with self.connect() as con:
            old = con.execute('SELECT * FROM pages WHERE id=?',(key,)).fetchone()
            if old and old['seq'] >= sequence:
                return False
            check(old or con.execute('SELECT COUNT(*) FROM pages').fetchone()[0]<64)
            prev = json.loads(old['body']) if old else {}
            failures = (old['failures'] if old else 0)+1 if outcome=='failure' else 0
            successes = (old['successes'] if old else 0)+1 if outcome=='ok' else 0
            event = prev.get('incident_id')
            row = {'id':key,'name':clean(name),'state':'unknown','attention':'detail'}
            if prev.get('last_success_at'):
                row['last_success_at']=prev['last_success_at']
            if reason:
                row['reason'] = clean(reason,512)
            if path:
                check(re.fullmatch(r'/(?!/)[a-zA-Z0-9_./~-]{1,299}',path) and not {'.','..'} & set(path.split('/')))
                row['action_path']=path
            if outcome=='ok':
                row['last_success_at']=stamp(now)
                if not event or successes>=2:
                    row.update(state='ok',attention='healthy')
                    event = None
            elif outcome=='action' or failures>=2:
                event = event or uuid.uuid4().hex
                row.update(state='warning' if outcome=='action' else 'error',
                           attention='action' if outcome=='action' else 'failure',
                           checks=min(99999,max(1,failures)))
            else:
                row['state']='warning'
            if event:
                row.update(incident_id=event,since=prev.get('since',stamp(now)))
            con.execute('INSERT OR REPLACE INTO pages VALUES(?,?,?,?,?)',(key,sequence,failures,successes,dump(row)))
            return True

    def task(self, actor, title, *, kind='approval', body='', ttl=300, limit=80, job_id=None):
        """Request an authorized human decision. The handler performs business checks again."""
        check(kind in ('text','approval') and type(ttl) is int and 5<=ttl<=3600 and type(limit) is int and 1<=limit<=128)
        now = int(self.clock())
        task = {'id':ident(job_id or uuid.uuid4().hex),'title':clean(title),'kind':kind,
                'revision':1,'state':'pending','expires_at':stamp(now+ttl)}
        if body:task['body']=clean(body,512)
        if kind=='approval':
            task['options']=[{'id':'allow','label':'同意','style':'primary','confirm':True},
                             {'id':'deny','label':'拒绝','style':'danger','confirm':True}]
        else:
            task['input']={'max_length':limit}
        with self.connect() as con:
            check(con.execute('SELECT COUNT(*) FROM jobs WHERE actor=?',(ident(actor),)).fetchone()[0]<64)
            check(not con.execute('SELECT 1 FROM receipts WHERE task=?',(task['id'],)).fetchone(),409)
            con.execute('INSERT INTO jobs VALUES(?,?,?,?)',(task['id'],actor,now+ttl,dump(task)))
        return task['id']

    def enroll(self, payload):
        check(set(payload)=={'code','scopes'} and payload['scopes'] in (['status'],SCOPES))
        code=digest(clean(payload['code'],96))
        with self.connect() as con:
            now=int(self.clock())
            row=con.execute('SELECT * FROM codes WHERE digest=? AND expires>?',(code,now)).fetchone()
            check(row is not None,401)
            self.check_actor(row['actor'])
            use_tasks=bool(row['tasks'] and payload['scopes']==SCOPES and self.authorize and self.handle)
            device,token=uuid.uuid4().hex,secrets.token_urlsafe(32)
            con.execute('DELETE FROM codes WHERE digest=?',(code,))
            con.execute('INSERT INTO devices VALUES(?,?,?,?,?)',(device,digest(token),row['actor'],int(use_tasks),now+90*86400))
        return {'token':token,'scopes':SCOPES if use_tasks else ['status']}

    def device(self, con, auth):
        check(re.fullmatch(r'Bearer [A-Za-z0-9_-]{43}',auth),401)
        row=con.execute('SELECT * FROM devices WHERE token=? AND expires>?',
                        (digest(auth[7:]),int(self.clock()))).fetchone()
        check(row is not None,401)
        self.check_actor(row['actor'])
        return row

    def snapshot(self, auth):
        with self.connect(False) as con:
            row=self.device(con,auth)
            now=int(self.clock())
            status=[json.loads(r[0]) for r in con.execute('SELECT body FROM pages ORDER BY id')]
            tasks,receipts=[],[]
            if row['tasks'] and self.authorize and self.handle:
                for r in con.execute('SELECT body FROM jobs WHERE actor=? AND expires>? ORDER BY expires LIMIT 64',
                                     (row['actor'],now)):
                    task=json.loads(r[0])
                    if self.authorize(con,row['actor'],task['id']):
                        tasks.append(task)
                receipts=[json.loads(r[0]) for r in con.execute(
                    'SELECT body FROM receipts WHERE device=? AND expires>? ORDER BY rowid DESC LIMIT 64',(row['id'],now))]
            return {'schema':'notchshare.site.v2','site':{'name':self.name},'observed_at':stamp(now-now%30),
                    'ttl_seconds':120,'status':status,'tasks':tasks,'receipts':receipts}

    def submit(self, auth, payload):
        with self.connect() as con:
            row=self.device(con,auth)
            check(row['tasks'] and self.authorize and self.handle,403)
            actor,device=row['actor'],row['id']
            task=ident(payload.get('task_id'))
            check(self.authorize(con,actor,task),403)
            key=clean(payload.get('request_id'),36)
            check(str(uuid.UUID(key))==key and type(payload.get('revision')) is int)
            tag=hmac.new(auth.encode(),dump(payload).encode(),'sha256').hexdigest()
            prev=con.execute('SELECT * FROM receipts WHERE device=? AND request=?',(device,key)).fetchone()
            if prev:
                check(hmac.compare_digest(tag,prev['digest']),409)
                return {'accepted':True}
            now=int(self.clock())
            job=con.execute('SELECT * FROM jobs WHERE actor=? AND id=?',(actor,task)).fetchone()
            if not job:
                handled=con.execute('SELECT 1 FROM receipts WHERE task=?',(task,)).fetchone()
                raise Refuse(409 if handled else 410)
            item=json.loads(job['body'])
            check(job['expires']>now and payload['revision']==item['revision'],410)
            field='option' if item['kind']=='approval' else 'answer'
            check(set(payload)=={'task_id','revision','request_id',field})
            value=clean(payload[field],item.get('input',{}).get('max_length',128))
            if field=='option':check(value in ('allow','deny'))
            # A synchronous local transaction only. Never assume an outbound request succeeded.
            state=self.handle(con,actor,item,value,key)
            check(state in ('accepted','rejected'),500)
            con.execute('DELETE FROM jobs WHERE id=?',(task,))
            receipt={'task_id':task,'request_id':key,'revision':item['revision'],'state':state}
            con.execute('INSERT INTO receipts VALUES(?,?,?,?,?,?)',(device,key,task,tag,now+86400,dump(receipt)))
        return {'accepted':True}


    def __call__(self, env, start_response):
        status=200
        headers=[('Content-Type','application/json; charset=utf-8'),('Cache-Control','private, no-store'),
                 ('X-Content-Type-Options','nosniff'),('Vary','Authorization')]
        try:
            check(not env.get('QUERY_STRING'),400)
            path=env['PATH_INFO']
            check(path in [BASE+name for name in ('snapshot','action','enroll')],404)
            auth=env.get('HTTP_AUTHORIZATION','')
            if path==BASE+'snapshot':
                check(env['REQUEST_METHOD']=='GET',405)
                response=dump(self.snapshot(auth)).encode()
                tag='"'+hashlib.sha256(response).hexdigest()+'"'
                headers.append(('ETag',tag))
                if env.get('HTTP_IF_NONE_MATCH')==tag:
                    response=b''
                    status=304
            else:
                check(env['REQUEST_METHOD']=='POST',405)
                check(env.get('CONTENT_TYPE','').split(';')[0].strip().lower()=='application/json',415)
                length=int(env.get('CONTENT_LENGTH') or 0)
                check(0<length<=8192,413)
                data=json.loads(env['wsgi.input'].read(length).decode('utf-8'))
                check(type(data) is dict)
                if path==BASE+'enroll':
                    response=dump(self.enroll(data)).encode()
                else:
                    response=dump(self.submit(auth,data)).encode()
                    status=202
        except Refuse as e:
            response,status=b'{}',e.status
        except (ValueError,TypeError,RecursionError,OverflowError):
            response,status=b'{}',400
        except Exception:
            # Do not send diagnostics, database paths or business inputs to a client.
            response,status=b'{}',503
        if status!=304:headers.append(('Content-Length',str(len(response))))
        start_response(f'{status} {HTTPStatus(status).phrase}',headers)
        return [response]


class Quiet(WSGIRequestHandler):
    def log_message(self, *_args):
        pass


def main():
    parser=argparse.ArgumentParser(description='NotchShare website connector')
    parser.add_argument('--db',default='notchshare-data/state.sqlite3')
    parser.add_argument('--name',default='My website')
    sub=parser.add_subparsers(dest='command',required=True)
    serve=sub.add_parser('serve')
    serve.add_argument('--port',type=int,default=8765)
    pair=sub.add_parser('pair')
    pair.add_argument('origin')
    pair.add_argument('output',type=Path)
    publish=sub.add_parser('publish')
    publish.add_argument('key')
    publish.add_argument('title')
    publish.add_argument('sequence',type=int)
    publish.add_argument('outcome',choices=['ok','failure','partial','action'])
    publish.add_argument('--reason',default='')
    publish.add_argument('--path',default='')
    sub.add_parser('devices')
    sub.add_parser('revoke').add_argument('device')
    args=parser.parse_args()
    c=Connector(args.db,args.name)
    if args.command=='serve':
        with make_server('127.0.0.1',args.port,c,handler_class=Quiet) as server:
            print('Listening on loopback only',args.port,flush=True)
            server.serve_forever()
    elif args.command=='pair':
        if args.output.suffix!='.notchshare':parser.error('expected a .notchshare file')
        payload=c.invite(args.origin)
        with os.fdopen(os.open(args.output,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600),'w',encoding='utf8') as f:
            f.write(dump(payload)+'\n')
        print('Open this file in NotchShare within 10 minutes. Delete after pairing.')
    elif args.command=='publish':
        print('Saved' if c.observe(args.key,args.title,args.sequence,args.outcome,args.reason,args.path) else 'Already processed')
    elif args.command=='devices':
        with c.connect(False) as con:
            for d in con.execute('SELECT id,actor,tasks,expires FROM devices WHERE expires>?',(int(c.clock()),)):
                print(d['id'],d['actor'],'tasks' if d['tasks'] else 'status',stamp(d['expires']))
    elif args.command=='revoke':
        c.revoke(args.device)


if __name__=='__main__':
    main()
