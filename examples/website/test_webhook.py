"""Exercise the actual CLI with a synthetic HTTPS transport. No external requests."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
import unittest
from unittest.mock import patch

from check_webhook import HOST, main


EVENT = 'ns-check-' + '1' * 32
PATH = '/v1/push/' + 'a' * 64
URL = 'https://' + HOST + PATH


class WebhookCheck(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, NOTCHSHARE_WEBHOOK_URL=URL))
        self.https = self.enterContext(patch('check_webhook.HTTPSConnection'))
        self.connection = self.https.return_value
        self.reply = self.connection.getresponse.return_value
        self.reply.status = 200
        self.reply.read.return_value = b'{"delivered":true}'

    def run_check(self, event=EVENT, domain='status.example.org', *, ok=False):
        output = StringIO()
        with redirect_stdout(output), redirect_stderr(output):
            code = main([event, domain])
        self.assertNotIn(PATH, output.getvalue())
        self.assertEqual(code, 0 if ok else 1)
        return json.loads(output.getvalue())

    def test_check_message_and_confirmation(self):
        self.assertEqual(self.run_check(ok=True), {'http': 200, 'delivered': True})
        self.https.assert_called_once_with(HOST, timeout=11)
        method, path, payload, headers = self.connection.request.call_args.args
        self.assertEqual((method, path, headers), ('POST', PATH, {'Content-Type': 'application/json'}))
        self.assertEqual(json.loads(payload), {
            'title': '网站通知测试', 'message': 'status.example.org 的网站后台已发起通知测试。',
            'level': 'info', 'event_id': EVENT,
        })
        self.connection.close.assert_called_once()

    def test_wrong_status_no_redirect_or_body_echo(self):
        for status in (202, 302, 307, 429, 503):
            self.reply.status = status
            self.assertEqual(self.run_check(), {'http': status, 'error': 'unconfirmed'})
        self.assertEqual(self.connection.request.call_count, 5)
        self.reply.read.assert_not_called()
        for bad in (b'{"delivered":false}', b'{"delivered":"true"}', b'{"delivered":1}', b'[]',
                    URL.encode(), b'\xff', b'{"delivered":true}' + b' ' * 8192):
            self.reply.status = 200
            self.reply.read.return_value = bad
            self.assertEqual(self.run_check(), {'http': 200, 'error': 'unconfirmed'})
        self.connection.request.side_effect = TimeoutError(URL)
        self.assertEqual(self.run_check(), {'error': 'connection_unconfirmed'})

    def test_validate_before_network(self):
        for value in ('', URL.replace('https:', 'http:'), URL + '?leak', URL + '#hi',
                      URL.replace(HOST, HOST + '.example.org'), URL.replace(HOST, HOST + '@example.org')):
            with patch.dict(os.environ, NOTCHSHARE_WEBHOOK_URL=value):
                self.assertEqual(self.run_check(), {'error': 'invalid_webhook'})
        for event in (EVENT[:-1], EVENT + '\n', 'ns-check-' + 'A' * 32):
            self.assertEqual(self.run_check(event), {'error': 'invalid_event_or_domain'})
        for domain in ('', URL, 'example.org\n', 'user@example.org'):
            self.assertEqual(self.run_check(domain=domain), {'error': 'invalid_event_or_domain'})
        self.https.assert_not_called()
