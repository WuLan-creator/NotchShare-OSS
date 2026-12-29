'use strict';
// Isolated UI exercise. No login, private file, network, shell or OS clipboard.
// The real main process, preload and packaged translations render these measurements.
const path=require('node:path');
function fixture(root){
  if(process.env.NOTCH_QA_HIDDEN!=='1'||process.env.NOTCH_QA_ONLY_SERVERS!=='1'||process.env.NOTCH_INSTALL_ROOT)throw Error('server_test_profile');
  const {SshStatus}=require(path.join(root,'ui/app/ssh-status.cjs'));
  const GiB=2**30;
  const hosts=[
    ['东京备份节点','Tokyo Backup','东京','对象存储备份','Object storage backups','tokyo.example.org',54,1.8,3.7,41,59,3.68,[1.04,.53,.35]],
    ['华北主站','North China Primary','北京','生产环境','Production','primary.example.org',23,6.2,16,81,256,36.18,[.27,.42,.21]],
    ['数据分析','Analytics','新加坡','数据仓库','Data warehouse','db.example.org',76,11,16,372,512,12.6,[1.88,1.21,1.14]],
    ['开发环境','Development','上海','集成测试','Integration tests','dev.example.org',13,1,4,8,34,2.5,[.02,.04,.12]],
  ].map(([name,nameEn,location,note,noteEn,host,cpu,used,total,du,dt,days,load],i)=>{
    const now=Date.now();
    const profile={name,nameEn,location,note,noteEn};
    const sample={at:now,cpu,memory:{used:used*GiB,total:total*GiB},disks:[{mount:'/',used:du*GiB,total:dt*GiB}],
      swap:{used:0,total:0},load,uptime:Math.round(days*86400),processes:[{pid:1234,name:'node',cpu:3,memory:124*2**20}]};
    const history=Array.from({length:12},(_,j)=>({at:now-j*30000,cpu:cpu+j,ram:Math.round(used*100/total),disk:Math.round(du*100/dt)}));
    return {id:'example-'+i,host,user:'viewer',port:22,profile,method:i?'key':'password',keyLabel:i?'demo.key':'',
      checkedAt:now,history,sample,error:''};
  });
  SshStatus.prototype.view=()=>({hosts});
  SshStatus.prototype.update=(id,data)=>{hosts.find(x=>x.id===id).profile=data;return true;};
  SshStatus.prototype.read=async()=>{throw Error('unexpected_login');};
  SshStatus.prototype.use=async()=>{throw Error('unexpected_copy');};
  return async function exercise({evaluate,nav,capture,paint,click,fill,query,until,check,delay}){
    const prefs=(locale,theme)=>evaluate("window.notchCandidate.action('workspace_settings',"+JSON.stringify({hide:[],locale,theme})+")");
    await prefs('zh-CN','night');
    await until(()=>query('[data-nav=ssh]'),'server_page_enabled');
    await nav('ssh');
    await until(()=>query('[data-server-card]'),'server_cards_ready');
    async function screenshot(name){
      await paint();
      await delay(350);
      await evaluate("Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{}))).then(()=>true)");
      await until(()=>evaluate("Array.from(document.querySelectorAll('.sb-arc')).every(a=>parseFloat(getComputedStyle(a).strokeDashoffset)===parseFloat(a.style.strokeDashoffset))"),'server_arcs');
      await paint();
      await capture(name);
    }
    await screenshot('servers-zh');
    await click('[data-server-edit]');
    await fill('[data-server-field=name]','新名称');
    await fill('[data-server-field=note]','新备注');
    await click('[data-server-save]');
    await until(()=>evaluate("document.querySelector('.sb-title').innerText.includes('新备注')"),'server_edit');
    await fill('.sb-filter input','新名称');
    check(await evaluate("document.querySelectorAll('[data-server-card]').length")===1,'server_filter');
    await click('[data-ssh-open-setup]');
    await fill('[data-ssh-host]','new.example.org');
    await click('[data-ssh-close-setup]');
    await click('[data-server-pane=connect]');await until(()=>query('[data-server-copy=password]'),'server_connection');
    await click('[data-server-reconnect]');
    check(await evaluate("document.querySelector('[data-ssh-host]').value")==='tokyo.example.org','server_reconnect');
    await click('[data-ssh-close-setup]');
    await click('[data-ssh-open-setup]');
    check(await evaluate("document.querySelector('[data-ssh-host]').value")==='new.example.org','server_add_draft');
    await click('[data-ssh-discard]');
    await click('[data-server-pane=details]');await until(()=>query('[data-ssh-metric=uptime]'),'server_resource');
    await click('[data-server-pane=history]');
    check(await evaluate("document.querySelectorAll('.sb-history tbody tr').length")===12,'server_recent');
    await click('[data-server-pane=history]');
    await fill('.sb-filter input','');
    await prefs('en-US','light');
    await until(()=>evaluate("document.querySelector('.sb-title')?.innerText.includes('Tokyo Backup')"),'server_locale');
    const english=await evaluate("document.querySelector('.server-board').innerText");
    check(!/[\u3400-\u9fff]/.test(english)&&english.includes('Beijing')&&english.includes('Tokyo'),'server_english_address');
    await screenshot('servers-en');
    await click('[data-server-edit]');await click('[data-ssh-remove]');
    check(await query('[data-ssh-confirm-remove]'),'server_confirm_removal');
    await click('.sb-confirm footer button:first-child');await click('.sb-editor .sb-icon');
    check(await evaluate("document.querySelectorAll('[data-server-card]').length")===4,'server_cancel_removal');
  };
}
module.exports={fixture};
