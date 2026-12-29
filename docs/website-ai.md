# 给网站维护 AI 的接入步骤

先确认用户指定的网站、部署环境和有权审批的管理员。站点或权限不明确时，先做离线测试，向用户确认缺项。**专属链接只允许发通知。** 即使已送达，仍需管理员在网站签发邀请，并在电脑上确认允许互动。

## 1. 从网站后台发一次测试通知

仅将提示词中的专属链接写入该站点的服务端密钥 `NOTCHSHARE_WEBHOOK_URL`。通过部署平台的私密配置注入，禁止复制到仓库、浏览器代码、命令行、日志、工单或回复中。关闭请求路径和请求体的调试记录。无法安全保存时，交由用户在密钥管理页填写。泄露时在 NotchShare 重置链接并更新后台。

在已注入密钥的网站后台运行 [测试脚本](../examples/website/check_webhook.py)。用提示词中的完整 `event_id` 替换第一项，用该网站的小写域名替换第二项。域名只显示在消息中。

```sh
python3 -B examples/website/check_webhook.py "$EVENT_ID" status.example.org
```

其他语言也可直接发送一次 HTTPS POST。只允许官方主机 `hook.tendercctegiec.top` 的 `/v1/push/` 加 64 位小写十六进制路径，校验证书，禁止重定向，设置超时。使用 `Content-Type: application/json`，不要附带 Cookie、账号、授权头或浏览器 Origin。用提示词的原值替换下方示意标识。

```json
{"title":"网站通知测试","message":"status.example.org 的网站后台已发起通知测试。","level":"info","event_id":"ns-check-<32位小写十六进制>"}
```

只有 **HTTP 200 且 JSON 的 `delivered` 为布尔值 `true`** 才报告客户端已收件，无法据此判断用户是否已读。429 请延后，503 或超时表示送达未确认，请核实电脑在线且未锁屏。重试同一测试沿用原 ID。新的业务事件使用独立 ID，故障与恢复规则见[网站接入教程](website.md)。

## 2. 让管理员亲自开启互动

已有 v2 接口时沿用它和原有权限体系，保留既有设备。新接入可使用 [审批示例](../examples/website/approval_demo.py)、[连接器](../examples/website/notchshare.py) 和上面的测试脚本。三个文件同目录，Python 3.11+ 标准库即可。示例使用单独的 SQLite 文件，只为当前管理员创建虚拟访客小林查看示例报告的申请。禁止把测试绑定到真实账号授权、数据修改或系统命令。

在服务端用可信配置指定域名和私有目录。将 `is_monitor_admin` 接到本站的实时权限查询，输入是稳定的管理员 ID，只有有效管理员返回布尔值 `True`。每个站点、租户和环境使用独立私有目录，置于静态资源目录之外。下面是接入现有 WSGI 网站的示例，替换三个业务函数和路径。

```python
from approval_demo import ADMIN, BASE, ApprovalDemo

demo = ApprovalDemo("/srv/private/notchshare-demo", "status.example.org",
                    is_admin=is_monitor_admin)

def application(env, start_response):
    path = env["PATH_INFO"]
    if path.startswith(BASE):
        return demo(env, start_response)  # 仅 enroll、snapshot、action
    if path.startswith(ADMIN):
        # 使用网站原有的登录态与 CSRF 校验。失败时应拒绝请求。
        user = authenticated_admin(env)
        env["notchshare.admin_id"] = str(user.id) if user else None
        env["notchshare.csrf_verified"] = bool(user) and verify_csrf(env) is True
        return demo(env, start_response)
    return existing_application(env, start_response)
```

两个 `notchshare.*` 键只能由服务器中间件写入。不要从 HTTP 头、表单、链接或提示词读取管理员身份与校验结果。对外使用本站 HTTPS 443，保留完整路径并关闭代理缓存。只在登录后的管理页提供以下三个 POST 按钮，每次提交均带网站原有的 CSRF 令牌。

| 管理页按钮 | 接口 | 预期结果 |
| --- | --- | --- |
| 连接 NotchShare | `/admin/notchshare/connect` | 浏览器直接下载 `approval.notchshare`，10 分钟内仅可兑换一次，禁止上传给 AI。 |
| 发起测试申请 | `/admin/notchshare/request` | 返回 `task_id`、`revision` 和 `pending`。本次申请有效 5 分钟。 |
| 查看测试结果 | `/admin/notchshare/results` | 只返回当前管理员有效设备的最近 64 条有效回执。 |

请管理员打开文件，核对域名，选择 **允许互动**，确认预览中确实获准互动，再保存并删除文件。只读设备无法审批。取消、超时或只读配对后要重新申请时，先核实旧设备并按需撤销授权，重新签发文件。不要自动替用户同意、导入或删除已有连接。

## 3. 分别验证同意和拒绝

1. 管理员发起测试申请，在灵动岛核对站点、申请人和申请内容，点同意并二次确认。再单独发起一份，点拒绝并二次确认。取消确认时不应发出操作请求。
2. 网站 `POST /notchshare/v2/action` 返回 `202` 和 `{"accepted":true}` 只表示已接收。桌面端须在后续 `GET /notchshare/v2/snapshot` 中匹配同一 `task_id`、`revision`、`request_id`。管理页应能查到相应回执。本示例同意对应 `accepted`，拒绝对应 `rejected`。两者都能证明选择已送回网站。
3. 回执缺失时报告「审批结果未确认」。同一设备重试应复用请求 ID 和原内容。401/403 检查设备与权限，409 核对冲突或其他设备处理记录，410 检查任务期限与版本。切勿把任务消失、通知成功或 202 当成已获批准。

从仓库根目录运行离线测试，需要 Python 3.11+ 和 Node.js。通知使用模拟 HTTPS，桌面客户端只连本机临时服务器。

```sh
python3 -B -m unittest discover -s examples/website -p 'test_*.py'
```

向用户报告目标站点、通知是否送达和 HTTP 依据、管理员操作入口、实际授予的权限、同意和拒绝各自的回执结果。未完成时标明卡在哪一步及下一步由谁操作。不要返回链接、邀请码、设备令牌、Cookie 或完整请求日志。真实审批必须另行明确业务范围，按当前权限、申请对象和版本逐项复核，确保业务变更与最终回执一致。
