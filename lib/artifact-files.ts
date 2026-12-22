import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { ARTIFACT_TYPES, artifactFileName, type ArtifactType } from "./artifacts.ts";
import { chatDownloadsDir } from "./chat-file-access.ts";
import { wslDistroName } from "./open-in-file-manager.ts";

// An artifact lives only in its conversation's session file. "Open in default
// browser" and "Show in Finder" need a real file, so they save a copy here
// first, never into the project, where it would show up as a change.

export interface ArtifactFileInput {
  sessionId: string;
  identifier: string;
  type: ArtifactType;
  lang: string;
  content: string;
}

const MAX_NAME_ATTEMPTS = 1000;
const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;

export function artifactFilesDir(): string {
  // Ubuntu's default browsers are snaps, which cannot read hidden folders in the home directory.
  return process.platform === "linux" && !wslDistroName()
    ? join(chatDownloadsDir(), "Pi Artifacts")
    : join(getAgentDir(), "pi-web", "artifact-files");
}

/** Checks a request body; null when it does not describe an artifact. */
export function parseArtifactFileInput(value: unknown): ArtifactFileInput | null {
  if (!value || typeof value !== "object") return null;
  const { sessionId, identifier, type, lang, content } = value as Record<string, unknown>;
  if (typeof sessionId !== "string" || !/^[\w-]{1,128}$/.test(sessionId)) return null;
  if (typeof identifier !== "string" || typeof lang !== "string" || typeof content !== "string") return null;
  if (!ARTIFACT_TYPES.includes(type as ArtifactType)) return null;
  return { sessionId, identifier, type: type as ArtifactType, lang, content };
}

/** One path segment made of letters, digits, `-` and `_`, whatever the identifier holds. */
function safeName(identifier: string): string {
  const name = identifier.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  if (!name) return "artifact";
  return WINDOWS_RESERVED_NAME.test(name) ? `${name}-artifact` : name;
}

/**
 * Saves the artifact and returns the file's path. A file that already holds
 * this content is reused; one with other content (an earlier version, or a
 * copy the user edited) is left alone and a numbered name is taken instead.
 */
export async function saveArtifactFile(input: ArtifactFileInput, root = artifactFilesDir()): Promise<string> {
  const directory = join(root, input.sessionId);
  await mkdir(directory, { recursive: true });
  // A page opened from disk has no Content-Type; without a declared charset the
  // browser would guess and garble non-ASCII text. A BOM settles it.
  const content = input.type === "html" && !/charset/i.test(input.content.slice(0, 1024))
    ? `\uFEFF${input.content.replace(/^\uFEFF/, "")}`
    : input.content;
  const bytes = Buffer.from(content, "utf8");
  const name = safeName(input.identifier);
  for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS; attempt += 1) {
    const path = join(directory, artifactFileName(attempt === 1 ? name : `${name}-${attempt}`, input));
    try {
      await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const existing = await readFile(path).catch(() => null);
    if (existing?.equals(bytes)) return path;
  }
  throw new Error(`Too many saved copies of ${name}`);
}
