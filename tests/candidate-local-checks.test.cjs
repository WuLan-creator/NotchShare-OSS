'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {plan,quickPlan,verifyManualTrigger,verifyTrigger}=require('../tools/candidate/local-checks.cjs');
const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/ci.yml'),'utf8').replace(/\r/g,'');

test('local checks keep all push, pull request and version tag events off hosted runners',()=>{
  verifyTrigger();
  for(const target of ['win32','darwin','linux']){
    const tasks=plan(target,false,true).map(c=>c.join(' ')).join('\n');
    assert.match(tasks,/cargo clippy/);
    assert.match(tasks,/unittest discover -s examples\/website /);
    assert.match(tasks,/unittest discover -s examples\/site-connector-python /);
    assert.match(tasks,/cargo audit/);
    assert.doesNotMatch(tasks,/cargo test|gh workflow|git push|candidate-nearby/);
  }
  for(const target of ['win32','darwin'])assert.throws(()=>plan(target,true),/require_linux/);
  assert.ok(plan('linux',true).some(task=>task[0]==='cargo'&&task[1]==='test'));
});

test('release guard rejects automatic triggers next to, before or instead of manual inputs',()=>{
  verifyManualTrigger(workflow.replace(/\n/g,'\r\n'));
  for(const event of ['push','pull_request','pull_request_target','workflow_run','schedule','release']){
    for(const changed of [
      workflow.replace('  workflow_dispatch:',"  '"+event+"':\n  workflow_dispatch:"),
      workflow.replace('\nconcurrency:', '\n  '+event+': {}\nconcurrency:'),
      workflow.replace('on:\n','on: ['+event+']\n'),
      workflow+'\n"on": ['+event+']\n'
    ])assert.throws(()=>verifyManualTrigger(changed),/unexpected_hosted_trigger/);
  }
});

test('a manual dispatch defaults to one lightweight job and never fans out across platforms',()=>{
  assert.match(workflow,/type: choice\n +required: true\n +default: quick\n +options:\n +- quick\n +- windows\n +- linux\n +- dependency-audit\n/);
  const jobs=workflow.split('\njobs:\n')[1].split(/^  (?=[\w-]+:\n)/m).filter(Boolean);
  assert.equal(jobs.length,3);
  const [quick,build,audit]=jobs;
  assert.match(quick,/^quick:\n    if: inputs.task == 'quick'\n    runs-on: ubuntu-24.04\n/);
  assert.deepEqual(quick.match(/- run: .+/g),['- run: node tools/candidate/local-checks.cjs --quick']);
  assert.doesNotMatch(quick,/pnpm|cargo|windows-latest|matrix:/);
  assert.match(build,/^build-and-test:\n    if: inputs.task == 'windows' \|\| inputs.task == 'linux'\n/);
  assert.match(build,/inputs.task == 'windows' && 'windows-latest' \|\| 'ubuntu-24.04'/);
  assert.doesNotMatch(build,/matrix:|cargo audit|pnpm audit/);
  assert.match(audit,/^dependency-audit:\n    if: inputs.task == 'dependency-audit'\n/);
  for(const command of ['pnpm audit','cargo audit','cargo deny check'])assert.ok(audit.includes('- run: '+command));
});

test('quick checks only run Node tests and keep full local validation separate',()=>{
  const checks=quickPlan();
  assert.equal(checks.length,1);
  const [[exe,flag,...files]]=checks;
  assert.equal(exe,process.execPath);
  assert.equal(flag,'--test');
  assert.ok(files.includes('tests/candidate-local-checks.test.cjs'));
  assert.ok(files.every(file=>/^tests\/[\w-]+\.test\.cjs$/.test(file)));
  assert.doesNotMatch(files.join(' '),/candidate-nearby/);
});
