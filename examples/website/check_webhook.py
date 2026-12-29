"""Send one non-sensitive connectivity check. The webhook is never a CLI argument."""
from contextlib import closing
from http.client import HTTPSConnection
import json
import os
import re
import sys


HOST = 'hook.tendercctegiec.top'
TARGET = re.compile(r'https://' + re.escape(HOST) + r'(/v1/push/[0-9a-f]{64})')
EVENT = re.compile(r'ns-check-[0-9a-f]{32}')
DOMAIN = re.compile(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]')


def probe(event_id, domain):
    target = TARGET.fullmatch(os.environ.get('NOTCHSHARE_WEBHOOK_URL', ''))
    if not target:
        return {'error': 'invalid_webhook'}
    if not EVENT.fullmatch(event_id) or len(domain) > 253 or not DOMAIN.fullmatch(domain):
        return {'error': 'invalid_event_or_domain'}
    payload = json.dumps({
        'title': '网站通知测试', 'message': f'{domain} 的网站后台已发起通知测试。',
        'level': 'info', 'event_id': event_id,
    }, ensure_ascii=False).encode('utf-8')
    # http.client verifies TLS and does not follow redirects. Never surface the
    # request path, a remote error body or a network exception to logs or chat.
    try:
        with closing(HTTPSConnection(HOST, timeout=11)) as conn:
            conn.request('POST', target[1], payload, {'Content-Type': 'application/json'})
            response = conn.getresponse()
            if response.status != 200:
                return {'http': response.status, 'error': 'unconfirmed'}
            data = response.read(8193)
            if len(data) <= 8192:
                try:
                    body = json.loads(data.decode('utf-8'))
                except (ValueError, RecursionError):
                    body = None
                if isinstance(body, dict) and body.get('delivered') is True:
                    return {'http': 200, 'delivered': True}
            return {'http': 200, 'error': 'unconfirmed'}
    except Exception:
        return {'error': 'connection_unconfirmed'}


def main(args):
    result = probe(*args) if len(args) == 2 else {'error': 'expected_event_id_and_domain'}
    print(json.dumps(result))
    return 0 if result.get('delivered') is True else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
