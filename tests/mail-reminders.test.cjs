'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
const {buildSync} = require('esbuild');

const workspace = path.resolve(__dirname, '../ui/eisland/src/renderer/components/workspace');
const bundle = buildSync({
  stdin: {resolveDir: workspace, contents: "export {MailAlerts} from './MailAlerts'; export {reminders} from './reminder-data';"},
  jsx: 'automatic', bundle: true, platform: 'node', format: 'cjs', write: false,
  external: ['react', 'react/*', '../../i18n'],
});
const output = {exports: {}};
const catalogs = {};
let locale;
const i18n = {
  addResourceBundle(language, ns, words) { catalogs[language] = words; },
  t(key) { return catalogs[locale][key]; },
};
vm.runInNewContext(bundle.outputFiles[0].text, {
  module: output, exports: output.exports, URL, require: name => name === '../../i18n' ? i18n : require(name),
});
const {reminders, MailAlerts} = output.exports;
const now = Date.UTC(2026, 5, 10);
const message = {accountId: 'private-account', id: 'private-id', unread: true, subject: 'Report <img src="private">',
  snippet: 'Ready & waiting.', from: 'Sender <sender@example.org>', date: now};

test('Mail reminders share the count, respect source and lock controls and survive DND', () => {
  const mailAlerts = [message, {...message, accountId: 'second'}, {...message, id: 'read', unread: false}];
  const state = {mailAlerts, desktop: {todos: [{id: 1, done: false}], prompts: [1]}};
  const view = reminders(state, {quiet: true}, now);
  assert.equal(view.total, 3);
  assert.deepEqual(Array.from(view.mail, item => item.accountId), ['private-account', 'second']);
  assert.equal(reminders(state, {mailNotices: false}, now).total, 1);
  assert.equal(reminders({...state, siteV2: {locked: true}}, {}, now).total, 0);
  assert.equal(reminders({...state, clipboard: {locked: true}}, {}, now).mail.length, 0);
  assert.equal(reminders({...state, mailAlerts: mailAlerts.slice(1)}, {}, now).total, 2);
});

test('Old HTTP login alerts cannot inflate mail and incident counts', () => {
  const origin = {mode: 'http', url: 'https://example.org/', checked: now, alerted: true};
  const sites = [
    {...origin, id: 'old', status: 'auth'}, {...origin, id: 'login', loginRedirect: true, status: 'redirect'},
    {...origin, id: 'real', status: 'timeout'}, {...origin, id: 'json', mode: 'json', status: 'auth'},
  ];
  const view = reminders({mailAlerts: [message], publicSites: {sites}}, {}, now);
  assert.equal(view.total, 3);
  assert.deepEqual(Array.from(view.sites, site => site.id), ['url/real', 'url/json']);
});

test('Mail cards localize all four languages and render untrusted fields only as plain text', () => {
  for (const [language, heading, dismiss] of [['zh-CN', '新邮件', '关闭这条提醒'], ['en-US', 'New mail', 'Dismiss alert'],
    ['zh-TW', '新郵件', '關閉這則提醒'], ['ja-JP', '新着メール', 'この通知を閉じる']]) {
    locale = language;
    const html = renderToStaticMarkup(React.createElement(MailAlerts, {language, items: [message]}));
    assert.ok(html.includes(heading) && html.includes(dismiss));
    assert.ok(catalogs[language].mailEvent);
    assert.equal((html.match(/<button/g) || []).length, 2);
    assert.match(html, /Report &lt;img/);
    assert.match(html, /Ready &amp; waiting/);
    assert.match(html, /Sender &lt;sender@example.org&gt;/);
    assert.match(html, /<time dateTime="2026-06-10T00:00:00.000Z"/);
    assert.doesNotMatch(html, /<img|private-account|private-id/);
  }
});
