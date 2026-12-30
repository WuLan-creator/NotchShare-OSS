# 在灵动岛收发邮件

在桌面客户端的 **设置 → 页面管理** 打开 **工具箱** 和 **提醒**。回到灵动岛，点 **工具箱 → 页面设置**，把邮箱图标或 **2 × 2**、**4 × 2** 小组件拖入布局。已有布局不会被覆盖。点图标打开收件箱，点小组件里的邮件直接读正文。点 **返回工具箱** 可以回到原来的布局。

| 邮箱和两种小组件 | 收到新邮件 |
| --- | --- |
| ![工具箱中的邮箱和两种尺寸的小组件](images/mail-widgets.png) | ![新邮件卡片包含主题、正文首句、发件人和时间](images/mail-alert.png) |

## 添加邮箱

已有邮箱时，在收件箱地址旁点 **＋ 添加账号**。点 **管理账号** 可更新授权或断开某个邮箱。**联系人** 是独立的通讯录入口。

先看 Gmail 或 Outlook 右边的按钮。两家服务分别开通，同一版本中的按钮可能不同。

![添加邮箱示例。Gmail 已开启岛内同步授权，Outlook 可打开网页版](images/mail-connect.png)

- **登录并同步**　点一下，在系统浏览器的 Google 或 Microsoft 官方页面选账号并授权。回到灵动岛，看到收件箱才表示连接成功。普通用户无需注册开发者应用。取消授权不会添加账号。
- **打开网页版**　使用浏览器收发邮件。该版本尚未为此服务开通岛内同步，网页登录不会开启邮件提醒。工作或学校账号可选 **同步设置 → Outlook 工作或学校网页版**。
- **其他邮箱**　先在邮箱服务商处开启 IMAP。填邮箱地址、登录名、密码或应用专用密码，再填服务商提供的服务器地址。需要发信时勾选 **同时设置 SMTP 发信**，收发信共用登录名和密码。只需要收信可留空 SMTP。

自行部署的开发者可在 **同步设置 → 开发者选项** 使用自己的[桌面应用注册信息](mail-oauth.md)。只在对应服务商的官方网站登录 Google 或 Microsoft 账号。

| 用途 | 连接时就加密（TLS） | 连接后升级加密（STARTTLS） |
| --- | --- | --- |
| IMAP 收件 | 993 | 143 |
| SMTP 发件 | 465 | 587 |

优先使用服务商提供的端口。两种方式都校验服务器证书。账号信息保存在本机，使用系统提供的加密服务。若提示无法安全保存，请先解锁系统钥匙串并重启 NotchShare。切勿把密码、授权文件或令牌发给他人。

## 阅读和提醒

- 每台电脑可添加 5 个邮箱，每个展示收件箱最近 20 封。首次同步只建立列表。开启新邮件提醒后，联网且未锁屏时约每 30 秒检查一次。关闭新邮件提醒后，约每两分钟检查一次。连接故障会延长间隔，没有账号时不轮询。也可以在收件箱手动刷新。
- 新到的未读邮件会出现在 **提醒**，显示主题、可用的首句摘要、发件人和时间。岛收起时会弹出提示，展开停留在其他页面时会在标题下显示 **新邮件**。点提醒卡或标题下的提示即可打开对应账号的这封邮件。若有未发送的草稿，会先问你是否保留。
- 打开成功后标为已读并移除对应提醒。点提醒卡旁的 **×** 只关闭这条提醒。旧授权仍能收信，若提示本机已读，请在 **管理账号 → 更新授权** 选择同一账号，同意邮件管理权限后即可同步此后打开的邮件。仅网页登录无法同步。
- 在 **提醒 → 提醒设置 → 新邮件** 关闭此类提醒。若只想暂时安静，使用 **暂不提醒**。关闭提醒不会隐藏工具箱里的邮件预览，分享屏幕时可先把小组件从布局中移除。
- 正文按需获取，保留标题、段落、表格、颜色等格式。邮件没有可用排版时显示纯文本。远程图片、脚本和表单不会加载。打开 HTTPS 链接前会显示实际地址。正文、摘要和通讯录不写入本地邮箱配置文件。
- 在 **管理账号** 移除账号，仅删除这台电脑的关联。要一并撤销浏览器授权，请前往服务商的账号权限页。

| 展开时收到新邮件 | 阅读和翻译 |
| --- | --- |
| ![写信时标题下显示新邮件提示，草稿仍在原位](images/mail-expanded.png) | ![阅读页右上角可翻译、回复、转发或删除，翻译栏可选语言和服务](images/mail-translator.png) |

## 下载附件

收件箱里的回形针表示检测到了附件。打开邮件，发件人下方会列出附件名和大小。点 **下载**，在系统窗口选择保存位置。保存后点 **所在文件夹** 可定位文件。点 **附件** 一栏可收起文件列表，腾出空间读正文。

| 选择要下载的文件 | 保存后定位文件 |
| --- | --- |
| ![邮件里有两个可单独下载的附件](images/mail-attachments.png) | ![保存完成后可定位文件或再保存一份](images/mail-saved.png) |

后台查收不会预先下载附件。文件不会自动打开。下载失败可点 **重试**。每封邮件最多显示 100 个附件，单个文件最多 32 MiB。IMAP 标有 ≈ 的大小是估算值。更大的文件和云盘共享链接请到原邮箱处理。仅使用 Outlook 网页版时，下载也在网页中完成。

## 处理邮件

- **翻译**　点阅读页右上角的 **翻译** 展开选择栏。默认用 MyMemory 自动识别原文并译成应用语言，也可手选 Google。部署者已配置[微软翻译](mail-oauth.md#微软翻译)时优先使用 Microsoft。点栏内的 **翻译** 才会将正文文本发给所选服务，不发送附件。请勿翻译敏感邮件。服务受网络和配额限制，失败时不会自动转交另一家。点 **查看原文** 随时切回。
- **回复和转发**　回复会预填回复地址和主题。转发会带上原邮件的文字，附件不会一起发出。支持一个收件人，发送前请核对确认框里的账号、地址和内容。服务商受理后请勿重复发送。
- **联系人**　可以在收件箱打开，也可以写信时按姓名或邮箱搜索。已授权的 Gmail 和 Outlook 会按需读取通讯录，并补充近期发件人。IMAP 只列近期发件人。选择联系人会填入收件人，保留已写的正文。
- **删除**　确认后移到邮箱的回收站。如 IMAP 服务器无法识别回收站或不支持安全移动，请到邮箱网页处理。

## Mail setup

Enable **Toolbox** and **Alerts** in desktop page management. Open the Toolbox layout editor and drag in Mail or either widget (2 × 2 or 4 × 2). Pick a message to read it inside the island.

- **Sign in & sync** opens the provider’s consent page in your system browser. The connection is ready when the inbox appears in the island. Ordinary users do not need to register an application.
- **Open webmail** only opens the provider’s site. This build has no in-app sync or alerts for that service. For work or school accounts, use **Sync settings → Outlook web for work or school**. Self-hosted builds can use **Sync settings → Developer options** for [provider registration](mail-oauth.md).
- For other accounts use IMAP (TLS 993 or STARTTLS 143). SMTP is optional for sending (TLS 465 or STARTTLS 587). Both use the same credentials. Follow your provider’s instructions for app passwords.
- Up to five accounts show the latest 20 inbox messages each. The first sync is silent. With **New mail** enabled, the unlocked app checks about every 30 seconds while online. With it off, it checks every two minutes. The interval increases after errors. Refresh manually if needed.
- Click a new mail alert or the cue under the island title to open that message in the right mailbox. Opening marks it read. Closing an alert only dismisses the alert. For older logins, choose **Accounts → Update access** to sync read status and manage messages. **Add account** is next to the inbox address.
- Message bodies are fetched on demand. The reader shows supported formatting and tables, blocks remote images and asks before opening HTTPS links. A paperclip marks detected attachments. Click **Download** under the sender, choose a location, then **Show in folder**. The reader lists up to 100 files per message and saves up to 32 MiB per file. Use webmail for larger files and cloud references.
- **Translate** defaults to MyMemory, or Microsoft if configured. Google remains selectable. Confirming translation shares the message text with the selected service. Attachments stay out of translation requests. Avoid sensitive content. Network and service limits apply.
- **Contacts** loads authorized contacts on demand and suggests recent senders. IMAP shows recent senders only. Compose, reply or forward plain text to one recipient after confirmation. Attachments are omitted. **Delete** asks before moving a message to Trash.
- Local account credentials are encrypted. Removing an account disconnects this computer. Revoke access separately at the provider if needed.
