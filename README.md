# Pi Agent

**English** | [简体中文](./README.zh-CN.md)

`pi-agent-desktop` is a local AI agent desktop app for macOS, Windows and Linux. It packages the agent capabilities of [pi](https://github.com/earendil-works/pi) into a standalone, installable application.

## What It Is For

Pi Agent is a Cowork-style app: install it, hand a task to the agent, and look at the result. You should not need to know the terminal to get started.

- **Ready to use**: good defaults and a simple interface, with little to learn or configure.
- **Compatible with the pi CLI**: the app and the terminal share the sessions, models, and sign-ins under `~/.pi/agent`, so you can start in one and continue in the other.

It is not an IDE or a professional coding tool, and it is not a personal agent. See [Contributing](./CONTRIBUTING.md) for the full scope.

## Features

- Browse and resume past Pi sessions by project, without digging through terminal history or `.jsonl` files.
- Talk to the agent in real time inside a desktop window, with thinking, tool calls, context usage, cost, and compaction state all visible.
- Continue from any earlier message as a branch, or fork the conversation into an independent session.
- Manage models, OAuth/API keys, custom model configuration, skills, and plugins.
- Switch Git worktrees from the sidebar and browse project files.
- Scheduled tasks: run a saved prompt in a new session on a schedule (hourly, daily, weekly, a custom cron expression, or once). They run while the app is open, even with its window hidden, default to read-only tools, catch up once after a sleep, and notify you when a run succeeds or fails.
- Preview source code, diffs, Markdown, images, audio, PDF, and DOCX files.
- Dark mode, automatic session naming, a completion sound, and restored run state.
- A weekly check of the latest stable `pi-agent-desktop` GitHub Release, with an in-app notice only when the installed app is older.
- One upgrade button installs a complete, signed new build of Pi Agent and restarts automatically.

![Pi Agent light mode](./docs/screenshots/pi-agent-light.webp)

![Pi Agent dark mode](./docs/screenshots/pi-agent-dark.webp)

**[⬇️ Download Pi Agent (macOS / Windows / Linux)](https://github.com/abcwyc/pi-agent-desktop/releases)**

Repository: [abcwyc/pi-agent-desktop](https://github.com/abcwyc/pi-agent-desktop)

## Installation And Usage

### Install The Desktop App

Builds are available from [GitHub Releases](https://github.com/abcwyc/pi-agent-desktop/releases):

- Mac: download the `aarch64.dmg` on Apple Silicon or the `x64.dmg` on an Intel Mac, open it, and drag the app into `Applications`. Intel builds start with 0.8.5; earlier releases are Apple Silicon only.
- Mac with [Homebrew](https://brew.sh): install from this repository's tap. The tap is added from the repo URL, so the first command is needed once:

  ```bash
  brew tap abcwyc/pi-agent-desktop https://github.com/abcwyc/pi-agent-desktop
  brew install --cask pi-agent
  ```

  The app upgrades itself from Settings, so `brew upgrade` leaves it alone unless you pass `--greedy`. `brew uninstall --cask --zap pi-agent` removes the app and its window state but never `~/.pi`, which the pi CLI shares.
- Linux x64: download the `.deb` package and install it with your distribution's package manager. A community-maintained Flatpak is also available at [flatpark.org](https://flatpark.org/apps/io.github.abcwyc.pi-agent-desktop/) — not an official release, but Flatpak works across most distributions and handles updates for you.

- Windows x64: download the installer whose name ends in `x64-setup.exe` and run it. The installer pulls in Microsoft WebView2 when it is missing.

Official releases support Macs (Apple Silicon or Intel) running macOS 11 or later, Windows 10/11 x64, and Linux x64 distributions with WebKitGTK 4.1 and GTK 3. The desktop package bundles the Next.js server, the Node.js runtime, and the current Pi SDK, so the local server starts with the app — no separate terminal, Node.js installation, or manually started web server is required.

> Installing Pi Agent gives you the agent inside the app, but it does not install a global `pi` command. If you also want the Pi CLI in your terminal, install it separately by following the [pi project](https://github.com/earendil-works/pi) instructions.

> **macOS blocks the first launch**: the macOS build is not yet signed with an Apple Developer ID or notarized, so Gatekeeper may say the developer cannot be verified or that the app "is damaged and can't be opened" (Homebrew installs included). Click "Open Anyway" in System Settings › Privacy & Security, or run:
>
> ```bash
> xattr -dr com.apple.quarantine "/Applications/Pi Agent.app"
> ```

Before signed auto-updates can be used for the first time, an older build without the updater has to be replaced by manually installing a signed one. Upgrades then happen from Settings.

### Use Existing Pi Data

Pi Agent reads Pi's local data directory by default:

```text
~/.pi/agent/
```

Sessions normally live under:

```text
~/.pi/agent/sessions/<encoded-cwd>/<timestamp>_<uuid>.jsonl
```

If you have used Pi on this machine before, the app picks up your existing sessions, models, and authentication after installation. Set `PI_CODING_AGENT_DIR` to point at a different Pi agent data directory.

Model keys and session data stay on your machine. The file-browsing API only allows access to the current session, the selected project, and explicitly authorized working directories.

## Update Checks And Upgrades

Pi Agent checks the latest stable release of `abcwyc/pi-agent-desktop` at most once a day (a dismissed reminder then stays quiet for seven days):

- `abcwyc/pi-agent-desktop`
- `earendil-works/pi`
- `agegr/pi-web`

The versioning and upgrade rules are:

1. The latest stable `pi-agent-desktop` release is the only source used for update reminders.
2. The upgrade button in Settings becomes enabled only when the installed desktop app version is older.
3. When several components need updating, the release automation syncs and verifies them in the order `pi → pi-web → pi-agent-desktop`.
4. Nothing patches an individual JavaScript package inside an installed app. The app downloads one complete signed build containing all three components at their latest versions.
5. The app restarts after installation, so all three components land in the same verified release state at once.

This keeps the components in a desktop install consistent, and avoids the runtime incompatibilities that come from swapping `pi` or `pi-web` on their own.

If a new upstream version has been detected but the signed `pi-agent-desktop` release containing it is not published yet, Settings says that no signed complete build is installable for now. The app never falls back to downloading unsigned files or partially overwriting dependencies.

The full sync, signing, and release configuration is described in [Desktop updates and releases](./docs/desktop-updates.md).

## HTTP Proxy

Turn on **Settings › General › Network proxy** and enter an address such as `http://127.0.0.1:7890` to send this app's outbound requests through an HTTP(S) proxy: model APIs, model lists, sign-in, update checks, and commands the agent or a terminal starts afterwards. Other apps keep their direct connection, so no TUN mode is needed. The change applies immediately; `localhost` and `127.0.0.1` always bypass the proxy, and **Test connection** reports whether the proxy works. The setting is stored in `~/.pi/agent/pi-web/settings.json` (`networkProxy`).

When the switch is off, the standard `HTTP_PROXY`, `HTTPS_PROXY`, and `NO_PROXY` environment variables still apply, then `httpProxy` from pi's `settings.json`. For example, when starting the dev server from a terminal:

```bash
HTTP_PROXY=http://127.0.0.1:7890 \
HTTPS_PROXY=http://127.0.0.1:7890 \
NO_PROXY=localhost,127.0.0.1 \
npm run dev
```

## Error Reports And Usage Data

To fix problems in upcoming releases, the app sends sanitized error reports, together with anonymous counts of which features were used. It is on by default and can be turned off in **Settings › General › Privacy › Send error reports and usage data**.

What is sent, at most once per day per finished day, to `https://pi-telemetry.348580.xyz`:

- **Errors** the app did not catch, on the server and in the page: error type, the first line of the message, stack frames, where it happened (a route pattern or page name), and how often and when (first and last time) it occurred that day. Paths are cut to the app's own files (`node_modules/…`, `.next/…`, `<app>/…`); every other path, the home directory, URL queries, email addresses and anything that looks like a key or token is replaced before the report is stored.
- **Feature counts** per day, such as `cmd.prompt: 12`, `session.new.project: 2`, `page.tasks: 1` or `settings.mcp: 1`.
- A random install ID (generated on this computer, not tied to any account or device serial), the app version, the OS and CPU architecture, and whether it is the desktop app or a web server.

Never sent: conversations, prompts, replies, file names or contents, project names, model names, API keys, or your IP address (the receiver does not store it).

Waiting reports are kept in `~/.pi/agent/pi-web/telemetry.json` (14 days at most). Turning the switch off deletes them. Setting `DO_NOT_TRACK=1` or `PI_WEB_TELEMETRY=0` in the environment turns it off for that machine; it is also off under `CI`.

## Local Development

### Requirements

- macOS 11+ (Apple Silicon or Intel), Windows 10/11 x64, or Linux x64 with WebKitGTK 4.1 and GTK 3
- Node.js 22 (recommended)
- npm
- Rust 1.85+
- macOS: Xcode Command Line Tools
- Windows: Microsoft C++ Build Tools and WebView2
- Linux: GTK/WebKitGTK development packages

### Start The Web Dev Server

```bash
npm install
npm run dev
```

The dev server runs at [http://localhost:30141](http://localhost:30141) and does not open a browser. `npm run web` starts the same loopback server and opens `http://127.0.0.1:30141` in the desktop browser after it is ready. From WSL that is the Windows browser. See [Web profile](./docs/web-profile.md).

Do not run `next build` or `npm run build` during normal development. They write into `.next/` and can disrupt a running dev server; production builds are done by the desktop preparation script or by CI.

### Network Exposure (LAN)

`npm run dev` and `npm start` listen on `127.0.0.1` only. `npm run dev:lan`, `npm run start:lan` and `pi-web -H 0.0.0.0` listen on every interface. Pi Agent can run shell commands (the terminal tab and the agent's own tools) and read files as you, so **anyone who can reach the port gets the same access**. Before using a LAN mode, set a password:

```bash
PI_WEB_PASSWORD='choose-a-long-passphrase' npm run dev:lan
```

With `PI_WEB_PASSWORD` set, the browser asks for it on first visit and failed attempts are throttled. The connection is still plain HTTP, so put it behind HTTPS or a trusted VPN, and use `PI_WEB_ALLOWED_HOSTS` (comma-separated) to allow a DNS name other than an IP address. Without a password the launcher refuses to listen beyond loopback; on a network you trust, `PI_WEB_ALLOW_UNAUTHENTICATED=1` starts it anyway with a warning. The packaged desktop app is unaffected: it binds to loopback and authenticates the WebView with a per-process token.

### Start Desktop Dev Mode

```bash
npm run desktop:dev
```

This starts the existing Next.js dev server and opens it in a native Tauri window, without producing an installer.

### Common Checks

```bash
# Node tests (identical to the CI sync gate, including components/ tests)
npm test

# TypeScript
node_modules/.bin/tsc --noEmit

# ESLint and the branding protection test
npm run lint

# Divergence from pi-web upstream, split into "styling" and "structural" changes
npm run drift

# Rust/Tauri
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings

# Verify the bundled components match the latest stable releases
npm run release:verify
```

`release:verify` reaches GitHub and requires the bundled `pi` and `pi-web` to match their latest stable releases exactly, while also checking the component manifest against the actual dependencies.

## Desktop Packaging

```bash
npm run desktop:build
```

The desktop build:

1. Generates the Next.js standalone server in an isolated directory.
2. Bundles the Node.js runtime for the current architecture.
3. Places the server and runtime into the app as Tauri resources.
4. Produces `.app`, `.dmg`, and updater artifacts for Apple Silicon and Intel Macs; an NSIS `-setup.exe` plus updater artifacts on Windows x64; and a `.deb` package on Linux x64.

On Linux, the package requires a WebKitGTK 4.1 runtime and GTK 3. It includes the Node.js runtime, so users do not need to install Node.js separately.

Local builds do not register the production updater and cannot accept official updates. Official releases must inject the updater public key through GitHub Actions and sign with the matching private key.

## Upstream Sync And Releases

The repository contains two chained automation workflows:

- [`component-updates.yml`](./.github/workflows/component-updates.yml): checks the stable releases of `pi` and `pi-web` when it is run (it is dispatched manually; there is no schedule). When a new version appears, it **first** intersects the incoming upstream changeset with the "upstream files this fork has modified" recorded in [`scripts/fork-ownership.json`](./scripts/fork-ownership.json), An upstream change to a fork-modified file that the manifest does not list counts as an overlap too, so a stale manifest asks for review instead of letting it through. It then merges the tag, updates dependencies and the component manifest, and runs the full gate (`npm test`, `tsc`, `lint`, a real standalone build).
  - Empty intersection → pushes the sync to `main`. Publishing still takes a manual run of `release.yml`.
  - High or medium risk files hit → pushes a `sync/pi-web-<tag>` branch and opens a PR with the boundary report, and does **not** trigger a release. Merging that PR is what ships a version.
- [`release.yml`](./.github/workflows/release.yml): dispatched manually, serially builds the Apple Silicon (`aarch64`) DMG, the Intel Mac (`x64`) DMG (cross-compiled on the Apple Silicon runner with an x64 Node), the Linux x64 `.deb`, and the Windows x64 NSIS `-setup.exe`. The release stays a draft until the updater signature files, `latest.json`, and the component manifest for all platforms are uploaded — the `manifest` job depends on the **entire** build matrix, so a failure on any platform keeps it from being published. Build failures create or update a `release-failure` issue.

Upstream sync uses a Git merge, so this fork's Pi Agent branding, settings entry points, and upgrade logic survive as local modifications. Merge conflicts stop the workflow, which is the safe failure mode. The genuinely dangerous case is a **conflict-free but semantically wrong** merge: upstream changed a region this fork also changed, Git merged it cleanly, and the tests still pass. The boundary intersection above exists for exactly that case; the rules are in [Ownership boundaries](./docs/ownership-boundaries.md).

A failed sync creates or updates a `component-sync-failure` issue, so nothing piles up silently.

An official release additionally requires:

- Tauri updater key pair.
- Apple Developer ID signing and notarization for distribution to external users.
- Authenticode code signing is recommended for Windows distribution to external users; an unsigned `.exe` can trigger SmartScreen warnings.

## Project Structure

```text
app/
  api/                  Next.js APIs: agent, sessions, models, files, update checks
components/             Pages, chat, sidebar, settings, and version notices
hooks/                  Client state: session streams, audio, drag and drop, theme
lib/                    AgentSession, HTTP proxy, session reading, file security, upgrade logic
scripts/                Desktop packaging, component version sync, release verification
src-tauri/
  capabilities/         Tauri permission configuration
  resources/            Desktop resources and the component version manifest
  src/                  Desktop window, local server, and updater registration
.github/workflows/      Component sync and desktop release automation
instrumentation.ts     Next.js server-side HTTP proxy initialization
```

## Related Documents

- [Ownership boundaries](./docs/ownership-boundaries.md) — the split with `pi-web` upstream, the rules for editing shared files, and how the automated sync decides
- [Desktop updates and releases](./docs/desktop-updates.md)
- [Git worktrees](./docs/worktrees.md)
- [Pi session and project architecture](./AGENTS.md)

## Credits And License

The desktop integration of Pi Agent is provided by `pi-agent-desktop`; the core capabilities and the web interface come from [earendil-works/pi](https://github.com/earendil-works/pi) and [agegr/pi-web](https://github.com/agegr/pi-web) respectively. Thanks to those projects and their contributors.

Code in the root of this repository is under the MIT License in [`LICENSE`](./LICENSE). The code and dependencies of the three component projects remain subject to the licenses of their own repositories; keep the corresponding copyright and license notices when copying, modifying, or redistributing.
