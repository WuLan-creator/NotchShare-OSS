# NotchShare 免费体验网关

桌面端通过独立的 HTTPS 域名访问此 Worker。网站提醒服务无需接触 AI 请求、密钥或数据库。

## 部署

使用兼容日期 `2026-03-05` 并启用 `enable_request_signal`，让用户在首段文字生成前断开时，网关能取消读取并退回个人次数。

1. 核对账户为 Workers Free。在 [Workers AI 免费额度](https://developers.cloudflare.com/workers-ai/platform/pricing/) 用尽时停止服务，不开通 Workers Paid、AI Gateway 预付额度、KV 或 R2。单个 Worker 无法强制账户始终处于免费计划。
2. 新建一个 D1 数据库，在 Console 中执行 [schema.sql](./schema.sql)。新建独立模块 Worker，使用 [worker.mjs](./worker.mjs) 作为入口，无需编译或安装依赖。使用当前兼容日期。
3. 在 Settings → Bindings 中添加 D1 绑定 `DB` 和 Workers AI 绑定 `AI`。在 Variables and Secrets 中添加 Secret 类型的 `TRIAL_SALT`，由密码管理器生成至少 32 字节的随机值并编码为十六进制。保持这个值稳定，替换后已有匿名计数将无法匹配。
4. 发布前关闭 Workers Logs 和 Traces。不要在代理、日志转发或调试工具中记录请求正文和授权头。在 Domains & Routes 中添加专用的 `ai.<域名>`，关闭额外的 workers.dev 和版本预览入口。自建客户端应同步配置这个固定主机。
5. 使用全新随机安装码调用 `POST /v1/status` 检查剩余次数，再发送一条公开的测试问题到 `POST /v1/chat`。验证逐段收到回复及结束标记，随后检查剩余次数少了一次。离线回归可在项目根目录用 Node.js 24 执行 `node --test tests/ai-trial-worker.test.cjs`。

默认模型为 [Mistral Small 3.1](https://developers.cloudflare.com/workers-ai/models/mistral-small-3.1-24b-instruct/)，通过 Workers AI 绑定直接调用。账户内各应用共享 Workers 请求和 AI 计算额度，每人 10 次是个人上限。即使仍有个人次数，公共服务也可能因额度耗尽而临时不可用。[D1 免费额度](https://developers.cloudflare.com/d1/platform/pricing/) 另行计算。上游在首段有效文字前失败时，网关退回本次个人次数，保留 IP 请求计数以防反复消耗资源。已返回文字的请求即使随后取消也会计数。

通过 API 更新代码时，在 [上传元数据](https://developers.cloudflare.com/workers/configuration/multipart-upload-metadata/) 中设置 `keep_bindings: ["secret_text"]` 并保留 DB、AI、非敏感变量及关闭日志的设置。不要重新生成 `TRIAL_SALT` 或把它放进源代码。

## 可调整变量

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `TRIAL_LIMIT` | `10` | 每个安装码的次数。填 `20` 即可调整，无须重新安装客户端 |
| `TRIAL_MODE` | `lifetime` | 改为 `daily` 时每个 UTC 自然日重新计算。两种模式独立计数 |
| `IP_DAILY_LIMIT` | `60` | 同一出口 IP 每 UTC 日的对话调用上限，同网用户共享 |
| `TRIAL_ENABLED` | `1` | 设为 `0` 可暂停本服务 |

每台设备使用本地随机安装码。重装或清除身份资料可能生成新的安装码，匿名试用无法保证一台物理设备只领取一次。D1 只记录计数周期、设备或 IP 的加盐摘要和次数。IP 摘要按 UTC 日更换，后续对话请求分批清理过期日计数。网关不存储聊天内容，不启用 AI Gateway 缓存或日志。详见 [Cloudflare 的数据处理说明](https://developers.cloudflare.com/workers-ai/platform/data-usage/)。

## 客户端协议

两个接口均使用 HTTPS POST，`Content-Type: application/json`，`Authorization: Bearer <本地随机生成的64位十六进制安装码>`。安装码只代表匿名配额，不能用于读取历史或绑定账号。不要在网址中携带凭据。

- `/v1/status` 接收 `{}`，返回 `available`、`remaining`、`limit`、`mode`，不消耗对话次数。
- `/v1/chat` 接收 `{"locale":"zh-CN","messages":[{"role":"user","content":"什么是时区？"}]}`。最多带三轮历史和当前问题。消息按 user、assistant 交替，单次提问不超过 2,000 个 Unicode 码点，全段不超过 6,000 个。回复上限为 512 个模型 token。
- 流式回复使用 SSE 的 `choices[0].delta.content` 和 `[DONE]`。响应头 `X-Trial-Remaining`、`X-Trial-Limit` 表示本次扣减后的余额与上限。
- 请求超限时 HTTP 429 返回 `quota_exhausted` 或 `rate_limited`。无效输入返回 HTTP 400。服务暂不可用时返回 HTTP 503 或在已开启的流中发送 `{"error":"unavailable"}`。

## 私有部署的外部适配器

官方默认配置仅使用 Cloudflare。外部服务的免费条件和数据政策不同，单凭模型名称或客户端语言无法保证不收费或不保留数据。需要严格限制在 Cloudflare Free 时，请保持下列开关关闭，勿配置外部密钥。

私有部署者须先确认服务条款、地区、费用和数据处理规则并告知用户。只有明确设置 `ENABLE_GLM=1` 并配置 `GLM_API_KEY` Secret 时，中文请求才会使用智谱 `glm-4-flash`。英文请求须同时设置 `ENABLE_GEMINI=1`、`GEMINI_API_KEY` Secret 和以英文逗号分隔的 `GEMINI_COUNTRIES` 地区白名单，且 Cloudflare 判断的国家或地区在名单中，才会使用 Gemini。请查看 [Gemini API 条款](https://ai.google.dev/gemini-api/terms)，包括欧洲的付费限制与免费服务的数据处理方式。网关不会把同一条请求自动转交另一服务商。
