# 网站单向通知中转

[网站接入示例](../../docs/website.md)面向使用者。这个目录只负责中转，和 AI 体验、双向网站操作、电脑配对相互独立。

## 自建

1. 确认账户使用 Workers Free，检查 [Workers](https://developers.cloudflare.com/workers/platform/pricing/) 与 [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) 的共享限额。仅需 SQLite 类型的 Durable Object 绑定和限流绑定。代码不在其中写入消息或设备记录。
2. 在此目录使用 Wrangler 部署 [配置](./wrangler.jsonc)。保持调用日志、日志推送、预览和 workers.dev 入口关闭。不要记录请求路径，专属链接有发送权限。首次部署时创建 Channel，后续保留迁移记录。
3. 在 Worker 的「设置 → 域和路由」绑定一个空闲的独立子域名并启用 HTTPS。只让它服务这个独立主机。自建发行版应同步更改 [客户端主机](../../ui/app/website-hooks.cjs)、剪贴板敏感链接规则和测试。客户端只使用出站 HTTPS 与 WSS，默认端口 443。
4. 本地用 Node.js 24 在项目根目录运行 `node --test tests/website-hooks.test.cjs`。连接后发送测试、重置链接、确认旧地址失效。勿将真实专属链接粘到公开测试记录。

## 传递语义

- 桌面在本地生成随机接收密钥并用系统密钥服务保护。出站 WebSocket 通过独立接收密钥认证。发送地址无法读取消息、审批事务或重置连接。
- 只接受服务端发送的 JSON 正文，最大 8 KiB。标题最多 96 个字符，摘要最多 480 个字符。忽略动作、脚本及其他多余字段。发送方自行去除密码、个人信息和内部地址。
- 接收端确认后返回 200，代表软件已收件。电脑断线、锁定或超出 4 秒确认窗口会返回 503，服务端没有离线队列。重复投递应沿用相同的 event_id。限流返回 429，调用方请延迟重试。
- 连接采用可休眠的 WebSocket。待确认消息只在内存中暂留，单个频道最多 32 条。重置或移除会关闭连接，旧地址再无接收者。
