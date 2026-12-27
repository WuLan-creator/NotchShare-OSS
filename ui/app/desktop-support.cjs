'use strict';

// Only open documented destinations. Neither a renderer nor a monitor can
// supply a host, path, callback, arbitrary query parameter or protocol.
const github='https://github.com';
const repo='/WuLan-creator/NotchShare-OSS';
const home=github+repo;
const links=Object.freeze({
  signin:github+'/login?return_to='+encodeURIComponent(repo+'/issues'),
  signup:github+'/signup',issues:home+'/issues',security:home+'/security/advisories/new',
  guide:home+'/blob/main/README.md',english:home+'/blob/main/README.en.md',
  connect:home+'/blob/main/docs/connections.md',web:home+'/blob/main/docs/website.md',
  license:home+'/blob/main/ui/eisland/LICENSE',upstream:github+'/JNTMTMTM/eIsland'
});
const kinds=Object.freeze({bug:'Bug',idea:'Feature',usage:'Question'});
function supportURL(fields={}){
  const {target,type,title,detail}=fields;
  if(typeof target==='string'&&Object.hasOwn(links,target))return links[target];
  if(target!=='issue'||fields.consent!==true||typeof type!=='string'||!Object.hasOwn(kinds,type)||
     typeof title!=='string'||typeof detail!=='string'||!title.trim()||!detail.trim()||
     title.length>72||detail.length>420||/[\r\n]/.test(title)||/[\u0000-\u0008\u000b-\u001f\u007f]/.test(detail))throw Error('invalid_request');
  // The draft leaves the app when the user opens GitHub. Do not add logs,
  // account information, monitor addresses or diagnostics automatically.
  const text=title+'\n'+detail;
  if(/(?:https?:\/\/|(?:gh[pousr]_|github_pat_|sk-)[\da-z_-]{8,}|----BEGIN [^-\r\n]*PRIVATE KEY|bearer\s+\S+|(?:password|token|secret|授权码|密码|配对码|口令)\s*[:=：]\s*\S|(?:^|[^\d])(?:\d{1,3}\.){3}\d{1,3}(?:$|[^\d]))/i.test(text))throw Error('invalid_request');
  const url=new URL(home+'/issues/new');
  url.searchParams.set('title','['+kinds[type]+'] '+title.trim());
  url.searchParams.set('body',detail.trim());
  return url.href;
}
module.exports={supportURL};
