# Pi Agent

[English](./README.md) | **简体中文**

`pi-agent-desktop` 是一个面向 macOS、Windows 和 Linux 的本地 AI Agent 桌面应用。它将 [pi](https://github.com/earendil-works/pi) 的 Agent 能力封装成一个可独立安装的 App。

## 产品定位

Pi Agent 是一个类似 Cowork 的产品：装好就能用，把任务交给 Agent，然后看结果。不熟悉终端也应该能直接上手。

- **开箱即用**：默认设置就够好，界面保持简单，少一些需要学习和配置的东西。
- **与 pi CLI 兼容**：客户端和终端共用 `~/.pi/agent` 下的会话、模型和登录信息，可以在一边开始、到另一边继续。

它不是 IDE 或专业写代码的工具，也不是 personal agent。完整的范围见[贡献指南](./docs/CONTRIBUTING.zh-CN.md)。

## 主要功能

- 按项目浏览和继续历史 Pi 会话，无需查找终端历史或 `.jsonl` 文件。
- 在桌面窗口中与 Agent 实时对话，查看思考、工具调用、上下文用量、成本和压缩状态。
- 从历史消息继续分支，或将会话 Fork 为独立会话。
- 管理模型、OAuth/API Key、自定义模型配置、Skills 和 Plugins。
- 在侧边栏切换 Git worktree，并浏览项目文件。
- 定时任务：按计划（每小时、每天、每周、自定义 cron 或仅一次）在新会话里运行保存好的提示词。App 运行期间（窗口收起到托盘也算）就会执行，默认只读工具，睡眠错过的运行会补跑一次，成功或失败都会通知你。
- 预览源码、Diff、Markdown、图片、音频、PDF 和 DOCX 等文件。
- 支持深色模式、会话自动命名、完成提示音和运行状态恢复。
- 每周检查三个组成项目的稳定 GitHub Release，并在发现更新时提醒用户。
- 通过一个升级按钮安装完整、签名的 Pi Agent 新版本并自动重启。

![Pi Agent 浅色模式界面](./docs/screenshots/pi-agent-light.webp)

![Pi Agent 深色模式界面](./docs/screenshots/pi-agent-dark.webp)

**[⬇️ 下载 Pi Agent（macOS / Windows / Linux）](https://github.com/abcwyc/pi-agent-desktop/releases)**

项目仓库：[abcwyc/pi-agent-desktop](https://github.com/abcwyc/pi-agent-desktop)

## 安装与使用

### 安装桌面 App

发布版本可从 [GitHub Releases](https://github.com/abcwyc/pi-agent-desktop/releases) 下载：

- Mac：Apple Silicon 下载 `aarch64.dmg`，Intel 芯片下载 `x64.dmg`，打开后将 App 拖入 `Applications`。Intel 版从 0.8.5 开始提供，更早的版本只有 Apple Silicon 版。
- 使用 [Homebrew](https://brew.sh) 的 Mac：从本仓库的 tap 安装。tap 通过仓库地址添加，第一条命令只需执行一次：

  ```bash
  brew tap abcwyc/pi-agent-desktop https://github.com/abcwyc/pi-agent-desktop
  brew install --cask pi-agent
  ```

  App 会在设置中自行升级，所以 `brew upgrade` 默认不会处理它，除非加上 `--greedy`。`brew uninstall --cask --zap pi-agent` 会删除 App 及其窗口状态，但不会删除与 pi CLI 共用的 `~/.pi`。
- Linux x64：下载 `.deb` 包，用发行版自带的包管理器安装。社区还维护了一个 [flatpark.org](https://flatpark.org/apps/io.github.abcwyc.pi-agent-desktop/) 上的 Flatpak 版本——不是官方发布，但 Flatpak 兼容大多数发行版，也会帮你处理更新。
- Windows x64：下载名称以 `x64-setup.exe` 结尾的安装程序并运行。安装器会在需要时安装 Microsoft WebView2。

正式 Release 支持运行 macOS 11 或更高版本的 Mac（Apple Silicon 或 Intel）、Windows 10/11 x64，以及使用 WebKitGTK 4.1 和 GTK 3 的 Linux x64 发行版。桌面包内包含运行 Pi Agent 所需的 Next.js 服务、Node.js runtime 和当前版本的 Pi SDK，打开 App 时会自动启动本地服务，不需要用户另开终端、安装 Node.js 或单独启动 Web Server。

> 安装 Pi Agent 后，可以直接使用 App 中的 Pi Agent 功能；但它不会在系统全局安装 `pi` 命令。如果还需要在终端中使用 Pi CLI，请按照 [pi 项目](https://github.com/earendil-works/pi) 的说明单独安装。

> **macOS 首次打开被拦截**：macOS 版本目前没有 Apple Developer ID 签名和公证，首次打开时 Gatekeeper 可能提示“无法验证开发者”或“已损坏，无法打开”（通过 Homebrew 安装也一样）。可以在「系统设置 › 隐私与安全性」中点「仍要打开」，或在终端执行：
>
> ```bash
> xattr -dr com.apple.quarantine "/Applications/Pi Agent.app"
> ```

首次启用签名自动升级前，旧的无 updater 版本需要手动安装一次新的签名 App。此后即可在设置中完成升级。

### 使用现有 Pi 数据

Pi Agent 默认读取 Pi 的本地数据目录：

```text
~/.pi/agent/
```

其中会话通常保存在：

```text
~/.pi/agent/sessions/<encoded-cwd>/<timestamp>_<uuid>.jsonl
```

如果电脑上已经使用过 Pi，安装 App 后可以继续浏览原有会话、模型和认证配置。可以通过 `PI_CODING_AGENT_DIR` 指向其他 Pi Agent 数据目录。

模型密钥和会话数据保留在用户电脑上；文件浏览 API 仅允许访问当前会话、所选项目和显式授权的工作目录。

## 版本检查与升级

Pi Agent 最多每天检查一次以下仓库的最新稳定 Release（关掉的提醒随后七天内不再出现）：

- `abcwyc/pi-agent-desktop`
- `earendil-works/pi`
- `agegr/pi-web`

版本与升级规则如下：

1. `pi-agent-desktop` 一旦存在 Release，就以最新稳定 Release 作为可升级版本来源。
2. 三个组件中任意一个版本落后，设置中的统一升级按钮都会启用。
3. 如果多个组件需要更新，发布自动化按 `pi → pi-web → pi-agent-desktop` 的顺序同步和验证。
4. 用户侧不会修改已安装 App 内的单个 JavaScript 包，而是下载一个同时包含三个最新版组件的完整签名 App。
5. 安装完成后 App 自动重启，使三个组件一次性进入同一个经过验证的发布状态。

这种方式可以保持桌面安装包的组件一致性，也能避免独立替换 `pi` 或 `pi-web` 导致运行时不兼容。

如果上游新版已经被检测到，但包含该版本的签名 `pi-agent-desktop` Release 尚未发布，设置页会提示暂时没有可安装的签名整包；App 不会退回到下载未签名文件或局部覆盖依赖。

更完整的同步、签名和 Release 配置见 [桌面升级与发布说明](./docs/desktop-updates.md)。

## HTTP 代理

在 **设置 › 常规 › 网络代理** 中打开开关，填入 `http://127.0.0.1:7890` 这样的地址，本应用的出站请求就会经由 HTTP(S) 代理发出：模型 API、模型列表、登录鉴权、更新检查，以及之后由 Agent 或终端启动的命令。其他软件保持直连，不需要开启 TUN 模式。修改立即生效；`localhost` 和 `127.0.0.1` 始终不走代理；**测试连接** 会直接告诉你代理是否可用。设置保存在 `~/.pi/agent/pi-web/settings.json` 的 `networkProxy` 中。

开关关闭时，仍然使用标准的 `HTTP_PROXY`、`HTTPS_PROXY` 和 `NO_PROXY` 环境变量，其次是 pi `settings.json` 里的 `httpProxy`。例如从终端启动开发服务时：

```bash
HTTP_PROXY=http://127.0.0.1:7890 \
HTTPS_PROXY=http://127.0.0.1:7890 \
NO_PROXY=localhost,127.0.0.1 \
npm run dev
```

## 错误报告与使用情况

为了在后续版本中修复问题，应用会发送脱敏后的错误报告，并附带匿名的功能使用次数。默认开启，可以在 **设置 › 常规 › 隐私 › 发送错误报告与使用情况** 中关闭。

发送的内容（每个已结束的自然日最多一次，发往 `https://pi-telemetry.348580.xyz`）：

- **错误**：服务端和页面中未被捕获的错误，包括错误类型、错误信息的第一行、调用栈、发生位置（路由模式或页面名），以及当天的次数和首次、末次发生时间。路径只保留应用自身的文件（`node_modules/…`、`.next/…`、`<app>/…`）；其余路径、家目录、URL 查询参数、邮箱地址以及任何像密钥或令牌的内容，在保存前都会被替换掉。
- **功能使用次数**：按天统计，例如 `cmd.prompt: 12`、`session.new.project: 2`、`page.tasks: 1`、`settings.mcp: 1`。
- 一个随机安装 ID（在本机生成，不关联任何账号或设备序列号）、应用版本、操作系统与 CPU 架构，以及是桌面版还是 Web 服务。

绝不发送：对话、提示词、回复、文件名或文件内容、项目名、模型名、API 密钥，以及你的 IP 地址（接收端不保存）。

待发送的报告保存在 `~/.pi/agent/pi-web/telemetry.json`（最多 14 天），关闭开关会立即删除。在环境变量中设置 `DO_NOT_TRACK=1` 或 `PI_WEB_TELEMETRY=0` 可在该机器上关闭；`CI` 环境下也会自动关闭。

## 本地开发

### 环境要求

- macOS 11+（Apple Silicon 或 Intel）、Windows 10/11 x64，或使用 WebKitGTK 4.1 和 GTK 3 的 Linux x64
- Node.js 22（推荐）
- npm
- Rust 1.85+
- macOS：Xcode Command Line Tools
- Windows：Microsoft C++ Build Tools 与 WebView2

### 启动 Web 开发服务器

```bash
npm install
npm run dev
```

开发服务器运行在 [http://localhost:30141](http://localhost:30141)，不会自动打开浏览器。`npm run web` 启动同一个 loopback 服务器，并在就绪后用桌面浏览器打开 `http://127.0.0.1:30141`。在 WSL 中打开的是 Windows 浏览器。见 [Web profile](./docs/web-profile.md)。

日常开发期间不要运行 `next build` 或 `npm run build`。这些命令会写入 `.next/`，可能干扰正在运行的开发服务器；正式构建由桌面准备脚本或 CI 完成。

### 网络暴露（局域网）

`npm run dev` 和 `npm start` 只监听 `127.0.0.1`。`npm run dev:lan`、`npm run start:lan` 与 `pi-web -H 0.0.0.0` 会监听所有网卡。Pi Agent 能以你的身份执行 shell 命令（终端标签和 agent 自身工具）并读取文件，因此**任何能访问该端口的人都拥有同样的权限**。使用局域网模式前请先设置密码：

```bash
PI_WEB_PASSWORD='换成足够长的口令' npm run dev:lan
```

设置 `PI_WEB_PASSWORD` 后，浏览器首次访问需要输入密码，连续失败会被限流。连接仍是明文 HTTP，请放在 HTTPS 或可信 VPN 之后；如需用 IP 以外的域名访问，用 `PI_WEB_ALLOWED_HOSTS`（逗号分隔）放行。未设密码时，启动器拒绝监听非回环地址；在可信网络上可以设 `PI_WEB_ALLOW_UNAUTHENTICATED=1` 强制启动，启动时会打印警告。桌面 App 不受影响：它只绑定回环地址，并用每进程 token 认证 WebView。

### 启动桌面开发模式

```bash
npm run desktop:dev
```

该命令会启动现有 Next.js 开发服务器，并使用 Tauri 原生窗口打开页面，不生成安装包。

### 常用检查

```bash
# Node 测试（与 CI 同步门禁完全一致，含 components/ 测试）
npm test

# TypeScript
node_modules/.bin/tsc --noEmit

# ESLint 与品牌保护测试
npm run lint

# 与 pi-web 上游的偏离度：区分「样式类」与「结构类」改动
npm run drift

# Rust/Tauri
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings

# 检查打包组件是否与最新稳定 Release 一致
npm run release:verify
```

`release:verify` 会访问 GitHub，并要求内置的 `pi`、`pi-web` 精确匹配各自最新稳定 Release，同时检查组件清单是否与实际依赖一致。

## 桌面打包

```bash
npm run desktop:build
```

桌面构建流程会：

1. 在隔离目录中生成 Next.js standalone 服务。
2. 打包当前架构的 Node.js runtime。
3. 将服务和运行时作为 Tauri Resources 放入 App。
4. 为 Apple Silicon 和 Intel Mac 生成 `.app`、`.dmg` 和 updater 产物；在 Windows x64 上生成 NSIS `-setup.exe` 和 updater 产物。

本地构建默认不注册生产 updater，不能接受正式更新。正式 Release 必须通过 GitHub Actions 注入 updater 公钥，并使用对应私钥签名。

## 上游同步与 Release

仓库包含两条串联的自动化工作流：

- [`component-updates.yml`](./.github/workflows/component-updates.yml)：运行时检查 `pi` 和 `pi-web` 的稳定 Release（手动触发，没有定时计划）。发现新版后，**先**把上游改动集与 [`scripts/fork-ownership.json`](./scripts/fork-ownership.json) 记录的「本仓库改过的上游文件」求交集，上游改动如果碰到本仓库改过、但清单里没登记的文件，也算有交集，清单过时时会要求审核而不是直接放行。然后合并 Tag、更新依赖和组件清单，并运行完整门禁（`npm test`、`tsc`、`lint`、真实 standalone 构建）。
  - 交集为空 → 直接推送到 `main`；发版仍需手动运行 `release.yml`；
  - 命中高/中风险文件 → 推送 `sync/pi-web-<tag>` 分支并开 PR，附上边界报告，**不**触发发布。合并该 PR 才会发版。
- [`release.yml`](./.github/workflows/release.yml)：手动触发后，串行构建 Apple Silicon (`aarch64`) DMG、Intel Mac (`x64`) DMG（在 Apple Silicon runner 上用 x64 Node 交叉编译）、Linux x64 `.deb` 和 Windows x64 NSIS `-setup.exe`。Release 在所有平台的 updater 签名文件、`latest.json` 和组件清单全部上传完成前保持草稿状态 —— `manifest` job 依赖**整个**构建矩阵，任一平台失败就不会转正。构建失败会创建/更新 `release-failure` Issue。

上游同步使用 Git 合并，因此本仓库维护的 Pi Agent 品牌、设置入口和升级逻辑会作为本地修改保留。合并冲突会让工作流停止——这是安全的失败方式。真正危险的是**无冲突但语义错误**的合并：上游改了本仓库也改过的区域，Git 干净地合上了，测试也全绿。上面的边界求交就是为此设置的，规则见 [维护边界说明](./docs/ownership-boundaries.md)。

同步失败会自动创建/更新 `component-sync-failure` Issue，不会静默积压。

正式发布前需要配置：

- Tauri updater 公私钥；
- 面向外部用户分发时所需的 Apple Developer ID 签名和公证；
- 面向 Windows 外部用户分发时建议配置 Authenticode 代码签名证书；未签名的 `.exe` 可能触发 SmartScreen 提示。

## 项目结构

```text
app/
  api/                  Next.js API：Agent、会话、模型、文件和更新检查
components/             页面、聊天、侧边栏、设置和版本提醒
hooks/                  会话流、音频、拖放、主题等客户端状态
lib/                    AgentSession、HTTP 代理、会话读取、文件安全和升级逻辑
scripts/                桌面打包、组件版本同步和 Release 校验脚本
src-tauri/
  capabilities/         Tauri 权限配置
  resources/            桌面资源与组件版本清单
  src/                   桌面窗口、本地服务和 updater 注册
.github/workflows/      组件同步与桌面 Release 自动化
instrumentation.ts     Next.js 服务端 HTTP 代理初始化
```

## 相关文档

- [维护边界说明](./docs/ownership-boundaries.md) — 与 `pi-web` 上游的分工、改共享文件的规则、自动同步的判定逻辑
- [桌面升级与发布说明](./docs/desktop-updates.md)
- [Git Worktree 使用说明](./docs/worktrees.zh-CN.md)
- [Pi Session 与项目架构说明](./AGENTS.md)

## 署名与许可证

Pi Agent 的桌面集成由 `pi-agent-desktop` 提供，核心能力和 Web 界面分别来自 [earendil-works/pi](https://github.com/earendil-works/pi) 与 [agegr/pi-web](https://github.com/agegr/pi-web)。感谢这些项目及其贡献者。

本仓库根目录代码遵循 [`LICENSE`](./LICENSE) 中的 MIT License。三个组成项目的代码和依赖同时受各自仓库许可证约束；复制、修改或重新分发时请保留相应版权与许可声明。
