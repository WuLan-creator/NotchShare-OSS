# 把自己的网站接到灵动岛

V1.2 新安装时默认开启「网站监控」。打开 **设置 → 网站管理** 即可添加网站。升级后会保留你原先的页面选择，找不到入口时，请先在 **设置 → 页面管理** 打开「网站监控」。这三种接入方式都无需 SSH 账号，也无需给桌面电脑开放公网入站端口。

先选想看到的内容。同一台电脑可以同时添加多个网站。

| 目标 | 网站要做什么 | 用户点击哪里 |
| --- | --- | --- |
| 公开网址打不开、响应超时 | 保持网页可公开访问 | 网址监控 → 开始监控 |
| 某项任务失败，想直接收到报错原因 | 网站后台发送通知并验证送达 | 一键开启网页互动 → 一键链接 |
| 查看最新业务状态，在岛上审批、回复或填验证码 | 网站提供 v2 快照、权限校验和操作回执 | 开发者选项 → 连接网站或导入连接文件 |

普通网址检查无法推断爬虫有没有跑完、页面有没有新增订单或 JavaScript 是否成功渲染。业务判断由网站负责。客户端负责呈现、暂缓、提醒和提交用户的选择。

## 网址监控

输入首页域名或完整公开网址，例如 `example.org`，点 **开始监控**。没有填写协议时使用 HTTPS。最多可添加 24 个网址。地址请勿带账号密码、查询参数或片段。

- 检查从当前电脑发起，通常每分钟一次，单次超时为 8 秒。连续三次异常才提醒，明确恢复后再通知一次。电脑断网、休眠或检查结果过期时，不会据此认定网站宕机或已经修复。
- 首页正常响应或跳转到可识别的登录页时，列表显示 **在线 · 响应毫秒数**。耗时从这台电脑发出请求算到收到响应头。不会沿着登录跳转提交任何凭据，也不会使用浏览器的登录状态。
- 直接返回 401、403 或 407 时，显示访问受限和响应时间。不能据此判定宕机或恢复。无效地址、循环和不安全的跳转仍会拦截。需要知道后台任务的实际情况，再接入下方通知。

## 一键开启网页互动

![网站管理中的一键链接与管理员申请互动示例](images/website-interaction.png)

1. 点击 **一键链接**。首次点击会为当前电脑准备一条专属发送链接，并把链接、测试标识和接入提示词一起复制。再次点击复用选中的链接。已有多个网站时在 **管理链接** 里选择或新增，每台电脑最多 8 个。
2. **只粘贴给有权维护这个网站且你信任的 AI**。提示词请它把链接保存在网站后台密钥 `NOTCHSHARE_WEBHOOK_URL` 中，接好异常和恢复事件，并实际发一次测试。电脑应在线、未锁屏。[给维护 AI 的步骤和测试程序](website-ai.md)
3. 电脑连上中转站后显示「等待网站发来消息」。网站第一次发来通知后才显示已收到。测试标识匹配时，另行显示通知测试通过。网站后台通过 HTTPS 443 发出请求，桌面端通过加密 WebSocket 接收，不必开放新的入站端口。
4. 如果希望在岛上审批，维护 AI 还需接入下面的互动接口。请登录网站管理页，下载并双击一次性 `.notchshare` 授权文件，核对域名、选择允许互动、预览后保存。保留网站的权限检查和操作回执。设置页的同意、拒绝动画只演示操作效果，绝不会授予实际权限。

通知只传递文本。下方是服务器应发送的 JSON 示例，实际请求用服务端密钥作为 HTTPS POST 地址。测试时按复制的提示词使用 `info` 和本次 `event_id`。

```json
{"title":"订单导入失败","message":"源站响应超时","group_key":"orders"}
```

| 字段 | 用法 |
| --- | --- |
| `title` | 必填的简短标题，最多显示 96 个字符。 |
| `message` | 可选的报错摘要，最多显示 480 个字符，也兼容 `summary`。仅发送便于判断的问题描述。 |
| `level` | 默认 `error`，还支持 `warning`、`info` 和 `recovered`。确认恢复后，用同一链接发一条 `recovered`。 |
| `event_id` | 可选的单次投递标识。重试同一条消息时沿用，下一次独立报错或恢复应换新值。 |
| `group_key` | 同一故障反复上报时可用相同标识，例如 `orders`。标题带动态数字时尤其有用。 |

使用 `Content-Type: application/json`，正文总大小不超过 8 KiB。两个标识都只允许英文字母、数字、句点、下划线、冒号和连字符，长度不超过 80。请从服务器发送，带浏览器 `Origin` 请求头的消息会被拒绝。

客户端在内存中最多保留最近一小时内的 512 个事件标识，重启后清空。同一链接一分钟内的报错会合并计数。持续故障的普通提醒一小时后退出灵动岛，同一故障持续上报时保持安静。独立的故障来源应使用各自的链接，便于分别恢复。

**如何判断送达**　HTTP 200 和 `{"delivered":true}` 表示在线客户端已确认收件，不能说明用户已经阅读或处理。429 表示请求过多。503 表示离线、服务不可用或暂时无法确认，可能出现客户端已收到但回执超时的情况。中转站不保存消息历史，不补发离线期间的消息。需要重试时由发送方按间隔重试并保留 `event_id`，不要持续快速重发。

**如何保护链接**　拿到专属链接的人能向该电脑发消息。若链接泄露，选择 **管理链接 → 重置链接**，再次点 **一键链接**，让维护 AI 更新网站后台。NotchShare 会跳过这类链接和提示词的本机剪贴板历史记录和跨设备同步，系统剪贴板、其他软件或 AI 的对话历史仍可能保留它们。系统无法安全保存凭据时，先恢复系统凭据服务，或继续使用网址监控。

## 开发者选项

这里保留原网站连接、监测来源、JSON 导入、示例及旧版授权。已经连接的 v2 网站继续由客户端直接读取。下文的服务器接口、反向代理与数据库示例仅用于 v2 业务接入。只想看报错的开发者可以停在上一节。

### 第一次连接

1. 在网站管理页登录，点 **连接 NotchShare**。网站按下文生成一个 `.notchshare` 文件。桌面应用也支持手填网站提供的完整地址和配对码。
2. 打开文件，或在 **设置 → 网站管理 → 开发者选项** 中选 **导入连接文件**。核对域名，只为信任的网站开启处理事务。
3. 点击预览，检查站点名称、实际权限和内容，再点保存。预览会兑换一次性码。超时、取消后重来或再连另一台电脑，请重新生成文件。
4. 到 **网站监控** 查看详情。第一次测试时，先发布一次正常结果，再发布两次不同轮次的失败。确认卡片能弹出，并检查恢复是否生效。
5. 移除连接时，同时在网站后台吊销相应设备。删除已用文件，勿将其转发或提交到 Git。

### 网络和端口

```text
NotchShare 客户端 ──出站 HTTPS──▶ 网站原域名 TCP 443
                                ├── /                 原有网站
                                └── /notchshare/v2/   同机反向代理
                                        ↓
                               127.0.0.1:8765 或现有后端
```

- 桌面端主动拉取快照，不需要公网 IP、入站 Webhook、路由器端口转发或 Tailscale 账号。只读通常每 60 秒检查一次，互动连接通常每 3 秒检查一次。服务器可按授权内容返回 `304`。网络故障时退避。
- 正式连接文件使用有效证书、公开可解析的域名和标准 HTTPS 端口 443。URL 必须以 `/notchshare/v2/` 结尾。不要在地址中写账号、口令或参数。使用同域相对路径指向详情页。
- 本机回环、私有地址、Tailscale IP、部分代理生成的合成 IP 和重定向均可能被客户端拒绝。遇到失败先检查域名解析、证书和路径。请为这个域名提供可验证的真实地址。
- 下例中的 8765 仅在网站服务器本机监听，可用 `serve --port 8766` 修改，并同步调整反向代理。已有后端可直接实现三个接口，连这个本地端口都不需要。不要把开发服务器直接暴露到网络。

### 用 Python 跑通只读接入

示例使用 Python 3.11+ 标准库和 SQLite。进入仓库根目录，使用同一个账号、工作目录和数据库启动服务和发布事件。正式部署时把数据库放在静态文件目录以外，使用绝对路径并限制读写权限。

```sh
python3 examples/website/notchshare.py --name "采集中心" serve
```

将下列内容放入已有 HTTPS 站点的 Nginx `server` 块。保留原始路径，禁止代理缓存。多机部署请将回环地址换成受保护的内部上游，并自行配置访问控制。

```nginx
location ^~ /notchshare/v2/ {
    client_max_body_size 8k;
    proxy_pass http://127.0.0.1:8765;
    proxy_set_header Host $host;
    proxy_set_header Authorization $http_authorization;
    proxy_set_header If-None-Match $http_if_none_match;
    proxy_cache off;
    proxy_buffering off;
    proxy_connect_timeout 3s;
    proxy_read_timeout 10s;
}
```

生产环境可将 `Connector` 作为 WSGI 应用挂载到现有后端，保持完整 PATH_INFO。使用进程管理、TLS、限流和正常的备份策略。日志不要记录请求正文、授权头、邀请码、人工答案或验证码图片。

另开终端。把 `https://status.example.org` 替换成自己的真实站点。以下命令生成一次只读授权文件。只通过本人受控的方式取回该文件。

```sh
python3 examples/website/notchshare.py publish orders "订单采集" 1 ok
python3 examples/website/notchshare.py pair https://status.example.org orders.notchshare
```

完成桌面配对后，逐个发布下列变化。等待客户端读取每种状态，或在客户端主动刷新。最后两行演示恢复。

```sh
python3 examples/website/notchshare.py publish orders "订单采集" 2 partial --reason "还在分页"
python3 examples/website/notchshare.py publish orders "订单采集" 3 failure --reason "连接超时"
python3 examples/website/notchshare.py publish orders "订单采集" 4 failure --reason "连续超时" --path /admin/orders
python3 examples/website/notchshare.py publish orders "订单采集" 5 ok
python3 examples/website/notchshare.py publish orders "订单采集" 6 ok
python3 examples/website/notchshare.py devices
```

撤销时使用 `python3 examples/website/notchshare.py revoke 设备ID`。示例中一次性文件有效十分钟，每台设备凭据有效九十天，到期重新配对。服务器持久化存储凭据摘要。请定期清理失效凭据并审查设备权限。

### 给后台加一个「连接 NotchShare」按钮

复用你网站现有的登录和防跨站请求伪造保护。以下是 Flask 路由示例，使用与上面相同的数据库。把 `require_monitor_admin`、`current_user`、`csrf_token`、域名和目录替换成业务系统中的实现。站点地址来自服务器可信配置。

```python
# 将 examples/website/notchshare.py 放到网站的 Python 模块目录
import json
from flask import Response
from notchshare import Connector

connector = Connector("/srv/private/notchshare.sqlite3", "采集中心")

@app.post("/admin/connect-notchshare")
@require_monitor_admin
def connect_notchshare():
    data = connector.invite("https://status.example.org", actor=str(current_user.id))
    return Response(json.dumps(data), mimetype="application/json", headers={
        "Content-Disposition": 'attachment; filename="monitor.notchshare"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    })
```

```html
<form method="post" action="/admin/connect-notchshare">
  <input type="hidden" name="csrf_token" value="{{ csrf_token() }}">
  <button type="submit">连接 NotchShare</button>
</form>
```

连接文件上限 4 KiB，仅含 `schema`（`notchshare.connect.v2`）、`endpoint`（完整接口根地址）和 `code`（一次性随机码）。网站不得把长效设备令牌、登录 Cookie 或任务结果放入文件。示例数据库的状态列表对所有被授予只读权限的设备可见。多租户系统必须按租户隔离数据库或按账号过滤每一行。

### 按自己网站的节奏决定提示

```python
# 在一轮任务收尾时调用，同一轮重试复用同一个单调递增的序号。
connector.observe("orders", "订单采集", run_number, "failure",
                  reason="请求超时", path="/admin/orders")
```

| 网站上观察到的结果 | 示例参数 | 用户感知 |
| --- | --- | --- |
| 在跑、未覆盖全部页面、证据不足 | `partial` | 详情可查，不打扰 |
| 本轮已结束并明确失败 | `failure` | 独立连续两轮失败后提醒一次 |
| 有人必须处理，例如登录失效 | `action` | 立即提醒，可带同域处理入口 |
| 采集确实成功，包括正常零新增 | `ok` | 已有事件待连续两次成功后确认恢复 |

按任务自身的计划周期设置检查。每小时任务还在跑时，不要因跨过整点就报告故障。同一轮的重试、读取快照次数、访问一个页面的次数都不算新的轮次。调度器停跑需由独立看门狗按计划和宽限期判断，再发布专门的健康状态。

同一故障要保持 `incident_id` 稳定，进入新事件时再更换。只有确定同一个根因时才复用 `group_id`。已知悉只影响这一事件。暂缓可选一小时或明早九点，同网站的独立故障和待办仍可出现。普通卡片一小时后收回，网站详情保留当前状态。断网、任务消失和数据过期不能证明修复成功。

### 添加审批、短文本和验证码

只读命令不会签发可处理业务的权限。网站在服务端给 `Connector` 提供 `authorize(con, actor, task_id)` 与 `handle(con, actor, item, value, request_id)` 两个回调，只有已获权限的操作者可以请求 `invite(..., tasks=True)`。显示任务和提交时均需检查操作者当前权限。用户在客户端也必须明确勾选处理事务。

```python
# 下列业务回调由你的网站实现。此实例同时处理 WSGI 服务和生成邀请。
connector = Connector("/srv/private/notchshare.sqlite3", "采集中心",
                      authorize=may_review, handle=apply_decision)
invitation = connector.invite("https://status.example.org", actor="reviewer-7", tasks=True)
connector.task("reviewer-7", "允许查看报告？", kind="approval",
               body="同事申请查看本月报告", job_id="report-123")
connector.task("reviewer-7", "填写交付说明", kind="text", ttl=300, limit=80)
```

在同一 SQLite 事务内处理本地变更并返回 `accepted` 或 `rejected`。跨服务任务请实现可靠队列、幂等消费和最终回执，避免把投递成功解释为业务完成。通用 Python 连接器内置审批和短文本。需要图片、换图和有限次尝试时，参考[模拟站完整实现](../examples/site-connector-python/server.py)和[客户端协议校验](../ui/app/site-v2-contract.cjs)。

- 验证码由网站取得并绑定当前会话，作为 `captcha` 事务发布。用户手填后提交，网站验证。请勿把答案写入快照或日志。
- 换图或答错时更新版本，客户端清空此前输入。过期时禁止提交旧图。网站仍需人工处理时发布新的有效任务或提供获取新图的操作。只有状态文案、没有事务时，客户端无法凭空生成输入框。
- 锁屏或数据过期后暂时隐藏互动内容，恢复时重新确认网站状态。业务动作单独授权，不能通过提醒直接执行任意系统命令。

### 接口速查

| 相对路径 | 鉴权与结果 |
| --- | --- |
| `POST enroll` | JSON `code`、`scopes`。一次性兑换。返回设备 `token` 和实际 `scopes`。 |
| `GET snapshot` | Bearer 设备令牌。返回 `notchshare.site.v2` 的站点状态、可见任务与回执。内容未变返回对应 ETag 的 `304`，任务原截止时间不延长。 |
| `POST action` | Bearer 设备令牌。JSON 携带 `task_id`、`revision`、`request_id` 和选项或答案。`202` 表示已接收。按请求 ID 从后续快照确认结果。 |

相同请求 ID 和内容可安全重试。权限失效会被拒绝，内容冲突或已被他人处理返回 `409`，过期和旧版本返回 `410`。参考实现限制每个快照最多 64 项状态、64 项待处理事务，客户端对响应体设 2 MiB 上限。对接前可运行以下测试。

```sh
python3 -B -m unittest discover -s examples/website -p 'test_*.py'
python3 -B -m unittest discover -s examples/site-connector-python -p 'test_*.py'
```

本机模拟站仅用于开发环境的回环测试。正式客户端对生产网站保持 HTTPS 和地址校验。若只看到「打开网站」，依次检查权限是否含 `tasks`、页面是否返回有效的互动任务、任务是否过期、系统是否锁定。
