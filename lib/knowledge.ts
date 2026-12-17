import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { rm } from "node:fs/promises";
import { serializeByKey } from "./key-serializer";
import { canConvert, LOCAL_TEXT } from "./knowledge-formats";
import { figureData, matchingFigures } from "./knowledge-figures";
import type { ReferenceFigure } from "./knowledge-reference";
import { converter, modelReader, previewDocument, visionModels, type VisionProgress } from "./knowledge-vision";
import { startVision, visionStatus } from "./knowledge-jobs";
import {
  KnowledgeError, changeVision, checkOriginal, createMirror, findMirror, inspectSource,
  readSourceFile, saveOrigin, scanSource, synchronize, type PermissionIssue,
} from "./knowledge-copy";
import { defaultAgentDir } from "./agent-dir";
import { isCwdAllowed } from "./file-access";
import { isCredentialPath } from "./credential-paths";
import { hasWindowsStreamSegment } from "./path-security";
import { getGlobalSettingsPath, readGlobalSettings } from "./global-settings-file";

export interface KnowledgeBase {
  id: string;
  name: string;
  source_type: "file" | "directory" | "url" | "text";
  source_path: string | null;
  mirrored?: boolean;
  vision?: string;
  status: "ready" | "indexing" | "error" | "stale";
  file_count: number;
  chunk_count: number;
  indexed_at: number;
  embedding_model: string;
}
export interface KnowledgeOverview {
  version: string;
  profile: string;
  bases: KnowledgeBase[];
}
export interface KnowledgePlan {
  issues?: PermissionIssue[];
  documents?: number;
  oversized?: number;
  samples?: string[];
  source_type: KnowledgeBase["source_type"];
  scannable_files: number;
  scannable_bytes: number;
}
export interface KnowledgeHit {
  kb_name: string;
  file_path: string;
  start_line: number;
  end_line: number;
  snippet: string;
}
export interface KnowledgeReport {
  health_score: number;
  issues: { message: string; action: string; kb_name?: string }[];
}

type Access = { allowedRoots: string[]; allowNetwork: boolean };

// The package's knowledge_show tool returns display text without IDs. Use the
// same daemon client as the extension, keeping its internal API isolated here.
interface KnowledgeClient {
  profile: { name: string; storageDir: string };
  list(signal: AbortSignal): Promise<KnowledgeBase[]>;
  plan(source: string, options: undefined, signal: AbortSignal, access: Access): Promise<KnowledgePlan>;
  add(source: string, name: string, progress: undefined, signal: AbortSignal, options: undefined, access: Access): Promise<{ kb: KnowledgeBase }>;
  update(id: string, progress: undefined, signal: AbortSignal, access: Access): Promise<unknown>;
  remove(id: string, signal: AbortSignal): Promise<boolean>;
  search(query: string, options: { limit: number; kb_id?: string }, signal: AbortSignal): Promise<{ results: KnowledgeHit[] }>;
  doctor(signal: AbortSignal): Promise<KnowledgeReport>;
}

export { KnowledgeError };

// Like the extension, reuse the client, not its data. Ensuring a daemon on
// Windows involves several synchronous PowerShell permission checks.
let connection: { key: string; client: Promise<KnowledgeClient> } | undefined;

export function resetKnowledgeConnection() {
  connection = undefined;
}

export async function connectKnowledge(): Promise<{ client: KnowledgeClient; version: string }> {
  const agent = defaultAgentDir();
  // Never import a project-provided module or accept a package path from the browser.
  const entry = await readGlobalSettings(getGlobalSettingsPath(agent), ({ packages }) =>
    Array.isArray(packages) && packages.find((item) => {
      const source = typeof item === "string" ? item : item?.source;
      return typeof source === "string" && /^npm:pi-knowledge(?:@[^/]+)?$/.test(source);
    }));
  const root = join(agent, "npm", "node_modules", "pi-knowledge");
  const manifest = join(root, "package.json");
  if (!entry || !existsSync(manifest)) throw new KnowledgeError("missing");
  if (Array.isArray(entry.extensions) && !entry.extensions.includes("./extension.js") && !entry.extensions.includes("extension.js")) {
    throw new KnowledgeError("disabled");
  }
  const { name, version } = JSON.parse(readFileSync(manifest, "utf8"));
  const path = join(root, "dist", "src", "daemon", "client.js");
  if (name !== "pi-knowledge" || typeof version !== "string" || !existsSync(path)) throw new KnowledgeError("incompatible");
  const key = JSON.stringify([path, version, process.env.PI_KNOWLEDGE_PROFILE, process.env.PI_KNOWLEDGE_DIR, process.env.PI_KNOWLEDGE_PROFILE_ROOT]);
  const mod = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(path).href);
  if (typeof mod.ensureDaemonClient !== "function") throw new KnowledgeError("incompatible");
  if (connection?.key !== key) connection = { key, client: mod.ensureDaemonClient() };
  return { client: await connection.client, version };
}

export async function overview({ client, version }: Awaited<ReturnType<typeof connectKnowledge>>, signal: AbortSignal): Promise<KnowledgeOverview> {
  const bases = await Promise.all((await client.list(signal)).map(async ({ id, name, source_type, source_path, status, file_count, chunk_count, indexed_at, embedding_model }) => {
    const mirror = await findMirror(client.profile.storageDir, source_path, id);
    return { id, name, source_type, source_path: mirror?.original ?? source_path, mirrored: !!mirror,
      vision: mirror?.vision, status, file_count, chunk_count, indexed_at, embedding_model };
  }));
  return { version, profile: client.profile.name, bases };
}

function field(value: unknown, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max || value.includes("\0")) throw new KnowledgeError("invalid");
  return value.trim();
}

async function sourceAccess(source: string, type: string): Promise<Access> {
  if (type === "text") return { allowedRoots: [], allowNetwork: false };
  if (type === "url") {
    const url = URL.parse(source);
    if (!url || !/^https?:\/\//.test(source) || url.username || url.password) throw new KnowledgeError("invalid");
    return { allowedRoots: [], allowNetwork: true };
  }
  if (!isAbsolute(source) || hasWindowsStreamSegment(source) || !(await isCwdAllowed(source)) || isCredentialPath(source, undefined, true)) {
    throw new KnowledgeError("path");
  }
  const path = realpathSync.native(source);
  const info = statSync(path);
  if (!info.isDirectory() && !info.isFile()) throw new KnowledgeError("path");
  return { allowedRoots: [info.isDirectory() ? path : dirname(path)], allowNetwork: false };
}

export async function runKnowledgeAction(client: KnowledgeClient, body: Record<string, unknown>, signal: AbortSignal) {
  if (body.action === "visionPreview") {
    if (body.confirmVision !== true) throw new KnowledgeError("preview");
    const key = field(body.vision, 512);
    if (key === LOCAL_TEXT) throw new KnowledgeError("invalid");
    const storage = client.profile.storageDir;
    let folder: string;
    if (body.id) {
      const base = (await client.list(signal)).find(b => b.id === body.id);
      const mirror = base && await findMirror(storage, base.source_path, base.id);
      if (!mirror) throw new KnowledgeError("gone");
      checkOriginal(mirror);
      folder = mirror.original;
    } else {
      const source = field(body.source, 100000);
      const access = await sourceAccess(source, "path");
      if (!statSync(source).isDirectory()) throw new KnowledgeError("folder");
      folder = access.allowedRoots[0];
    }
    const { files } = await scanSource(folder, storage, signal, key);
    const describe = await modelReader(key, signal);
    for (const file of files) {
      if (!canConvert(file.path, key)) continue;
      const text = await previewDocument(file.path, await readSourceFile(file, signal), describe, signal);
      if (text) return { text };
    }
    throw new KnowledgeError("folder");
  }
  if (body.action === "visionModels") {
    const { models } = await visionModels(signal);
    return { models: models.map(m => m.provider + "/" + m.id) };
  }
  if (body.action === "visionStatus" || body.action === "visionCancel") return visionStatus(body.job, body.action === "visionCancel");
  if ((body.action === "add" || body.action === "update") && body.vision) {
    if (body.confirmVision !== true || body.mirrored !== true) throw new KnowledgeError("preview");
    field(body.vision, 512);
    return startVision(async (state, stop) => body.action === "add" ? execute(client, body, stop, state)
      : serializeByKey(Symbol.for("pi-web:knowledge"), field(body.id, 128), () => execute(client, body, stop, state)));
  }
  if (body.action === "update" || body.action === "remove") {
    return serializeByKey(Symbol.for("pi-web:knowledge"), field(body.id, 128), () => execute(client, body, signal));
  }
  return execute(client, body, signal);
}

async function execute(client: KnowledgeClient, body: Record<string, unknown>, signal: AbortSignal, state?: VisionProgress) {
  const vision = body.vision ? field(body.vision, 512) : undefined;
  switch (body.action) {
    case "doctor": {
      const { health_score, issues } = await client.doctor(signal);
      return { health_score, issues: issues.map(({ kb_name, message, action }) => ({ kb_name, message, action })) };
    }
    case "figure": {
      const id = field(body.id, 128);
      const base = (await client.list(signal)).find(item => item.id === id);
      const mirror = base && await findMirror(client.profile.storageDir, base.source_path, id);
      if (!mirror) throw new KnowledgeError("gone");
      return { data: await figureData(mirror, field(body.path, 4096), field(body.token, 64)) };
    }
    case "reference": {
      const id = field(body.id, 128);
      const query = field(body.query, 2000);
      const base = (await client.list(signal)).find(item => item.id === id);
      if (!base) throw new KnowledgeError("gone");
      if (base.status !== "ready" && base.status !== "stale") throw new KnowledgeError("unavailable");
      const mirror = await findMirror(client.profile?.storageDir, base.source_path, id);
      const { results } = await client.search(query, { limit: 5, kb_id: id }, signal);
      const hits = results.filter(hit => hit.kb_name === base.name).slice(0, 5);
      const figures: ReferenceFigure[] = [];
      if (mirror?.vision && mirror.vision !== LOCAL_TEXT) {
        for (const hit of hits) {
          const matches = await matchingFigures(mirror, hit, query);
          const figure = matches.find(f => !figures.some(item => item.token === f.token));
          if (figure) figures.push(figure);
          if (figures.length >= 2) break;
        }
      }
      return {
        id, name: base.name, figures,
        results: hits.map(hit => ({
          ...(mirror?.vision && /\.md$/i.test(hit.file_path) && canConvert(hit.file_path.slice(0, -3), mirror.vision)
            ? { path: hit.file_path.slice(0, -3).slice(-400), source: mirror.vision === LOCAL_TEXT ? "Extracted text" : "Document with AI image descriptions" }
            : { path: hit.file_path.slice(0, 400), start: hit.start_line, end: hit.end_line }),
          excerpt: hit.snippet.slice(0, 1200),
        })),
      };
    }
    case "search": {
      const query = field(body.query, 2000);
      const kb_id = body.id === undefined ? undefined : field(body.id, 128);
      const { results } = await client.search(query, { limit: 10, kb_id }, signal);
      return { results: results.map(({ kb_name, file_path, start_line, end_line, snippet }) =>
        ({ kb_name, file_path, start_line, end_line, snippet })) };
    }
    case "plan":
    case "add": {
      const source = field(body.source, 100_000);
      const type = /^https?:\/\//.test(source) ? "url" : isAbsolute(source) ? "path" : "text";
      const access = await sourceAccess(source, type);
      if (vision && (type !== "path" || !statSync(source).isDirectory())) throw new KnowledgeError("folder");
      if (type === "path" && statSync(source).isDirectory()) {
        const original = access.allowedRoots[0];
        const issues = await inspectSource(original);
        if (issues.length || body.mirrored === true || vision) {
          const storage = client.profile.storageDir;
          const { files, oversized, samples } = await scanSource(original, storage, signal, vision);
          const documents = files.filter(f => canConvert(f.path, vision ?? "")).length;
          if (vision && !documents) throw new KnowledgeError("folder");
          if (state) state.total = documents;
          if (body.action === "plan") return {
            source_type: "directory", issues, oversized, samples, documents, scannable_files: files.length,
            scannable_bytes: files.reduce((sum, file) => sum + file.size, 0),
          };
          if (body.mirrored !== true || !files.length) throw new KnowledgeError("preview");
          const name = field(body.name, 128);
          const reader = vision ? await modelReader(vision, signal) : undefined;
          const mirror = await createMirror(storage, original);
          mirror.vision = vision;
          const render = state && vision && reader ? converter(mirror.root, vision, reader, state, signal) : undefined;
          try {
            const result = await synchronize(mirror, files, signal, () =>
              client.add(mirror.content, name, undefined, signal, undefined, { allowedRoots: [mirror.content], allowNetwork: false }), render);
            await saveOrigin(mirror, result.kb.id);
          } catch (error) {
            // A cancelled or failed add can still leave a recoverable entry.
            const bases = await client.list(AbortSignal.timeout(15000));
            const base = bases.find((item) => item.source_path === mirror.content);
            if (base) await saveOrigin(mirror, base.id);
            else await rm(mirror.root, { recursive: true, force: true });
            throw error;
          }
          return { ok: true };
        }
      }
      if (body.action === "plan") {
        const { source_type, scannable_files, scannable_bytes } = await client.plan(source, undefined, signal, access);
        return { source_type, scannable_files, scannable_bytes };
      }
      const name = field(body.name, 128);
      await client.add(source, name, undefined, signal, undefined, access);
      return { ok: true };
    }
    case "update":
    case "remove": {
      const id = field(body.id, 128);
      if (body.action === "remove" && body.confirm !== true) throw new KnowledgeError("invalid");
      // The daemon also accepts names. Refuse stale IDs before mutating anything.
      const base = (await client.list(signal)).find((item) => item.id === id);
      if (!base) throw new KnowledgeError("gone");
      const mirror = await findMirror(client.profile?.storageDir, base.source_path, id);
      if (body.action === "remove") {
        if (!await client.remove(id, signal)) throw new KnowledgeError("gone");
        if (mirror) await rm(mirror.root, { recursive: true, force: true });
      } else if (mirror) {
        checkOriginal(mirror);
        if (mirror.vision && !vision && body.disableVision !== true) throw new KnowledgeError("preview");
        const { files } = await scanSource(mirror.original, client.profile.storageDir, signal, vision);
        if (state) state.total = files.filter(f => canConvert(f.path, vision ?? "")).length;
        const render = vision && state ? converter(mirror.root, vision, await modelReader(vision, signal), state, signal) : undefined;
        await synchronize({ ...mirror, vision }, files, signal, () =>
          client.update(id, undefined, signal, { allowedRoots: [mirror.content], allowNetwork: false }), render);
        if (mirror.vision !== vision) await changeVision(mirror, id, vision);
      } else {
        if (vision || !base.source_path || base.source_type === "text") throw new KnowledgeError("invalid");
        const access = await sourceAccess(base.source_path, base.source_type);
        await client.update(id, undefined, signal, access);
      }
      return { ok: true };
    }
    default:
      throw new KnowledgeError("invalid");
  }
}
