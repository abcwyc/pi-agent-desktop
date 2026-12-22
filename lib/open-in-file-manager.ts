import { execFile, spawn } from "child_process";
import { isIP } from "net";
import { dirname } from "path";

const FILE_MANAGER_BY_PLATFORM = new Map<string, string>([
  ["win32", "explorer.exe"],
  ["darwin", "open"],
  ["linux", "xdg-open"],
]);

/** Whether the platform has a file manager command. */
export function isFileManagerSupported(platform: string): boolean {
  return FILE_MANAGER_BY_PLATFORM.has(platform);
}

/** The distro name WSL puts in the environment of every process it starts; "" off WSL. */
export function wslDistroName(env: NodeJS.ProcessEnv = process.env): string {
  return env.WSL_DISTRO_NAME?.trim() ?? "";
}

/**
 * Whose file manager answers on this platform. Inside WSL `process.platform` is
 * "linux", but `xdg-open` is usually not installed there; Windows' Explorer is,
 * through WSL's interop PATH.
 */
export function fileManagerPlatform(
  platform: string = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return platform === "linux" && wslDistroName(env) ? "win32" : platform;
}

/**
 * The Windows name of a path inside WSL: `/mnt/c/dev` is `C:\dev`, and the
 * rest of the distro is reached through `\\wsl$\<distro>`, which Windows 10
 * and 11 both serve.
 */
export function windowsPathForWsl(posixPath: string, distro: string): string {
  const trimmed = posixPath.replace(/\/+$/, "") || "/";
  const mount = /^\/mnt\/([a-zA-Z])(?:\/(.*))?$/.exec(trimmed);
  if (mount) return `${mount[1].toUpperCase()}:\\${(mount[2] ?? "").replaceAll("/", "\\")}`;
  return `\\\\wsl$\\${distro}${trimmed === "/" ? "\\" : trimmed.replaceAll("/", "\\")}`;
}

/**
 * Builds the command that opens a directory in the OS file manager.
 * @param platform A Node `process.platform` value
 * @param target The directory to open
 * @returns The command and its arguments, or null on an unsupported platform
 */
export function fileManagerCommand(
  platform: string,
  target: string,
): { command: string; args: string[] } | null {
  const command = FILE_MANAGER_BY_PLATFORM.get(platform);
  return command ? { command, args: [target] } : null;
}

/**
 * Whether the request's Host header points at this machine.
 *
 * `Host` is client-controlled, so this is a usability guard rather than access
 * control: it keeps a phone or another computer on the LAN from raising a
 * window on the server. The real boundaries are the default 127.0.0.1 bind
 * (only `dev:lan` / `start:lan` listen publicly) and the caller's path
 * allow-list. A missing Host header is treated as remote.
 * @param host The Host header
 * @returns Whether it names a loopback address
 */
export function isLoopbackHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const normalized = host.trim().toLowerCase();
  const closingBracket = normalized.indexOf("]");
  const name = normalized.startsWith("[") && closingBracket !== -1
    ? normalized.slice(1, closingBracket)
    : normalized.split(":")[0];
  if (name === "localhost" || name.endsWith(".localhost")) return true;
  if (name === "::1") return true;
  return isIP(name) === 4 && name.startsWith("127.");
}

/**
 * Opens a directory in the OS file manager.
 *
 * On macOS, `open` launches an `.app` bundle instead of showing it, so callers
 * should only pass project directories such as the explorer root.
 * @param target The directory to open (the caller checks access)
 * @param platform A Node `process.platform` value
 * @param env The environment that tells WSL apart from other Linux
 * @returns Resolves once the command has started
 */
export function launchFileManager(
  target: string,
  platform: string = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const distro = platform === "linux" ? wslDistroName(env) : "";
  const spec = distro
    ? fileManagerCommand("win32", windowsPathForWsl(target, distro))
    : fileManagerCommand(platform, target);
  if (!spec) return Promise.reject(new Error(`Unsupported platform: ${platform}`));
  return launch(spec);
}

interface LaunchSpec {
  command: string;
  args: string[];
  /** Windows: the arguments are already quoted the way the program parses them. */
  verbatim?: boolean;
}

/**
 * Builds the command that shows a file selected in the OS file manager. Linux
 * has no common way to select a file, so its folder opens instead.
 */
export function revealFileCommand(platform: string, target: string): LaunchSpec | null {
  if (platform === "darwin") return { command: "open", args: ["-R", target] };
  // Explorer splits an unquoted path at commas, and Node would quote the whole
  // `/select,...` token, which Explorer does not understand.
  if (platform === "win32") return { command: "explorer.exe", args: [`/select,"${target}"`], verbatim: true };
  return fileManagerCommand(platform, dirname(target));
}

/** Selects a file in the OS file manager (the caller checks access). */
export async function revealInFileManager(target: string): Promise<void> {
  const distro = process.platform === "linux" ? wslDistroName() : "";
  const spec = distro
    // No Windows quoting here: WSL's interop quotes arguments itself, only when they need it.
    ? { command: "explorer.exe", args: [`/select,${windowsPathForWsl(target, distro)}`] }
    : revealFileCommand(process.platform, target);
  if (!spec) throw new Error(`Unsupported platform: ${process.platform}`);
  await launch(spec);
}

const DEFAULT_BROWSER_SCRIPT = 'ObjC.import("AppKit");'
  + '$.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("https://example.com")).path.js';

/** The macOS app that handles https links, or null when the system does not say. */
function defaultMacBrowser(): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("osascript", ["-l", "JavaScript", "-e", DEFAULT_BROWSER_SCRIPT], { timeout: 5000 }, (error, stdout) => {
      const path = stdout.trim();
      resolve(!error && path.startsWith("/") ? path : null);
    });
  });
}

/**
 * Opens a local .html file in the default browser. On macOS the browser is
 * named, because the app set for .html files is often an editor.
 */
export async function openInDefaultBrowser(target: string): Promise<void> {
  const browser = process.platform === "darwin" ? await defaultMacBrowser() : null;
  await (browser ? launch({ command: "open", args: ["-a", browser, target] }) : launchFileManager(target));
}

function launch(spec: LaunchSpec): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(spec.command, spec.args, {
      detached: true,
      stdio: "ignore",
      windowsVerbatimArguments: spec.verbatim,
    });
    // explorer.exe can exit with code 1 even on success, so only a failed spawn counts.
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
