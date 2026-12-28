// The four desktop languages use the same controls and privacy messages.
const cn = {
  empty:'尚未连接网站', emptyHint:'添加网址检查网站是否正常，或创建专属链接接收网站发来的消息。', setup:'网站管理',
  issue:'异常', info:'消息', recovered:'已恢复', received:'最近收到', merged:'合并了 {n} 条消息',
  monitor:'网址监控', monitorHint:'每分钟从本机检查一次。连续 3 次异常时提醒，恢复时再通知一次。',
  address:'网站地址', start:'开始监控', checking:'正在添加…', details:'详情',
  links:'专属收消息链接', linksHint:'让网站或脚本把报错直接发到这台电脑。离线时不补发。',
  name:'网站或任务名称', nameHint:'例如我的博客、订单服务', create:'创建专属链接', add:'新增链接',
  online:'已连接', offline:'暂未连接', copy:'复制链接', guide:'复制接入说明', test:'发条测试消息',
  secretHint:'链接仅供网站后台使用，请勿公开。接入说明不含链接，可以分享给 AI。',
  more:'更多', reset:'重置链接', remove:'移除链接', cancel:'取消',
  askReset:'重置后旧链接立即失效，请将网站后台的链接换成新链接。', askRemove:'移除后网站将无法再用此链接发送消息。',
  created:'已创建，请将链接复制到网站后台。', copied:'已复制专属链接，请妥善保管。', guideCopied:'接入说明已复制，可发给 AI 或开发者。',
  sent:'这台电脑已收到测试消息。', resetDone:'旧链接已失效，请复制新链接更新网站配置。', removed:'已移除，原链接已失效。',
  working:'处理中…', testing:'正在等待这台电脑确认收件…', muted:'当前已暂停弹窗，仍可测试收件。',
  storage:'本机暂时无法安全保存链接，请检查系统凭据服务。', limit:'最多可创建 8 个专属链接。',
  invalid:'请检查名称或链接是否有效。', unavailable:'暂时无法使用收消息链接，请稍后重试。', disconnected:'暂未连上消息服务，联网后再试。',
  timeout:'尚未确认送达，请检查网络后重试。', rate_limited:'操作太频繁，请稍后重试。', clipboard:'复制失败，请稍后重试。',
  advanced:'开发者选项', advancedHint:'审批、验证码、短文本回复和自定义监测源', healthJson:'监测网站提供的健康状态 JSON',
};
export type WebsiteCopy = Record<keyof typeof cn, string>;

const tw: WebsiteCopy = {
  empty:'尚未連接網站', emptyHint:'新增網址以檢查網站是否正常，或建立專屬連結接收網站傳來的訊息。', setup:'網站管理',
  issue:'異常', info:'訊息', recovered:'已恢復', received:'最近收到', merged:'已合併 {n} 則訊息',
  monitor:'網址監控', monitorHint:'每分鐘從本機檢查一次。連續 3 次異常時提醒，恢復時再通知一次。',
  address:'網站網址', start:'開始監控', checking:'正在新增…', details:'詳細資料',
  links:'專屬收訊連結', linksHint:'讓網站或指令碼將錯誤訊息直接傳到這台電腦。離線時不補發。',
  name:'網站或工作名稱', nameHint:'例如我的部落格、訂單服務', create:'建立專屬連結', add:'新增連結',
  online:'已連線', offline:'尚未連線', copy:'複製連結', guide:'複製串接說明', test:'傳送測試訊息',
  secretHint:'連結僅供網站後端使用，請勿公開。串接說明不含連結，可分享給 AI。',
  more:'更多', reset:'重設連結', remove:'移除連結', cancel:'取消',
  askReset:'重設後舊連結立即失效，請在網站後端改用新連結。', askRemove:'移除後網站將無法再用此連結傳送訊息。',
  created:'已建立，請將連結複製到網站後端。', copied:'已複製專屬連結，請妥善保管。', guideCopied:'已複製串接說明，可傳給 AI 或開發人員。',
  sent:'這台電腦已收到測試訊息。', resetDone:'舊連結已失效，請複製新連結並更新網站設定。', removed:'已移除，原連結已失效。',
  working:'處理中…', testing:'正在等候這台電腦確認收件…', muted:'目前已暫停彈出提醒，仍可測試收件。',
  storage:'本機暫時無法安全儲存連結，請檢查系統憑證服務。', limit:'最多可建立 8 個專屬連結。',
  invalid:'請檢查名稱或連結是否有效。', unavailable:'目前無法使用收訊連結，請稍後再試。', disconnected:'尚未連上訊息服務，連線後再試。',
  timeout:'尚未確認送達，請檢查網路後再試。', rate_limited:'操作太頻繁，請稍後再試。', clipboard:'複製失敗，請稍後再試。',
  advanced:'開發人員選項', advancedHint:'審批、驗證碼、短文字回覆和自訂監測來源', healthJson:'監控網站提供的健康狀態 JSON',
};

const en: WebsiteCopy = {
  empty:'No websites connected', emptyHint:'Add a URL to check availability or create a private link to receive messages from a website.', setup:'Manage websites',
  issue:'Issue', info:'Message', recovered:'Recovered', received:'Last received', merged:'{n} messages combined',
  monitor:'URL monitoring', monitorHint:'Check from this computer every minute. Get alerts after 3 consecutive failures and on recovery.',
  address:'Website URL', start:'Start monitoring', checking:'Adding…', details:'Details',
  links:'Incoming webhooks', linksHint:'Send errors from a website or script to this computer. Messages missed while offline are not delivered later.',
  name:'Website or task name', nameHint:'e.g. My blog or Order service', create:'Create link', add:'Add link',
  online:'Connected', offline:'Not connected', copy:'Copy link', guide:'Copy setup instructions', test:'Send test message',
  secretHint:'Keep this link private and use it only on your server. The setup instructions omit the link and are safe to share with AI.',
  more:'More', reset:'Reset link', remove:'Remove link', cancel:'Cancel',
  askReset:'The old link will stop working immediately. Replace it on your server with the new link.', askRemove:'Your website will no longer be able to send messages through this link.',
  created:'Link created. Copy it to your server.', copied:'Private link copied. Keep it safe.', guideCopied:'Instructions copied. Share them with your AI assistant or developer.',
  sent:'This computer received the test message.', resetDone:'Old link disabled. Copy the new link and update your server.', removed:'Link removed and disabled.',
  working:'Working…', testing:'Waiting for this computer to confirm delivery…', muted:'Pop-ups are paused. You can still test delivery.',
  storage:'This computer cannot securely store links. Check your system credential manager.', limit:'You can create up to 8 links.',
  invalid:'Check the name or link and try again.', unavailable:'Webhooks are unavailable. Try again later.', disconnected:'Could not connect to the message service. Try again when online.',
  timeout:'Delivery was not confirmed. Check your connection and try again.', rate_limited:'Too many requests. Try again later.', clipboard:'Copy failed. Try again later.',
  advanced:'Developer options', advancedHint:'Approvals, verification codes, short replies and custom data sources', healthJson:'Monitor a JSON health endpoint',
};

const ja: WebsiteCopy = {
  empty:'接続済みのサイトはありません', emptyHint:'URL を追加して稼働状況を確認するか、専用リンクを作成してサイトからの通知を受け取れます。', setup:'サイト管理',
  issue:'異常', info:'お知らせ', recovered:'復旧', received:'最終受信', merged:'{n} 件のメッセージを集約',
  monitor:'URL 監視', monitorHint:'このパソコンから毎分確認し、3 回連続で異常があったときと復旧時に通知します。',
  address:'サイトの URL', start:'監視を開始', checking:'追加中…', details:'詳細',
  links:'受信用 Webhook', linksHint:'サイトやスクリプトのエラーをこのパソコンに転送します。オフライン中のメッセージは再送されません。',
  name:'サイト名またはタスク名', nameHint:'例：ブログ、注文サービス', create:'専用リンクを作成', add:'リンクを追加',
  online:'接続済み', offline:'未接続', copy:'リンクをコピー', guide:'接続手順をコピー', test:'テスト送信',
  secretHint:'リンクは公開せず、サーバー側のみで使用してください。接続手順にリンクは含まれないため、AI に共有できます。',
  more:'その他', reset:'リンクを再発行', remove:'リンクを削除', cancel:'キャンセル',
  askReset:'古いリンクはすぐに無効になります。サイト側で新しいリンクに更新してください。', askRemove:'このリンクを使ったメッセージの送信はできなくなります。',
  created:'リンクを作成しました。サーバーにコピーしてください。', copied:'専用リンクをコピーしました。大切に保管してください。', guideCopied:'接続手順をコピーしました。AI や開発者に共有できます。',
  sent:'このパソコンでテストメッセージを受信しました。', resetDone:'古いリンクは無効になりました。新しいリンクをコピーしてサイトを更新してください。', removed:'リンクを削除し、無効にしました。',
  working:'処理中…', testing:'このパソコンでの受信を確認しています…', muted:'ポップアップは停止中です。受信テストはできます。',
  storage:'このパソコンでリンクを安全に保存できません。システムの資格情報管理を確認してください。', limit:'作成できるリンクは 8 件までです。',
  invalid:'名前またはリンクを確認してください。', unavailable:'受信リンクを利用できません。後でもう一度お試しください。', disconnected:'受信サービスに接続できません。オンラインになってから再試行してください。',
  timeout:'受信を確認できません。ネットワークを確認して再試行してください。', rate_limited:'操作が多すぎます。後でもう一度お試しください。', clipboard:'コピーできませんでした。後でもう一度お試しください。',
  advanced:'開発者向け設定', advancedHint:'承認、認証コード、短い返信、独自の監視ソース', healthJson:'JSON 形式のヘルスチェック',
};

export const websiteLanguages = {'zh-CN':cn, 'zh-TW':tw, 'en-US':en, 'ja-JP':ja};
export function websiteCopy(language:string):WebsiteCopy {
  return websiteLanguages[language as keyof typeof websiteLanguages] ?? en;
}
