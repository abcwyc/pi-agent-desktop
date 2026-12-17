import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants, existsSync, lstatSync, realpathSync } from "node:fs";
import { link, mkdir, open, readFile, realpath, rename, rm, utimes, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { defaultAgentDir } from "./agent-dir";
import { canConvert } from "./knowledge-formats";
import { isCredentialPath } from "./credential-paths";

export class KnowledgeError extends Error {}
export interface PermissionIssue { path: string; account: string }

// Mirror pi-knowledge's Windows checks, with the blocking path and account
// included. The source and its parents are only inspected, never re-ACL'd.
const inspectAcl = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$trusted = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18','S-1-5-32-544')
$ancestors = $trusted + 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'
$item = Get-Item -Force -LiteralPath $env:PI_WEB_CHECK_FOLDER
$first = $true
function Report($sid) {
  try { $name = $sid.Translate([Security.Principal.NTAccount]).Value } catch { $name = $sid.Value }
  [pscustomobject]@{path=$item.FullName;account=$name}
}
$issues = while ($item) {
  $acl = $item.GetAccessControl([Security.AccessControl.AccessControlSections]'Owner,Access')
  $owner = $acl.GetOwner([Security.Principal.SecurityIdentifier])
  if (($first -and $trusted -notcontains $owner.Value) -or $ancestors -notcontains $owner.Value) { Report $owner }
  foreach ($r in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])) {
    if ($r.AccessControlType -ne 'Allow') { continue }
    $id = $r.IdentityReference
    if (($first -and $trusted -notcontains $id.Value) -or
        ($ancestors -notcontains $id.Value -and ($r.PropagationFlags -band 2) -eq 0 -and ($r.FileSystemRights -band 0xd0040) -ne 0)) { Report $id }
  }
  $first = $false
  $item = $item.Parent
}
ConvertTo-Json -Compress -InputObject @($issues | Sort-Object path,account -Unique)
`;

export async function inspectSource(folder: string): Promise<PermissionIssue[]> {
  if (process.platform !== "win32") return [];
  const exe = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const { stdout } = await promisify(execFile)(exe, ["-NoProfile", "-NonInteractive", "-Command", inspectAcl], {
    windowsHide: true, timeout: 15000, env: { ...process.env, PI_WEB_CHECK_FOLDER: folder },
  });
  return JSON.parse(stdout);
}

function inside(root: string, path: string) {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
}

interface SourceFile { path: string; size: number; device: number; inode: number; mtimeMs: number; ctimeMs: number }
interface Scanner {
  createSkippedScanStats(): { by_reason: Record<string, number>; samples: { path: string; reason: string }[] };
  iterateScannableFileVisitsAsync(dir: string, skips: unknown, options: object, signal: AbortSignal): AsyncIterable<SourceFile | undefined>;
}

export async function scanSource(source: string, storage: string, signal: AbortSignal, mode = "") {
  if (inside(source, storage) || inside(storage, source)) throw new KnowledgeError("path");
  const path = join(defaultAgentDir(), "npm/node_modules/pi-knowledge/dist/src/indexer/chunker.js");
  const scanner: Scanner = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(path).href);
  const skips = scanner.createSkippedScanStats();
  const files: SourceFile[] = [];
  const samples: string[] = [];
  let oversized = 0;
  // The scanner caps diagnostic samples. Drain between visits to see every
  // rejected binary without performing a second walk that bypasses its ignores.
  async function collectSkipped() {
    for (const entry of skips.samples.splice(0)) {
      if (entry.reason !== "binary" && entry.reason !== "oversized") continue;
      if (canConvert(entry.path, mode)) {
        const path = join(source, entry.path);
        if (!inside(source, path) || isCredentialPath(path) || await realpath(path) !== path) throw new KnowledgeError("path");
        const info = lstatSync(path);
        if (info.isFile() && info.size <= 32 * 1024 * 1024) {
          files.push({ path, device: info.dev, inode: info.ino, size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs });
          continue;
        }
      }
      if (entry.reason === "oversized") {
        oversized++;
        if (samples.length < 25) samples.push(entry.path);
      }
    }
  }
  for await (const file of scanner.iterateScannableFileVisitsAsync(source, skips, {}, signal)) {
    if (skips.samples.length) await collectSkipped();
    if (!file) continue;
    if (!inside(source, file.path) || isCredentialPath(file.path)) throw new KnowledgeError("path");
    files.push(file);
  }
  await collectSkipped();
  if (skips.by_reason.inaccessible || skips.by_reason.unreadable) throw new KnowledgeError("sync");
  return { files, oversized, samples };
}

// Only accept our own UUID directories directly below the private profile.
// The manifest is outside the indexed tree, and survives app/daemon restarts.
export interface Mirror { root: string; original: string; content: string; identity: string; vision?: string }
function identity(path: string) {
  checkedDirectory(path);
  const stat = lstatSync(path, { bigint: true });
  return [stat.dev, stat.ino, stat.birthtimeNs].join("/");
}

// Native folder picks are normally remembered only for this server process.
// Persist authorization for this copy alone, never grant a new file API root.
export function checkOriginal(mirror: Mirror) {
  if (!existsSync(mirror.original) || identity(mirror.original) !== mirror.identity ||
      isCredentialPath(mirror.original, undefined, true)) throw new KnowledgeError("path");
}
function checkedDirectory(path: string) {
  if (!lstatSync(path).isDirectory() || realpathSync.native(path) !== path) throw new KnowledgeError("sync");
}

export async function findMirror(storage: string | undefined, path: string | null, id: string): Promise<Mirror | undefined> {
  if (!storage || !path) return;
  const parent = join(storage, "pi-web-sources");
  if (!inside(parent, path)) return;
  const root = dirname(path);
  if (dirname(root) !== parent || !/^[0-9a-f-]{36}$/.test(basename(root)) || path !== join(root, "content")) return;
  checkedDirectory(parent);
  checkedDirectory(root);
  const manifest = join(root, "origin.json");
  if (!lstatSync(manifest).isFile()) throw new KnowledgeError("sync");
  const record = JSON.parse(await readFile(manifest, "utf8"));
  if (record.id !== id || typeof record.original !== "string" || !isAbsolute(record.original)) throw new KnowledgeError("sync");
  return { root, original: record.original, content: path, identity: record.identity, ...(record.vision && { vision: record.vision }) };
}

export async function createMirror(storage: string, original: string): Promise<Mirror> {
  const sourceId = identity(original);
  const parent = join(storage, "pi-web-sources");
  await mkdir(parent, { recursive: true, mode: 0o700 });
  checkedDirectory(parent);
  const root = join(parent, randomUUID());
  await mkdir(root, { mode: 0o700 });
  return { root, original, content: join(root, "content"), identity: sourceId };
}

export async function saveOrigin(mirror: Mirror, id: string) {
  await writeFile(join(mirror.root, "origin.json"), JSON.stringify({ id, original: mirror.original, identity: mirror.identity, vision: mirror.vision }), { flag: "wx", mode: 0o600 });
}

export async function changeVision(mirror: Mirror, id: string, vision?: string) {
  const temp = join(mirror.root, randomUUID());
  await writeFile(temp, JSON.stringify({ id, original: mirror.original, identity: mirror.identity, vision }), { flag: "wx", mode: 0o600 });
  await rename(temp, join(mirror.root, "origin.json"));
}

export async function readSourceFile(file: SourceFile, signal: AbortSignal) {
  if (await realpath(file.path) !== file.path) throw new KnowledgeError("sync");
  const handle = await open(file.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.dev !== file.device || stat.ino !== file.inode || stat.ctimeMs !== file.ctimeMs ||
        stat.size !== file.size || await realpath(file.path) !== file.path) throw new KnowledgeError("sync");
    const raw = await handle.readFile({ signal });
    if ((await handle.stat()).ctimeMs !== stat.ctimeMs) throw new KnowledgeError("sync");
    return raw;
  } finally {
    await handle.close();
  }
}

// Build a complete next generation without changing the live one. Reuse only
// unchanged private files, never hard-link a file from the original folder.
export type ConvertDocument = (path: string, bytes: Buffer) => Promise<Buffer>;
export async function synchronize<T>(mirror: Mirror, files: SourceFile[], signal: AbortSignal, publish: () => Promise<T>, convert?: ConvertDocument) {
  const { root, content, original } = mirror;
  checkedDirectory(root);
  const next = join(root, randomUUID());
  const backup = join(root, "previous");
  if (existsSync(backup)) {
    if (!existsSync(content)) await rename(backup, content);
    else throw new KnowledgeError("sync");
  }
  const updating = existsSync(content);
  if (updating) checkedDirectory(content);
  await mkdir(next, { mode: 0o700 });
  try {
    for (const file of files) {
      signal.throwIfAborted();
      const rel = relative(original, file.path);
      const render = canConvert(rel, mirror.vision ?? "") ? convert : undefined;
      const output = render ? rel + ".md" : rel;
      const dest = join(next, output);
      if (!rel || !inside(next, dest) || await realpath(file.path) !== file.path) throw new KnowledgeError("sync");
      const raw = await readSourceFile(file, signal);
      await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
      const bytes = render ? await render(rel, raw) : raw;
      const old = join(content, output);
      if (updating && existsSync(old) && lstatSync(old).isFile() && await realpath(old) === old &&
          bytes.equals(await readFile(old, { signal }))) {
        try {
          await link(old, dest);
        } catch (error) {
          if (!["EPERM", "ENOTSUP", "EXDEV"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
          const previous = lstatSync(old);
          await writeFile(dest, bytes, { flag: "wx", mode: 0o600 });
          await utimes(dest, previous.atime, previous.mtime);
        }
      } else {
        await writeFile(dest, bytes, { flag: "wx", mode: 0o600 });
      }
    }
    signal.throwIfAborted();
    checkOriginal(mirror);
    if (updating) await rename(content, backup);
    let result: T;
    try {
      await rename(next, content);
      result = await publish();
    } catch (error) {
      if (updating) {
        if (existsSync(content)) await rename(content, next);
        await rename(backup, content);
      }
      throw error;
    }
    if (updating) await rm(backup, { recursive: true });
    return result;
  } finally {
    await rm(next, { recursive: true, force: true });
  }
}
