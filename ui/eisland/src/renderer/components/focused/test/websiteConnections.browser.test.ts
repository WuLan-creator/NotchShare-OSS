/* eIsland - https://github.com/JNTMTMTM/eIsland
 * Copyright (C) 2026 JNTMTMTM and pyisland.com. GPL-3.0-or-later.
 */
/** @file websiteConnections.browser.test.ts @description Verify the desktop site v2 controls with a mock IPC bridge. @author 鸡哥 */
import { build } from 'esbuild';
import { chromium, type Page } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { SiteV2Task, SiteV2View } from '@notchshare/../sdk/candidate';

const browserTest = it.runIf(process.env.NOTCH_QA_SITE_V2 === '1');
let browser: Awaited<ReturnType<typeof chromium.launch>>;
let script: string;

beforeAll(async () => {
  if (process.env.NOTCH_QA_SITE_V2 !== '1') return;
  const bundle = await build({bundle:true,write:false,platform:'browser',jsx:'automatic',stdin:{
    loader:'tsx',resolveDir:process.cwd(),contents:`
      import {createRoot} from 'react-dom/client';
      import i18n from 'i18next';
      import {initReactI18next} from 'react-i18next';
      import en from './i18n/en-US.json';
      import WebsiteConnections from './src/renderer/components/focused/WebsiteConnections';
      const root = createRoot(document.getElementById('root'));
      window.calls = [];
      window.notchCandidate = {action:async (name, fields) => {
        window.calls.push({name, fields});
        if (name === 'site_v2_preview') return {ok:true, result:{
          id:'draft', name:'Example site', canAct:fields.canAct,
          status:[{id:'main', name:'Main service', state:'ok'}],
        }};
        if (name === 'site_v2_image') return {ok:true, result:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='};
        return {ok:true, result:true};
      }};
      i18n.use(initReactI18next).init({lng:'en-US', resources:{'en-US':{translation:en}}})
        .then(() => window.render = ({view, settings}) => root.render(<WebsiteConnections view={view} settings={settings}/>));
    `,
  }});
  script = bundle.outputFiles[0].text;
  browser = await chromium.launch({headless:true,executablePath:process.env.NOTCH_QA_BROWSER || undefined});
}, 30000);

afterAll(async () => { await browser?.close(); });

const viewWith = (...tasks: SiteV2Task[]): SiteV2View => ({locked:false,sources:[{
  id:'site',name:'Example site',endpoint:'https://example.invalid/notchshare/',availability:'online',canAct:true,
  tasks,notices:[],
}]});
const openTask = (task: Pick<SiteV2Task,'id'|'kind'|'title'> & Partial<SiteV2Task>): SiteV2Task =>
  ({revision:1,expires_at:new Date(Date.now() + 60_000).toISOString(),...task});
const calls = (page: Page) => page.evaluate(() => Reflect.get(window, 'calls'));

async function render(page: Page, view: SiteV2View, settings = false) {
  await page.evaluate(args => Reflect.get(window, 'render')(args), {view,settings});
}

async function start(view: SiteV2View, settings = false) {
  const page = await browser.newPage();
  await page.setContent('<main id="root"></main>');
  await page.addScriptTag({content:script});
  await page.waitForFunction(() => typeof Reflect.get(window, 'render') === 'function');
  await render(page, view, settings);
  return page;
}

browserTest('previews a read-only connection and saves only after explicit consent', async () => {
  const page = await start({locked:false,sources:[]}, true);
  try {
    const connect = () => page.getByRole('button', {name:'Connect website'}).click();
    const fill = async () => {
      await page.getByLabel('Website HTTPS address').fill('https://example.invalid/notchshare/');
      await page.getByLabel('One-time pairing code').fill('mock-code');
    };
    const preview = () => page.getByRole('button', {name:'Preview connection'}).click();
    await connect();
    await fill();
    const allowActions = page.getByRole('checkbox');
    expect(await allowActions.isChecked()).toBe(false);
    await preview();
    await page.getByText('Main service · OK').waitFor();
    expect(await calls(page)).toEqual([{name:'site_v2_preview',fields:{
      endpoint:'https://example.invalid/notchshare/',code:'mock-code',canAct:false,
    }}]);
    await page.getByRole('button', {name:'Cancel'}).click();
    expect(await calls(page)).toHaveLength(1);

    await connect();
    await fill();
    await allowActions.check();
    await preview();
    await page.getByText('Can act on requests', {exact:false}).waitFor();
    expect((await calls(page))[1].fields.canAct).toBe(true);
    await page.getByRole('button', {name:'Save connection'}).click();
    expect((await calls(page))[2]).toEqual({name:'site_v2_save',fields:{id:'draft'}});
  } finally { await page.close(); }
});

browserTest('handles dangerous approval, manual CAPTCHA and short text against the displayed revision', async () => {
  const view = viewWith(
    openTask({id:'approval',kind:'approval',title:'Access request',options:[{id:'deny',label:'Deny',style:'danger',confirm:true}]}),
    openTask({id:'captcha',kind:'captcha',title:'Image request',input:{max_length:6},refreshable:true}),
    openTask({id:'text',kind:'text',title:'Short request',input:{max_length:10}}),
  );
  const page = await start(view);
  try {
    await page.getByRole('button', {name:'Deny'}).click();
    expect(await calls(page)).toHaveLength(0);
    await page.getByRole('button', {name:'Cancel'}).click();
    await page.getByRole('button', {name:'Deny'}).click();
    await page.getByRole('button', {name:'Confirm action'}).click();

    await page.getByRole('button', {name:'Show CAPTCHA image'}).click();
    await page.getByRole('img', {name:'CAPTCHA image'}).waitFor();
    await page.getByLabel('Enter the CAPTCHA').fill('AB123');
    expect(await calls(page)).toHaveLength(2);
    await page.getByRole('region', {name:'Image request'}).getByRole('button', {name:'Submit'}).click();

    await page.getByLabel('Enter your answer').fill('manual');
    await page.getByRole('region', {name:'Short request'}).getByRole('button', {name:'Submit'}).click();
    await page.getByText('Submitted. Waiting for the website to confirm.').last().waitFor();
    const next = structuredClone(view);
    next.sources[0].tasks[1].revision = 2;
    await render(page, next);
    await page.getByRole('button', {name:'Refresh image'}).click();
    expect(await calls(page)).toEqual([
      {name:'site_v2_action',fields:{sourceId:'site',taskId:'approval',revision:1,option:'deny',confirmed:true}},
      {name:'site_v2_image',fields:{sourceId:'site',taskId:'captcha',revision:1}},
      {name:'site_v2_action',fields:{sourceId:'site',taskId:'captcha',revision:1,answer:'AB123'}},
      {name:'site_v2_action',fields:{sourceId:'site',taskId:'text',revision:1,answer:'manual'}},
      {name:'site_v2_action',fields:{sourceId:'site',taskId:'captcha',revision:2,refresh:true}},
    ]);
  } finally { await page.close(); }
});

browserTest('drops drafts and confirmation when a website goes unconfirmed or the device locks', async () => {
  const view = viewWith(
    openTask({id:'text',kind:'text',title:'Short request'}),
    openTask({id:'approval',kind:'approval',title:'Access request',options:[{id:'deny',label:'Deny',confirm:true}]}),
  );
  const page = await start(view);
  try {
    const answer = page.getByLabel('Enter your answer');
    const confirm = page.getByRole('button', {name:'Confirm action'});
    for (const update of [{...view,locked:true}, {...view,sources:[{...view.sources[0],availability:'unconfirmed'}]}] satisfies SiteV2View[]) {
      await answer.fill('do not retain');
      await page.getByRole('button', {name:'Deny'}).click();
      await confirm.waitFor();
      await render(page, update);
      await answer.waitFor({state:'detached'});
      await confirm.waitFor({state:'detached'});
      await render(page, view);
      expect(await answer.inputValue()).toBe('');
      expect(await confirm.count()).toBe(0);
    }
    const pending = structuredClone(view);
    pending.sources[0].tasks[0].pending = true;
    await answer.fill('pending draft');
    await render(page, pending);
    await answer.waitFor({state:'detached'});
    await page.getByText('Submitted. Waiting for the website to confirm.').waitFor();
    await render(page, view);
    expect(await answer.inputValue()).toBe('');
    expect(await calls(page)).toEqual([]);
  } finally { await page.close(); }
});

browserTest('snoozes an individual incident and removes a connection by source ID', async () => {
  const view = viewWith();
  const source = view.sources[0];
  source.canAct = false;
  source.notices = [
    {id:'incident',kind:'incident',name:'Main service',reason:'Service unavailable',count:2,at:Date.now()},
    {id:'recovery',kind:'recovery',name:'Attachments',at:Date.now()},
  ];
  view.readOnly = {online:true,total:2,unconfirmed:1,alerts:[{kind:'issue'}]};
  const page = await start(view);
  try {
    await page.getByText('Incidents (2) · Open requests (0) · Sites awaiting verification (1)').waitFor();
    await page.getByText('Service unavailable').waitFor();
    await page.getByText('Attachments · Recovered').waitFor();
    await page.getByRole('button', {name:'Acknowledge'}).waitFor();
    await page.getByRole('button', {name:'Tomorrow at 9'}).waitFor();
    await page.getByRole('button', {name:'In 1 hour'}).click();
    source.notices[0] = {...source.notices[0], archived:true, mutedUntil:Date.now()+3_600_000};
    await render(page, view);
    await page.getByText('Incidents (1) · Open requests (0) · Sites awaiting verification (1)').waitFor();
    await page.getByText('Attachments · Recovered').waitFor();
    await page.locator('details summary').filter({hasText:'Main service'}).click();
    await page.getByRole('button', {name:'Resume alerts'}).click();
    await render(page, view, true);
    await page.getByRole('button', {name:'Remove connection'}).click();
    expect(await calls(page)).toEqual([
      {name:'site_v2_snooze',fields:{sourceId:'site',noticeId:'incident',choice:'hour'}},
      {name:'site_v2_snooze',fields:{sourceId:'site',noticeId:'incident',choice:'resume'}},
      {name:'site_v2_remove',fields:{sourceId:'site'}},
    ]);
  } finally { await page.close(); }
});
