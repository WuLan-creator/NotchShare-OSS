# 在 NotchShare 连接 Gmail 和 Outlook

本文供发行方和自行部署的开发者使用。普通用户按[添加邮箱](mail.md#添加邮箱)操作即可。发行方为每家服务注册桌面应用后，用户点 **登录并同步** 即可在服务商网页选择账号并授权。浏览器显示成功后，还需回到 NotchShare 核对收件箱。

未配置的服务默认提供 **打开网页版**。开发者可在 **工具箱 → 邮箱 → 添加邮箱 → 同步设置 → 开发者选项** 单独配置。成功授权的账号仍保留在本机时，添加同一服务的其他账号可复用应用注册信息。每个邮箱都要分别登录授权。

| 服务 | 开发者选项 | 发行方预先提供的环境变量 |
| --- | --- | --- |
| Gmail | 在本机文件选择框中选择 Google 下载的桌面应用 OAuth JSON | `NOTCHSHARE_GOOGLE_CLIENT_ID`、`NOTCHSHARE_GOOGLE_CLIENT_SECRET`（配置中有此值时提供） |
| Outlook | 填写 Microsoft 应用程序的客户端 ID | `NOTCHSHARE_MICROSOFT_CLIENT_ID` |

变量由启动 NotchShare 的进程读取。修改后完全退出并重新启动。不要把 JSON、密钥、浏览器回调网址或令牌发给 AI、写入仓库或贴到工单。公开发行包需要使用发行方自己的注册应用并完成适用的审核。

## Gmail

1. 在 Google Cloud 项目里启用 Gmail API 和 People API，设置授权同意屏幕。测试阶段将用于验收的账号列为测试用户。
2. 在 [Google Auth Platform 客户端](https://console.cloud.google.com/auth/clients) 创建 **桌面应用**，下载 JSON。文件应有 `installed.client_id`，保留 Google 提供的 `installed.client_secret`。网页应用和服务账号的凭据不适用。详见 [Google 桌面应用 OAuth 指南](https://developers.google.com/identity/protocols/oauth2/native-app)。
3. 使用 `gmail.modify` 收发邮件、标记已读和移到回收站，使用 `contacts.readonly` 按需[读取联系人](https://developers.google.com/people/api/rest/v1/people.connections/list)。不授权联系人时仍可使用邮件功能。旧版 `gmail.readonly` 和 `gmail.send` 账号可继续收发邮件，用户更新授权后才可管理邮件。对外发布前按 [Gmail 权限及审核说明](https://developers.google.com/workspace/gmail/api/auth/scopes) 完成适用的应用验证，核实翻译服务的数据使用与披露要求。

## Outlook

1. 在 [Microsoft Entra 管理中心](https://entra.microsoft.com/) 选择有应用注册权限的组织目录。目录列表为空时，请联系组织管理员或使用已有注册权限的账号。参见[微软应用注册要求](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app)。使用本实现的 `common` 登录入口时，按目标受众选择多租户组织账号，支持 Outlook.com 时也允许个人 Microsoft 账号。记下应用程序（客户端）ID。
2. 使用**移动和桌面应用程序**公共客户端，登记回环重定向地址 `http://127.0.0.1/`，保留根路径。登录时操作系统临时分配本机端口。若门户输入框拒绝 HTTP 回环 IP，请按 [Microsoft 回环 URI 指南](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url#prefer-127001-over-localhost) 使用应用清单配置。不要填写任意外部回调或创建客户端密钥。
3. 选择 Microsoft Graph 的**委托权限**。通过 [User.Read](https://learn.microsoft.com/en-us/graph/api/user-get?view=graph-rest-1.0) 获取登录邮箱，`Mail.ReadWrite` 读取和管理邮件，`Mail.Send` 发送邮件，`Contacts.Read` 读取通讯录，`offline_access` 用于[续期授权](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow#refresh-the-access-token)。组织可能要求管理员同意或[发布者验证](https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview)。

## 验收

- 先用 `node --test tests/mail-oauth.test.cjs` 运行模拟测试。依赖沿用桌面构建安装的邮件解析库。测试不会打开浏览器、监听真实端口或访问邮箱。
- 真实登录需由账号所有者操作。先取消一次，确认没有新增账号。重新授权，核对浏览器显示的账号与收件箱地址一致。回调只监听本机 `127.0.0.1`，使用随机端口、PKCE 和一次性状态校验，取消或等待五分钟后关闭。
- 首次同步只建立收件列表。使用无敏感信息的测试邮件，检查收起、展开、多个邮箱同号邮件的提醒。点提醒应打开对应账号的邮件，确认本机及服务端已读。单独关闭提醒不改邮件。验证表格与正文格式显示、外部链接确认和可选翻译。远程图片和脚本不会加载。
- 用包含多个附件的邮件检查文件名、大小、取消、另存为、定位文件和失败重试。核对下载结果与原文件一致。下载仅读取当前打开的邮件，由系统另存为窗口选择位置。附件不会交给翻译服务。
- 需测试发件时，仅向自己的测试邮箱发一封纯文本邮件，并亲自确认收件地址与内容。支持一个收件地址，主题最多 200 字，正文最多 20,000 字。[Gmail 发件返回邮件对象](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send)，[Microsoft Graph 返回 202](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0#response)。两者都只确认邮件服务受理。请在收件端另行核实送达，网络中断时先核对已发送记录，再决定是否重发。
- 在服务商侧撤销测试授权，检查续期失败后能重新授权。移除本机账号后不再同步该邮箱。若要一并撤销服务商授权，请在相应账号的应用权限页操作。

## 微软翻译

默认使用免配置的 MyMemory。仅在你已有 [Microsoft Translator 授权](https://learn.microsoft.com/en-us/azure/ai-services/translator/text-translation/reference/authentication) 且了解自己订阅的费用与额度时，才配置微软翻译。这个服务与 Outlook 邮箱登录相互独立。

启动桌面进程前，在本机环境中提供 `NOTCHSHARE_MICROSOFT_TRANSLATOR_KEY`，区域资源还需要 `NOTCHSHARE_MICROSOFT_TRANSLATOR_REGION`。重启后，翻译器列表会优先选择 Microsoft。移除配置并重启即可恢复 MyMemory。不要将密钥提交到仓库或打包进安装程序。主进程只向阅读页报告是否配置，不将密钥交给界面。用户点击翻译时只请求选定的服务。
