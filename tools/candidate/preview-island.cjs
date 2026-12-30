'use strict'
// Local UI preview with the real renderer, workspace IPC and task store. Use the
// installed, authorised core in loopback mode. No production credentials, update
// channel, install directory or device identity are used by this profile.
// On Windows pass --preview-mail to open Mail directly without moving a toolbox tile.
const fs=require('node:fs')
const path=require('node:path')
const {app}=require('electron')
const root=path.resolve(__dirname,'../..')
if(!process.versions.electron||app.isPackaged||process.env.NOTCH_INSTALL_ROOT)throw Error('development_only')
if(!fs.existsSync(path.join(root,'ui/eisland/out/main/index.js')))throw Error('build_desktop_first')
const core=require('./qa-core.cjs').installedCore()
const directory=path.join(root,'.local','island-preview')
fs.mkdirSync(directory,{recursive:true,mode:0o700})
if(path.relative(fs.realpathSync(root),fs.realpathSync(directory))!==path.join('.local','island-preview'))
  throw Error('unexpected_preview_path')
app.setPath('appData',directory)
app.setPath('userData',directory)
app.setPath('sessionData',directory)
app.commandLine.appendSwitch('disable-background-networking')
for(const name of Object.keys(process.env))if(name.startsWith('NOTCH_'))delete process.env[name]
Object.assign(process.env,{
  NOTCH_CANDIDATE_DATA:directory,NOTCH_CORE_EXECUTABLE:core,NOTCH_EISLAND_TEST:'1',
  NOTCH_WORKSPACE:'1',NOTCH_BACKGROUND:'1',NOTCH_STUDIO_ATTACHED:'1',NOTCH_ISLAND_PREVIEW:'1',
  NOTCH_TEST_NEARBY_PORT:'disabled'
})
// A separate floating panel lets the current installation keep its top edge.
const {Preferences}=require('../../ui/app/workspace-settings.cjs')
const prefs=new Preferences(directory)
if(prefs.first)prefs.save({hide:[],dock:'floating',autoUpdate:false})
require('../../ui/app/candidate.cjs')
