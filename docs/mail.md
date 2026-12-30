# 在灵动岛收发邮件

在桌面客户端的 **设置 → 页面管理** 打开 **工具箱** 和 **提醒**。回到灵动岛，点 **工具箱 → 页面设置**，把邮箱图标或 **2 × 2**、**4 × 2** 小组件拖入布局。已有布局不会被覆盖。点图标打开收件箱，点小组件里的邮件直接读正文。点 **返回工具箱** 可以回到原来的布局。

| 邮箱和两种小组件 | 收到新邮件 |
| --- | --- |
| ![工具箱中的邮箱和两种尺寸的小组件](images/mail-widgets.png) | ![新邮件卡片包含主题、正文首句、发件人和时间](images/mail-alert.png) |

## 添加邮箱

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

- 每台电脑可添加 5 个邮箱，每个展示收件箱最近 20 封。第一次连接只载入列表，不会把旧的未读邮件都弹出来。正常联网且未锁屏时约每两分钟检查一次，也可以点刷新。连接故障时自动降低检查频率。没有添加账号时不会轮询。
- 新的未读邮件会出现在 **提醒**。左侧显示主题和可用的首句摘要，右侧显示发件人和时间。点卡片直接在工具箱读信，点 **×** 只关闭这条提醒。两种操作都不会删除邮件或改动服务器的已读状态。
- 在 **提醒 → 提醒设置 → 新邮件** 关闭此类提醒。若只想暂时安静，使用 **暂不提醒**。关闭提醒不会隐藏工具箱里的邮件预览，分享屏幕时可先把小组件从布局中移除。
- 阅读时按需获取纯文本，正文和摘要不写入本地邮箱配置文件。不加载邮件里的远程图片。当前支持向一个收件人写纯文本邮件，发送前会弹出本机确认框。服务商受理后请勿重复点击。附件、翻译和邮箱文件夹管理暂未提供。
- 在 **邮箱账号** 移除账号，仅删除这台电脑的关联。要一并撤销浏览器授权，请前往服务商的账号权限页。

## Mail setup

Enable **Toolbox** and **Alerts** in desktop page management. Open the Toolbox layout editor and drag in Mail or either widget (2 × 2 or 4 × 2). Pick a message to read it inside the island.

- **Sign in & sync** opens the provider’s consent page in your system browser. The connection is ready when the inbox appears in the island. Ordinary users do not need to register an application.
- **Open webmail** only opens the provider’s site. This build has no in-app sync or alerts for that service. For work or school accounts, use **Sync settings → Outlook web for work or school**. Self-hosted builds can use **Sync settings → Developer options** for [provider registration](mail-oauth.md).
- For other accounts use IMAP (TLS 993 or STARTTLS 143). SMTP is optional for sending (TLS 465 or STARTTLS 587). Both use the same credentials. Follow your provider’s instructions for app passwords.
- Up to five accounts show the latest 20 inbox messages each. The first sync is silent. Checking normally runs every two minutes while unlocked. Refresh manually if needed. The alert opens the matching email, and its close button dismisses just the alert. Neither changes the message on the server. You can turn off **New mail** in notification settings.
- Account credentials are encrypted locally. Message bodies are fetched on demand and displayed as text. Sending is plain text to one recipient with a confirmation prompt. Attachments and translation are not included. Removing an account only disconnects this computer. Revoke access separately at the provider if needed.
