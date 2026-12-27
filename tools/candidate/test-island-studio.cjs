'use strict'
// Run only the isolated desktop experiment. No core, network listeners or OS input.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const temp = fs.realpathSync(os.tmpdir())
if (!process.versions.electron) {
  const exe = process.env.NOTCH_TEST_ELECTRON || require('electron')
  const profile = fs.mkdtempSync(path.join(temp, 'ns-studio-qa-'))
  try {
    const result = require('node:child_process').spawnSync(exe, [__filename, '--studio-qa'], {
      env:{...process.env, NOTCH_STUDIO_QA_DIR:profile}, windowsHide:true, stdio:'inherit', timeout:95000
    })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  } finally {
    assert.equal(fs.realpathSync(profile),profile)
    assert.equal(path.dirname(profile),temp)
    assert.match(path.basename(profile),/^ns-studio-qa-[a-zA-Z0-9]{6}$/)
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:8})
  }
  return
}

const {app} = require('electron')
assert.ok(process.argv.includes('--studio-qa'))
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms))
function checkTaskbar(win) {
  if (process.platform !== 'win32') return
  const {execFileSync} = require('node:child_process')
  const handle = win.getNativeWindowHandle()
  const hwnd = handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE()
  const script = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class IslandWindowStyles {
    [DllImport("user32.dll", SetLastError = true)]
    public static extern int GetWindowLongW(IntPtr window, int index);
}
'@
[IslandWindowStyles]::GetWindowLongW([IntPtr]${hwnd}, -20)
`
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  const output = execFileSync('powershell.exe', ['-NoProfile', '-EncodedCommand', encoded], {
    encoding: 'utf8', timeout: 10000, windowsHide: true
  }).trim()
  assert.match(output, /^-?\d+$/)
  const WS_EX_TOOLWINDOW = 0x80
  const WS_EX_APPWINDOW = 0x40000
  assert.equal(Number(output) & (WS_EX_TOOLWINDOW | WS_EX_APPWINDOW), WS_EX_TOOLWINDOW,
    'Island must keep its Windows tool-window style without forcing a taskbar button')
  console.log('ok Windows island taskbar styles')
}
async function verify(win) {
  const wc = win.webContents
  const run = s => wc.executeJavaScript(s)
  const click = key => run('document.querySelector("[data-act='+key+']").click()')
  const visible = s => run('!!document.querySelector(' + JSON.stringify(s) + ')?.offsetWidth')
  async function wait(check, label, timeout=4500) {
    const limit = Date.now()+timeout
    while (!await check()) {
      assert.ok(!win.isVisible())
      assert.ok(Date.now()<limit,label)
      await sleep(100)
    }
  }
  assert.equal(app.getPath('userData'), process.env.NOTCH_STUDIO_QA_DIR)
  assert.ok(await run('!!window.studio && !window.require && !window.process'))
  await wait(()=>win.getBounds().width>=407,'initial layout')
  assert.ok(!win.isVisible())
  checkTaskbar(win)
  console.log('ok hidden desktop, context isolation and separate session')
  await run('document.querySelector(".text").value="draft"')
  await click('small')
  await wait(()=>Math.abs(win.getBounds().width-266)<=1,'compact size')
  wc.debugger.attach('1.3')
  await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:59,y:5,buttons:0})
  await wait(()=>visible('.island:not(.small) .text'),'hover opens')
  wc.debugger.detach()
  assert.equal(await run('document.querySelector(".text").value'),'draft')
  assert.ok(await run('document.activeElement.tagName!=="INPUT"'))
  console.log('ok hover restores draft without taking focus')
  await click('theme')
  await click('dawn')
  await click('min1')
  await run('document.querySelector(".text").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,isComposing:true}))')
  assert.equal(await run('document.querySelectorAll(".entry").length'),0)
  await click('save')
  assert.ok(await visible('.dawn .entry'))
  const read = () => run('StudioTasks.create(localStorage).list()[0]')
  const before = await read()
  assert.ok(before.dueAt>Date.now())
  await run('document.querySelector(".island").dispatchEvent(new PointerEvent("pointerleave"))')
  await wait(()=>Math.abs(win.getBounds().width-266)<=1,'empty form must collapse after save')
  await run('document.querySelector(".strip").click()')
  await wait(()=>visible('.dawn .entry'),'click to expand')
  console.log('ok IME, save, theme switch')
  const reload = () => new Promise(resolve=>{wc.once('did-finish-load',resolve);wc.reload()})
  await reload()
  assert.ok(await visible('.dawn .entry'))
  assert.deepEqual(await read(),before)
  await click('small')
  await wait(()=>Math.abs(win.getBounds().width-266)<=1,'compact for due')
  console.log('ok reload retained task and palette')
  await wait(()=>visible('.peek-body'),'due task failed to surface',71000)
  assert.equal(await run("document.querySelector('.peek-body strong').textContent"),'draft')
  assert.equal(win.getContentBounds().height,124)
  await run("document.querySelector('.peek-body').dispatchEvent(new PointerEvent('pointerenter'))")
  await wait(()=>visible('.card [data-act=later]'),'hover the alert to act')
  assert.ok(!win.isVisible())
  await click('small')
  wc.send('studio:resume')
  await sleep(200)
  assert.ok(await visible('.strip'))
  await run('document.querySelector(".strip").click()')
  await run('document.querySelector(".nav [data-act=alerts]").click()')
  await click('later')
  const later = await read()
  assert.equal(later.dueAt,before.dueAt)
  assert.ok(later.nextPrompt>=before.dueAt+599000)
  await click('tasks')
  await click('finish')
  assert.ok((await read()).done)
  await click('history')
  await click('undo')
  assert.ok(!(await read()).done)
  console.log('ok elapsed reminder, snooze, complete, undo')
  await click('alerts')
  await click('web')
  await click('details')
  assert.ok(await visible('.card [data-act=ok]'))
  await click('files')
  await click('fileDemo')
  await click('decline')
  assert.ok(await visible('.card [data-act=ok]'))
  assert.ok(!win.isVisible())
  console.log('ok simulated site and file events, no windows shown')
  await click('quit')
}
app.once('browser-window-created',(_,win)=>{
  win.webContents.once('did-finish-load',()=>verify(win).catch(error=>{
    console.error(error)
    app.exit(1)
  }))
})
require('../../ui/app/island-studio/main.cjs')
