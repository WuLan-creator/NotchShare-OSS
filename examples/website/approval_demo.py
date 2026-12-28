"""Isolated approval rehearsal. Mount behind the site's existing admin middleware.

Only trusted middleware can set the two non-HTTP WSGI keys below. No login
emulation, public invitation endpoint or real account write is provided.
"""
from http import HTTPStatus
import json
from pathlib import Path
import uuid

from check_webhook import DOMAIN
from notchshare import BASE, Connector, Refuse, check, digest, dump, ident


ADMIN = '/admin/notchshare/'


class ApprovalDemo:
    def __init__(self, private_dir, domain, *, is_admin):
        if not Path(private_dir).is_absolute() or not callable(is_admin):
            raise ValueError('private absolute directory and live admin check required')
        if len(domain) > 110 or not DOMAIN.fullmatch(domain):
            raise ValueError('use a trusted site hostname')
        self.domain = domain
        # Keep demo invitations, devices and receipts apart from real site data.
        self.site = Connector(
            Path(private_dir) / ('approval-demo-' + digest(domain) + '.sqlite3'),
            domain + ' · 审批演示', can_connect=is_admin,
            authorize=lambda con, actor, task: task.startswith('demo-'),
            handle=self._decide,
        )

    @staticmethod
    def _decide(con, actor, item, value, request_id):
        # Connector writes the receipt in its transaction. That is the only effect.
        check(item['kind'] == 'approval' and value in ('allow', 'deny'))
        return 'accepted' if value == 'allow' else 'rejected'

    def _admin(self, env, headers):
        path = env['PATH_INFO']
        check(path in (ADMIN + 'connect', ADMIN + 'request', ADMIN + 'results'), 404)
        check(env['REQUEST_METHOD'] == 'POST', 405)
        check(not env.get('QUERY_STRING'))
        actor = env.get('notchshare.admin_id')
        check(env.get('notchshare.csrf_verified') is True and isinstance(actor, str), 403)
        if path == ADMIN + 'connect':
            invitation = self.site.invite('https://' + self.domain, actor=actor, tasks=True)
            headers.append(('Content-Disposition', 'attachment; filename="approval.notchshare"'))
            return invitation
        self.site.check_actor(ident(actor))
        if path == ADMIN + 'request':
            key = self.site.task(
                actor, '演示访客小林申请查看示例报告', job_id='demo-' + uuid.uuid4().hex,
                body=f'站点 {self.domain}，请当前配对的管理员审批。仅记录测试结果，不改变真实账号权限。',
            )
            return {'task_id': key, 'revision': 1, 'state': 'pending'}
        with self.site.connect(False) as con:
            now = int(self.site.clock())
            rows = con.execute(
                'SELECT r.body FROM receipts r JOIN devices d ON r.device = d.id '
                'WHERE d.actor = ? AND d.expires > ? AND r.expires > ? ORDER BY r.rowid DESC LIMIT 64',
                (actor, now, now),
            )
            return {'receipts': [json.loads(row[0]) for row in rows]}

    def __call__(self, env, start_response):
        if env['PATH_INFO'].startswith(BASE):
            return self.site(env, start_response)
        headers = [('Content-Type', 'application/json; charset=utf-8'),
                   ('Cache-Control', 'private, no-store'), ('X-Content-Type-Options', 'nosniff')]
        try:
            data = dump(self._admin(env, headers)).encode('utf-8')
            status = 200
        except Refuse as exc:
            data, status = b'{}', exc.status
        except Exception:
            data, status = b'{}', 503
        headers.append(('Content-Length', str(len(data))))
        start_response(f'{status} {HTTPStatus(status).phrase}', headers)
        return [data]
