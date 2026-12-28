"""Only synthetic admins, a temporary database and the local desktop transport."""
from io import BytesIO
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import threading
import unittest
import uuid
from wsgiref.simple_server import make_server

from approval_demo import ADMIN, ApprovalDemo
from notchshare import BASE, Quiet, SCOPES, dump


class Approval(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(TemporaryDirectory()))
        self.admins = {'reviewer', 'other'}
        self.app = ApprovalDemo(self.directory, 'example.org', is_admin=self.admins.__contains__)

    def call(self, path, *, method='POST', status=200, payload=None, auth='', actor=None, **env):
        data = dump(payload or {}).encode()
        if actor:
            env.update({'notchshare.admin_id': actor, 'notchshare.csrf_verified': True})
        env.update({'PATH_INFO': path, 'REQUEST_METHOD': method, 'HTTP_AUTHORIZATION': auth,
                    'CONTENT_TYPE': 'application/json', 'CONTENT_LENGTH': str(len(data)),
                    'wsgi.input': BytesIO(data)})
        headers = {}
        def start(text, values):
            self.assertEqual(int(text[:3]), status)
            headers.update(values)
        result = json.loads(b''.join(self.app(env, start)))
        self.assertIn('no-store', headers['Cache-Control'])
        if path == ADMIN + 'connect' and status == 200:
            self.assertIn('.notchshare', headers['Content-Disposition'])
            self.assertEqual(set(result), {'code', 'schema', 'endpoint'})
        return result

    def login(self, actor='reviewer', scopes=SCOPES):
        invite = self.call(ADMIN + 'connect', actor=actor)
        data = {'code': invite['code'], 'scopes': scopes}
        grant = self.call(BASE + 'enroll', payload=data)
        self.assertEqual(grant['scopes'], scopes)
        self.call(BASE + 'enroll', payload=data, status=401)
        return 'Bearer ' + grant['token']

    def test_admin_boundary(self):
        for op in ('connect', 'request', 'results'):
            path = ADMIN + op
            self.call(path, method='GET', actor='reviewer', status=405)
            self.call(path, actor='visitor', status=403)
            self.call(path, status=403, **{'notchshare.admin_id': 'reviewer'})
            self.call(path, status=403, HTTP_NOTCHSHARE_ADMIN_ID='reviewer',
                      HTTP_NOTCHSHARE_CSRF_VERIFIED='true', payload={'actor': 'reviewer'})
        invite = self.call(ADMIN + 'connect', actor='reviewer')
        self.admins.remove('reviewer')
        self.call(BASE + 'enroll', payload={'code': invite['code'], 'scopes': SCOPES}, status=403)

    def test_visibility_replay_and_revocation(self):
        auth, other, readonly = self.login(), self.login('other'), self.login(scopes=['status'])
        job = self.call(ADMIN + 'request', actor='reviewer')
        action = {'task_id': job['task_id'], 'revision': 1, 'request_id': str(uuid.uuid4()), 'option': 'deny'}
        def snapshot(key):
            return self.call(BASE + 'snapshot', method='GET', auth=key)
        task, = snapshot(auth)['tasks']
        self.assertIn('example.org', task['body'])
        self.assertIn('小林', task['title'])
        self.assertTrue(all(option['confirm'] for option in task['options']))
        for key in (readonly, other):
            self.assertEqual(snapshot(key)['tasks'], [])
            self.call(BASE + 'action', payload=action, auth=key, status=403 if key == readonly else 410)
        for _ in range(2):
            self.call(BASE + 'action', payload=action, auth=auth, status=202)
        self.call(BASE + 'action', payload={**action, 'option': 'allow'}, auth=auth, status=409)
        self.assertEqual(snapshot(auth)['tasks'], [])
        receipts = snapshot(auth)['receipts']
        self.assertEqual(receipts, [{**job, 'request_id': action['request_id'], 'state': 'rejected'}])
        self.assertEqual(self.call(ADMIN + 'results', actor='reviewer')['receipts'], receipts)
        self.assertEqual(self.call(ADMIN + 'results', actor='other')['receipts'], [])
        self.admins.remove('reviewer')
        self.call(BASE + 'snapshot', method='GET', auth=auth, status=403)
        self.call(BASE + 'action', payload=action, auth=auth, status=403)

    def test_desktop_confirmation_and_final_receipts(self):
        invite = self.call(ADMIN + 'connect', actor='reviewer')
        path = self.directory / 'approval.notchshare'
        path.write_text(dump(invite), encoding='utf-8')
        jobs = {self.call(ADMIN + 'request', actor='reviewer')['task_id'] for _ in range(2)}
        with make_server('127.0.0.1', 0, self.app, handler_class=Quiet) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                subprocess.run(['node', str(Path(__file__).with_name('client-test.cjs')),
                                str(path), str(server.server_port), 'approval-demo'], timeout=20, check=True)
            finally:
                server.shutdown()
                worker.join()
        results = self.call(ADMIN + 'results', actor='reviewer')['receipts']
        self.assertEqual({row['task_id'] for row in results}, jobs)
        self.assertEqual([row['state'] for row in results], ['rejected', 'accepted'])
