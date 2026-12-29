'use strict'
// A private, send-only handoff. Never include the listener key, an approval
// token, user-provided instructions or the actual name of the local channel.
const guide = 'https://github.com/WuLan-creator/NotchShare-OSS/blob/main/docs/website-ai.md'
const labels = {
  'zh-CN': ['我的网站','网站通知测试',
    '请帮我把我管理的网站接入 NotchShare。先确认目标站和部署权限，保留原有功能。以下链接仅供该网站后台发通知，请只存入服务器密钥，禁止回显、提交源码、放进前端、日志或命令行。缺少权限时说明卡在哪一步。',
    '请从后台发送一次 HTTPS POST，校验证书，禁止跳转。替换示例域名，保留本次 event_id。只有 HTTP 200 且 delivered 为 true 才能报告客户端已收到。503 或超时请检查电脑在线且未锁屏，429 请稍后重试，重试沿用原 ID。再把真实异常和恢复接入，分别用 error 和 recovered，每个新事件换 ID，不含隐私。',
    '审批需要单独授权。按下方指南复用或实现 /notchshare/v2/ 的 enroll、snapshot、action。在登录后的管理员页面提供下载一次性 .notchshare 文件、发起测试申请及查看结果的按钮。给我管理页地址，提示我打开文件、核对域名并允许互动。用无实际权限的示例分别测同意和拒绝，按回执确认。禁止根据通知自动赋权或替我确认。',
    '最后分别报告「通知已送达 / 未确认」「互动已验证 / 待我授权 / 失败」，附无敏感信息的证据及下一步。仅生成链接、已部署或收到 202 均不能算互动成功。'],
  'zh-TW': ['我的網站','網站通知測試',
    '請幫我把我管理的網站接入 NotchShare。先確認目標和部署權限，保留原有功能。以下連結只供網站後端發通知，僅存入伺服器密鑰，禁止回顯、提交原始碼、放進前端、日誌或命令列。若缺少權限請說明。',
    '從後端發一次 HTTPS POST，檢查憑證，禁止轉址。替換範例網域，保留 event_id。只有 HTTP 200 且 delivered 為 true 才算送達。503 或逾時先確認電腦在線且未鎖定，429 稍後再試，重試沿用原 ID。接上實際異常和恢復，用 error、recovered，新事件須換 ID，勿含隱私。',
    '審批要另行授權。依指南沿用或實作 /notchshare/v2/ 的 enroll、snapshot、action。在登入後的管理頁提供下載一次性 .notchshare 檔案、發起測試申請與查看結果的按鈕。給我頁面網址，提醒我開啟檔案、核對網域並允許互動。以無實際權限的範例測同意和拒絕，核對回執。禁止依通知自動授權或代我確認。',
    '分別報告「通知已送達 / 未確認」「互動已驗證 / 待授權 / 失敗」、不含敏感資訊的依據和下一步。僅建立連結、部署完成或收到 202 都不能算互動成功。'],
  'ja-JP': ['自分のサイト','サイト通知テスト',
    '管理中のサイトに NotchShare を接続してください。まず対象と権限を確認し、既存機能を維持してください。通知送信専用 URL はサーバーのシークレットとしてのみ保存し、回答、ソース、画面、ログ、コマンドに残さないでください。権限不足は報告してください。',
    '証明書を検証しリダイレクトを禁止して、サーバーから HTTPS POST を一回送信。例のドメインだけ置き換え、event_id は維持。HTTP 200 かつ delivered が true の時だけ到達です。503 やタイムアウトは PC の接続とロックを確認、429 は時間を置き同じ ID で再試行。障害・復旧に error と recovered を使い、新しい事象には別 ID を発行し個人情報を除外してください。',
    '承認には別途許可が必要です。ガイドに従い /notchshare/v2/ の enroll、snapshot、action を再利用または実装し、ログイン後の管理画面に使い捨て .notchshare ファイルのダウンロード、テスト申請、結果確認ボタンを追加。画面の URL を私に伝え、ドメインを確認して操作を許可するよう案内してください。権限変更のないサンプルで許可と拒否の両方の結果を検証。自動承認は禁止。',
    '通知の到達と操作の検証を個別に報告し、未確認・許可待ち・失敗を区別してください。機密を除いた根拠と次の手順を記載。リンク作成や配備、202 だけで成功としないでください。'],
  'en-US': ['My website','Website notification test',
    'Connect the site I manage to NotchShare. Verify the site and deployment authority first. Preserve existing features. The private URL below can only send notices. Store it as a backend secret only. Never echo it, commit it, log it, pass it on the command line or put it in a browser. Report missing access.',
    'Make one HTTPS POST from the backend with certificate verification and no redirects. Replace the example domain and keep this event_id. Require HTTP 200 and delivered === true for receipt. For 503 or timeout check the computer is online and unlocked. Back off on 429. Retry with the same ID. Wire real errors and recoveries using error and recovered, fresh IDs and no private data.',
    'Approvals require separate consent. Follow the guide below to reuse or implement /notchshare/v2/ enroll, snapshot and action. Add authenticated admin buttons to download a one-use .notchshare file, start a test request and view receipts. Give me the admin page URL to open the file, verify the domain and enable interaction. Test both approval and rejection with harmless samples. Never grant privileges from a notification or approve for me.',
    'Report delivery (received/unconfirmed) and interaction (verified/needs my consent/failed) separately with redacted evidence and next steps. Link creation, deployment and HTTP 202 alone do not verify interaction.']
}
const copy = language => labels[language] || labels['en-US']
function handoff(language, url, event) {
  const [,title,intro,send,approve,result] = copy(language)
  return [intro, 'NOTCHSHARE_WEBHOOK_URL=' + url, send, 'Content-Type: application/json',
    JSON.stringify({title,message:'example.org',level:'info',event_id:event}),
    approve,guide,result].join('\n\n')
}
module.exports = {handoff, defaultName:language=>copy(language)[0]}
