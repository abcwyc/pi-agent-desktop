# Workspace Terminals

The right panel's "+" and the project menu's "Open terminal here" open or focus
a terminal for that cwd, in the right panel's tab bar or in the dock below the
chat. Each terminal tab keeps the cwd it was created with. Files still mount
only their active viewer; terminal panels stay mounted behind inactive tabs,
hidden panels, a collapsed dock, and session or project switches.

## Position

"Terminal position" in the terminals' "…" menu (`TerminalMenu`, in the right
panel's terminal header and in the dock's tab row) moves all terminals together;
it is a layout choice, so it sits in a menu rather than as a button beside one
shell. The same menu holds "Restart terminal". The choice is per browser
(`APP_PREF_KEYS.terminalPosition`, default right) and is read by
`terminalsAtBottom` in `AppShell`, which is always false in the mobile layout:
phones use the right panel, their menu offers no position, and the saved choice
is left alone.

The topbar's terminal switch (`>_`, `.terminal-toggle`, desktop only) is there
in both positions, so the topbar does not change with the setting: at the bottom
it shows or hides the dock, on the right it opens the panel on the terminal last
shown there or closes the panel while a terminal is in front. With no terminal
it opens one for the current project.

- `TerminalHost` renders each terminal through a portal into a DOM node of its
  own and moves that node between the two `.terminal-slot` elements. React keeps
  the same tree, so a move never remounts `TerminalPanel`: same xterm, scrollback,
  SSE stream and exit state, and no request that could start a shell. Render
  terminals from one place only; a second `<TerminalPanel>` per position would
  reconnect with the bounded replay and could create a replacement shell.
- `TerminalDock` has its own tabs, selected terminal (`dockTerminalId`) and open
  state. `activeFileTabId` is the right panel's selection only; code that falls
  back to a terminal tab or closes an empty right panel uses `panelTerminalTabs`,
  which is empty while the terminals are docked.
- The dock is the last child of the center column. `.center-content` above it
  holds the chat and the pages covering it (Tasks, Scheduled, Artifacts), so a
  page never covers the dock. The right panel keeps its full height.
- Opening or moving a terminal into the dock leaves a closed right panel closed,
  ends its full width, and closes it in a compact window (641-959px), where it is
  a drawer over the dock.
- The dock is 140px or taller and leaves the chat 240px (`lib/panel-layout.ts`,
  repeated as CSS caps). A window too short for the chosen height shows less
  without saving it (`persistClamp: false`).
- The dock has one header row: tabs (each tab's tooltip is its cwd), "+", the
  "…" menu and the collapse arrow. Its `TerminalPanel`s render no header of
  their own (`is-headerless`) unless the connection failed, to offer Reconnect;
  `data-status` on the panel carries the state the header's dot would show.
- Collapsing only hides the dock (`display: none`, so nothing in it takes focus)
  and keeps its shells. The topbar switch brings it back.
- Chats show neither dock nor switch. Returning to a project shows the dock as it
  was left.

## Lifecycle

- Each new tab generates a random terminal ID before creation. Creation with
  the same ID and cwd is idempotent, including React Strict Mode's repeated
  effects. An existing ID cannot be reused for another cwd.
- `sessionStorage` retains terminal IDs, cwds, and the active terminal of the
  right panel and of the dock with their open states across refresh. Data saved
  before the dock existed loads with the dock closed. Restored tabs first check the existing server instance and
  never silently start replacement processes after expiry or server restart.
- A new PTY gets a 120-second connection lease. Subscribing cancels expiry;
  the last subscriber leaving starts a new 120-second grace period. This also
  collects creations that never establish their initial connection.
- Hiding a panel, switching tabs, and unmounting a component only disconnect
  clients. Explicitly terminating a tab waits for creation and in-flight input
  before deleting the PTY. Restart waits for termination before creating a new
  ID. Failed termination leaves the tab available to retry.
- A shell exit closes the SSE stream and retains its output and exit code in
  the browser. Unobserved server records expire after the same grace period.
- Explicit termination and expiry signal the shell, escalating to SIGKILL after
  two seconds if it ignores SIGHUP. Server shutdown force-kills shells immediately.

## Input

The terminal keeps xterm.js's `screenReaderMode` off. With it on, xterm drops text
an IME commits as `insertText` (xtermjs/xterm.js#3679), which is how a Chinese IME
types its punctuation, so `，。！？` never reached the shell. The cost is that screen
readers do not get the terminal's output. Turn it back on when xterm fixes #5835 and
#6354, and re-check punctuation with a Chinese IME first.

## Transport

Output events carry a monotonically increasing UTF-16 offset in SSE `id`.
Reconnections use `Last-Event-ID` (or `after` on an explicit reconnect) and send
only the missing suffix. The server keeps at most 128 KiB of UTF-16 code units;
an older cursor triggers a terminal reset and bounded history replay. This is
bounded output history, not a serialized full-screen terminal snapshot. Slow
SSE consumers are disconnected once their response queue fills.

Input and resizes are serialized. Pending adjacent input is batched so remote
connections do not require one round trip per keystroke; large pastes are split
without splitting Unicode characters. Failed input is not retried because its
delivery may be ambiguous. Reconnect attaches to the same process with a fresh
writer; restart explicitly replaces the process.

`bin/prepare-terminal.js` repairs node-pty 1.1.0's macOS spawn-helper executable
bits during installation, including published/npm-installed Pi Web packages.

Pi Web pins node-pty to `1.2.0-beta.15`, which includes Linux x64 and ARM64
prebuilt binaries. Native module loading is deferred until terminal creation,
so missing or incompatible binaries produce a JSON error with repair instructions.
Empty or non-JSON API errors show the HTTP status and direct users to the server log.

If a native binary cannot load, run
`npm rebuild node-pty --build-from-source --ignore-scripts=false --foreground-scripts` from the
installation directory (for npx, the cache directory containing `node_modules`).
On Debian/Ubuntu, install `python3` and `build-essential` first. This forces a
source build instead of reusing a missing or incompatible prebuilt binary.
Restart Pi Web after repair.

## Verification

Run `npm test` for native PTY, lease, output cursor, input queue, and storage
checks. `npm run test:terminal` starts an isolated development server and runs
desktop/mobile browser checks using generated session fixtures, then the bottom
dock's checks (`e2e/terminal-dock.mjs`). Install the
Playwright Chromium browser first with `npx playwright install chromium`.
The browser check prints the temporary location of its screenshots and log.
