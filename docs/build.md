# 从源码构建 NotchShare Desktop

请从最新、干净且已合并的同一份源码构建三个目标。构建前审查第三方许可并保留原作者署名。官方签名私钥不在仓库内，也不需要向维护者索取。

## 版本号与自动更新

V1.4.2 的软件版本为 `1.4.2`，升级序号为 `116`。发布时同步更新根目录 `package.json` 和 `ui/app/product-version.cjs`。签名清单中的 `product_version` 供界面与系统安装器使用，正整数 `version` 继续用于旧客户端的防降级检查、升级路径和回滚。UOS 的 DEB 版本用 `1:1.4.2` 避免被旧的整数版本判为降级。

GitHub Release 标题使用 **NotchShare V1.4.2**。兼容迁移期间，最新正式发行的机器标签保留 `notchshare-v116`，并在同一提交创建产品标签 `v1.4.2`。只有前者用于旧版的 `releases/latest` 检查。不要把前者重命名或另发一份内容相同的 Latest。新客户端还支持与已验签清单严格匹配的 `v主.次.补丁` 标签。保留旧通道，直至老客户端不再依赖它。

保留 V1.4.1（序号 `115`）、V1.4（序号 `114`）、V1.3.1（序号 `113`）、V1.3（序号 `112`）、V1.2（序号 `111`）、V1.1（序号 `110`）以及更早的发行记录。不要替换已经发布的归档、复用升级序号或改变旧版验签公钥。升级测试覆盖旧版的通道迁移和当前签名清单。

## 依赖与目录

- 目标平台为 x64 Windows、Intel macOS 或 amd64 Linux。使用 Git、Python 3.12+、Node.js（见 `.nvmrc`）、npm、pnpm（见 `package.json`）、Rust（见 `rust-toolchain.toml`）和对应平台的本地编译器。
- Windows 使用 Visual Studio C++ 生成工具、Windows SDK、.NET Framework x64 的 C# 编译器和 NSIS 3。Mac 使用 Xcode 命令行工具、CMake 3.31、Ninja 和 codesign。Linux 使用系统开发工具链及所需桌面开发库。
- `crates/` 是原生核心和传输。`ui/app/` 是主进程与灵动岛。`ui/eisland/` 是桌面界面。`ui/updater/` 处理更新。`examples/` 包含网站接入示例。`tools/public/` 负责公开发行的签名清单、安装器和验证。
- 在仓库根目录执行。Windows 将 `python3` 换成 `python`。使用默认的 `target/release` 输出路径。将临时文件保存在 `.local/` 或仓库以外。

发布构建前在当前终端设置路径映射，并保持到主机服务编译结束。使用外置的 Cargo 目录时，也应为它追加相应映射。升级归档会去除本机用户名，校验工具会拒绝含用户主目录的原生核心。

```powershell
$env:CARGO_ENCODED_RUSTFLAGS = @("--remap-path-prefix=$env:USERPROFILE=/build", "--remap-path-prefix=$((Get-Location).Path)=/build/notchshare") -join [char]31
```

```sh
export CARGO_ENCODED_RUSTFLAGS="$(printf '%s\037%s' "--remap-path-prefix=$HOME=/build" "--remap-path-prefix=$PWD=/build/notchshare")"
```

```sh
pnpm install --frozen-lockfile --ignore-scripts
npm ci --prefix ui/eisland --ignore-scripts
node tools/build-ui.mjs
cargo build --release --locked --bin notchd
node tools/candidate/local-checks.cjs --quick
npm test
python3 -B -m unittest discover -s examples/website -p 'test_*.py'
python3 -B -m unittest discover -s examples/site-connector-python -p 'test_*.py'
```

忽略依赖安装脚本时，桌面运行时不会自动下载。可将 `NOTCH_TEST_ELECTRON` 设为本机受信的 Electron 45.2.1 可执行文件，将 `NOTCH_TEST_CORE` 设为刚构建的 `notchd` 绝对路径。执行 `node tools/candidate/test-workspace.cjs` 和 `node tools/candidate/test-island-studio.cjs` 进行桌面回归。部分用例依赖图形桌面、Unix 信号或特定平台。请先查看跳过项。不要拿正在传输数据的个人资料目录测试。

## 独立服务与本地测试

构建桌面应用无需 Cloudflare 账号。以下测试使用本地模拟的存储、网络和上游回复，可以在没有生产凭据的环境运行。

```sh
node --test tests/ai-trial.test.cjs tests/ai-trial-worker.test.cjs tests/website-hooks.test.cjs
```

- 免费 AI 网关使用独立 Worker、Workers AI 与 D1。D1 仅用于匿名计数，模型通过 SSE 流式返回内容。部署参数、数据库结构与限额见 [AI 网关说明](../server/ai-trial/README.md)。
- 网页互动的通知链接使用独立 [Worker 与 Durable Objects](../server/hook/worker.mjs)，通过 WebSocket 接收在线回执，需配置限流绑定。中转站不保存消息历史。网址监控与 v2 互动网站由桌面端直接访问，不依赖这个中转站。
- 邮箱通过系统凭据服务保存账号。通用 IMAP / SMTP 在本机直连，Google 和 Microsoft 网页授权需要独立注册桌面应用。详见[邮箱登录与发行配置](mail-oauth.md)。
- 自行部署时请使用各自的 HTTPS 子域名。同步核对 `ui/app/ai-trial.cjs`、`ui/app/website-hooks.cjs` 中的服务地址，以及 `ui/app/clipboard-sync.cjs` 对专属链接的过滤。网关密钥、个人链接和本地凭据不得打入安装包。

## 维护自己的发行渠道

若只做界面或协议开发，可以停在上一步。若自行发布，请使用独立的仓库、应用标识、资料路径和密钥。修改 `ui/app/github-updates.cjs` 的公开发行源并同步修改帮助链接和更新测试。`tools/public/release-public.pem` 是本项目的公钥。以下命令生成**新发行者**的密钥，请在隔离的构建环境执行并妥善保存私钥。

```sh
openssl genpkey -algorithm Ed25519 -out /secure/desktop-private.pem
openssl pkey -in /secure/desktop-private.pem -pubout -out tools/public/release-public.pem
```

只提交自己的公钥、源码和相应说明，再从同一个干净的提交构建三个目标。私钥应只存在于授权的签名环境。每一个目标都需要上述公共构建步骤，接着运行相应的本机步骤。

**Windows PowerShell**　如需可选的 Windows 主机服务，在受控签名环境执行 `build_host.py`，其输出位于 `artifacts/hostd/`。没有服务组件时不要承诺无人值守的 Windows 主机功能。

```powershell
.\tools\candidate\build-primary-frame.ps1
python tools/candidate/build_host.py --version 116 --private-key X:\secure\desktop-private.pem --public-key tools/public/release-public.pem
python tools/candidate/pack.py --version 116 --output .local/app-win32 --application-only --public-key tools/public/release-public.pem
```

**Intel Mac**

```sh
python3 tools/candidate/build-mac-rdp.py .local/mac-rdp
python3 tools/candidate/pack.py --version 116 --output .local/app-darwin --application-only --public-key tools/public/release-public.pem --new-intel-runtime
```

**UOS / Debian amd64**

```sh
python3 tools/candidate/pack.py --version 116 --output .local/app-linux --application-only --public-key tools/public/release-public.pem
```

各端得到 `.local/application-平台-x64-v116.tar.gz`。应用归档最多 64 MiB，展开后最多 128 MiB。重新构建请使用新的空输出目录。不能将其他架构或平台的原生程序直接混入归档。

## 生成签名清单和离线安装包

将同一个提交的三份归档送到签名环境的 `.local/dist/`，依次命名为 `win32-x64.tar.gz`、`darwin-x64.tar.gz`、`linux-x64.tar.gz`。签名前逐项检查来源、版本、文件清单和许可证。以下示例使用 POSIX shell。

```sh
node tools/public/sign.cjs packages .local/dist 116 /secure/desktop-private.pem "$(git rev-parse HEAD)"
```

签名工具会保留输入，并生成 `manifest.json` 和按 SHA-256 命名的三个归档。把后四项和公开密钥带回安装器构建环境，无需带回私钥。从 [Electron 45.2.1 官方发行页](https://github.com/electron/electron/releases/tag/v45.2.1) 下载原始 `electron-v45.2.1-平台-x64.zip`，按原名放入 `.local/runtime/`。安装器工具会对照内置摘要验证。

```sh
python3 tools/public/desktop.py linux --release .local/dist --runtime .local/runtime --work .local/installer
python3 tools/public/desktop.py darwin --release .local/dist --runtime .local/runtime --work .local/installer
python3 tools/public/desktop.py win32 --release .local/dist --runtime .local/runtime --work .local/installer --nsis makensis
```

分别在满足依赖的系统上执行。Mac 默认使用系统 codesign，也支持 `--signer` 指定 rcodesign。临时签名不能替代开发者证书或 Apple 公证。Windows 企业分发可在生成校验和之前用自有证书完成平台签名。

汇总三个安装包、更新清单、三个按摘要命名的归档和 `release-public.pem`。运行 `python3 tools/public/verify.py .local/dist --source "$(git rev-parse HEAD)"`。Windows 在独立空目录以 `/S /VERIFY /D=绝对路径` 测试安装器，`/D=` 放在最后。再用 `--windows-root 绝对路径` 检查安装后的内容。校验和与签名见 [安全说明](../SECURITY.md)。

实际发布前请在三台测试机上分别验证首启、重启、更新、权限、断线恢复和卸载。替换原生依赖时需再次验证平台权限和签名。不要上传调试资料、命名未处理的输入归档、设备配置、网站邀请、签名私钥或本地日志。发布完成后核对下载、签名与旧版升级路径。
