'use strict'
const fs=require('node:fs/promises')
const {lstatSync,readFileSync}=require('node:fs')
const path=require('node:path')
const copy={
  'zh-CN':['选择 Google 桌面应用的 OAuth 配置文件','确认发送这封邮件？','发件人','收件人','主题','取消','发送'],
  'zh-TW':['選擇 Google 桌面應用程式 OAuth 設定檔','確定傳送這封郵件？','寄件人','收件人','主旨','取消','傳送'],
  'en-US':['Select a Google desktop OAuth client JSON file','Send this email?','From','To','Subject','Cancel','Send'],
  'ja-JP':['Google デスクトップ OAuth の JSON ファイルを選択','このメールを送信しますか？','差出人','宛先','件名','キャンセル','送信']
}
// A local developer registration can be provisioned on an isolated Windows preview.
// Never load a plaintext JSON automatically or expose its contents to the renderer.
function previewGoogle({directory,storage}={}){
  if(!directory||!storage)return
  try{
    if(!storage.isEncryptionAvailable())return
    const file=path.join(directory,'preview-google.enc'),meta=lstatSync(file)
    if(!meta.isFile()||meta.size>65536)return
    const {clientId,clientSecret}=JSON.parse(storage.decryptString(readFileSync(file)))
    if(typeof clientId!=='string'||!/^[a-zA-Z0-9_-]{1,180}\.apps\.googleusercontent\.com$/.test(clientId)||
       typeof clientSecret!=='string'||!/^\S{1,1024}$/.test(clientSecret))return
    return {clientId,clientSecret}
  }catch{return}
}
function desktopOptions({dialog,shell,parent,language,locked,downloads,env=process.env,preview}){
  const labels=()=>copy[language()]||copy['en-US']
  function owner(){
    const win=parent()
    if(locked()||!win||win.isDestroyed()||!win.isVisible()||win.isMinimized())throw Error('mail_locked')
    return win
  }
  return {
    config:{
      google:previewGoogle(preview)??{clientId:env.NOTCHSHARE_GOOGLE_CLIENT_ID,clientSecret:env.NOTCHSHARE_GOOGLE_CLIENT_SECRET},
      microsoft:{clientId:env.NOTCHSHARE_MICROSOFT_CLIENT_ID},
      translator:{key:env.NOTCHSHARE_MICROSOFT_TRANSLATOR_KEY,region:env.NOTCHSHARE_MICROSOFT_TRANSLATOR_REGION}
    },
    async chooseAttachment(name){
      const title=({'zh-CN':'另存邮件附件','zh-TW':'另存郵件附件','ja-JP':'添付ファイルを保存'})[language()]||'Save attachment'
      const defaultPath=downloads?path.join(downloads(),name):name
      const {canceled,filePath}=await dialog.showSaveDialog(owner(),{
        title,defaultPath,properties:['showOverwriteConfirmation','createDirectory','dontAddToRecent']
      })
      owner()
      return canceled?null:filePath
    },
    revealAttachment(filePath){
      owner()
      shell.showItemInFolder(filePath)
    },
    openWebmail(provider){
      owner()
      // Webmail is a browser shortcut only. No caller-supplied URL, redirect or account details.
      if(provider==='google')return shell.openExternal('https://mail.google.com/mail/')
      if(provider==='microsoft')return shell.openExternal('https://outlook.live.com/mail/')
      if(provider==='microsoftWork')return shell.openExternal('https://outlook.office.com/mail/')
      throw Error('mail_invalid')
    },
    openExternal(url){
      owner()
      const u=new URL(url)
      if(u.protocol!=='https:'||u.port||u.username||u.password||
         !['https://accounts.google.com/o/oauth2/v2/auth','https://login.microsoftonline.com/common/oauth2/v2.0/authorize'].includes(u.origin+u.pathname))
        throw Error('mail_oauth_config')
      return shell.openExternal(u.href)
    },
    async chooseGoogle(){
      const {canceled,filePaths}=await dialog.showOpenDialog(owner(),{title:labels()[0],properties:['openFile'],
        filters:[{name:'Google OAuth',extensions:['json']}]})
      if(canceled||!filePaths?.length)throw Error('mail_cancelled')
      owner()
      try {
        const file=filePaths[0],meta=await fs.lstat(file)
        if(!meta.isFile()||meta.size>65536)throw Error()
        const {installed}=JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''))
        if(!installed?.client_id||(installed.client_secret!==undefined&&
            (typeof installed.client_secret!=='string'||!installed.client_secret)))throw Error()
        // Provider endpoints and the loopback callback are always chosen by the app.
        return {clientId:installed.client_id,...(installed.client_secret&&{clientSecret:installed.client_secret})}
      }catch{throw Error('mail_oauth_config')}
    },
    async confirmTrash({email,subject}){
      const [message,move]=({
        'zh-CN':['将这封邮件移到邮箱的回收站？','移到回收站'],
        'zh-TW':['要將這封信移到信箱的垃圾桶嗎？','移到垃圾桶'],
        'ja-JP':['このメールをごみ箱に移動しますか？','ごみ箱に移動']
      })[language()]||['Move this message to Trash?','Move to Trash']
      const {response}=await dialog.showMessageBox(owner(),{title:'NotchShare',type:'question',
        buttons:[labels()[5],move],defaultId:0,cancelId:0,noLink:true,message,detail:email+'\n'+subject})
      owner()
      return response===1
    },
    async openLink(href){
      const url=new URL(href)
      if(url.protocol!=='https:'||url.username||url.password)throw Error('mail_invalid')
      const [message,open]=({
        'zh-CN':['在默认浏览器打开邮件里的链接？','打开链接'],
        'zh-TW':['在預設瀏覽器開啟信中的連結？','開啟連結'],
        'ja-JP':['メール内のリンクをブラウザーで開きますか？','開く']
      })[language()]||['Open this email link in your browser?','Open link']
      const {response}=await dialog.showMessageBox(owner(),{title:'NotchShare',type:'question',
        buttons:[labels()[5],open],defaultId:0,cancelId:0,noLink:true,message,detail:url.host+'\n\n'+url.href})
      if(response!==1)return false
      owner()
      await shell.openExternal(url.href)
      return true
    },
    async confirmSend({from,to,subject,body}){
      const [,message,sender,recipient,heading,cancel,send]=labels()
      const snippet=body.replace(/[\p{Cc}\p{Cf}\s]+/gu,' ').trim()
      const {response}=await dialog.showMessageBox(owner(),{title:'NotchShare',type:'question',
        buttons:[cancel,send],defaultId:0,cancelId:0,noLink:true,message,
        detail:[sender+'  '+from,recipient+'  '+to,heading+'  '+subject,'',
          snippet.slice(0,180)+(snippet.length>180?'…':'')].join('\n')})
      return response===1
    }
  }
}
module.exports={desktopOptions}
