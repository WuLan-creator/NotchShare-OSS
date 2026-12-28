'use strict';
// All commands execute on the local development computer. Never upload source,
// register a self-hosted runner, start a desktop listener, or invoke a workflow.
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
const node=process.execPath;
// No dependency install, build outputs, network service or desktop session required.
function quickPlan(){
  return [[node,'--test',
    'tests/candidate-local-checks.test.cjs',
    'tests/candidate-workspace.test.cjs',
    'tests/candidate-runtime-health.test.cjs',
    'tests/clipboard-mesh.test.cjs',
    'tests/island-release.test.cjs',
    'tests/candidate-localization.test.cjs',
    'tests/desktop-1-1.test.cjs',
    'tests/glass-island.test.cjs',
    'tests/island-tools.test.cjs',
    'tests/island-studio-dock.test.cjs',
    'tests/island-studio-modules.test.cjs',
    'tests/island-studio-sites.test.cjs',
    'tests/island-studio-tasks.test.cjs',
    'tests/island-studio-todos.test.cjs',
    'tests/site-v2-contract.test.cjs',
    'tests/site-center.test.cjs'
  ]];
}
function plan(platform,isolate=false,audit=false){
  const checks=[
    [node,'tools/build-ui.mjs'],
    [node,'node_modules/typescript/bin/tsc','--noEmit'],
    [node,...require('../../package.json').scripts.test.replace(/^node /,'').split(' ')],
    ...['tests','examples/website','examples/site-connector-python'].map(directory=>[
      platform==='win32'?'python':'python3','-B','-m','unittest','discover','-s',directory,'-p','test_*.py'
    ]),
    ['cargo','fmt','--all','--check'],
    ['cargo','clippy','--workspace','--all-targets','--locked','--','-D','warnings'],
    ['cargo','build','--locked','--release','--bin','notchd']
  ];
  if(isolate){
    if(platform!=='linux')throw Error('isolated_network_tests_require_linux');
    checks.push(['cargo','test','--workspace','--locked'],['cargo','build','--locked','--bin','notchd'],
      [node,'--test','tests/candidate-nearby.test.cjs']);
  }
  if(audit){
    checks.push([platform==='win32'?'pnpm.cmd':'pnpm','audit'],['cargo','audit'],['cargo','deny','check']);
  }
  return checks;
}
function verifyManualTrigger(yaml){
  // Restrict the event block to one manual entry. Only its inputs may be nested.
  const lines=yaml.split(/\r?\n/).filter(line=>line.trim()&&!line.trimStart().startsWith('#'));
  const start=lines.indexOf('on:');
  if(start<0||lines.filter(line=>/^(?:on|"on"|'on')\s*:/.test(line)).length!==1||
    lines[start+1]!=='  workflow_dispatch:'||lines[start+2]!=='    inputs:')throw Error('unexpected_hosted_trigger');
  for(let i=start+3;i<lines.length&&/^\s/.test(lines[i]);i++){
    if(!lines[i].startsWith('      '))throw Error('unexpected_hosted_trigger');
  }
}
function verifyTrigger(){
  const paths=fs.readdirSync(path.join(root,'.github/workflows')).filter(n=>/\.ya?ml$/i.test(n));
  if(paths.length!==1||paths[0]!=='ci.yml')throw Error('review_additional_workflow');
  verifyManualTrigger(fs.readFileSync(path.join(root,'.github/workflows/ci.yml'),'utf8'));
}
function run(args){
  if(args.some(x=>!['--isolated-lan','--audit','--quick','--list'].includes(x)))throw Error('unknown_option');
  const quick=args.includes('--quick');
  if(quick&&(args.includes('--isolated-lan')||args.includes('--audit')))throw Error('conflicting_checks');
  verifyTrigger();
  const jobs=quick?quickPlan():plan(process.platform,args.includes('--isolated-lan'),args.includes('--audit'));
  for(const [exe,...params] of jobs){
    console.log('Local check',path.basename(exe),params.slice(0,3).join(' '));
    if(args.includes('--list'))continue;
    const command=exe==='pnpm.cmd'?process.env.ComSpec:exe;
    const argv=exe==='pnpm.cmd'?['/d','/s','/c','pnpm.cmd audit']:params;
    const r=spawnSync(command,argv,{cwd:root,windowsHide:true,stdio:'inherit',
      env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never',PYTHONDONTWRITEBYTECODE:'1'}});
    if(r.status!==0)throw Error('local_check_failed_'+path.basename(exe));
  }
}
if(require.main===module)run(process.argv.slice(2));
module.exports={plan,quickPlan,verifyManualTrigger,verifyTrigger};
