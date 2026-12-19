import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { KnowledgeError, type Mirror } from "./knowledge-copy";
import { canConvert, LOCAL_TEXT } from "./knowledge-formats";

interface Figure {
  token: string;
  label: string;
  start: number;
  end: number;
  excerpt: string;
}
const hash = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const mapFile = (root: string, path: string, output: Buffer) =>
  join(root, hash(path.replaceAll("\\", "/") + "\0" + hash(output)) + ".figures.json");
const limit = 1024 * 1024;

// The map belongs to the exact Markdown generation. An interrupted sync cannot
// cause the live index to point at a different document's illustrations.
export function documentFigures(root: string, path: string) {
  const prefix = randomUUID();
  const slots: string[] = [];
  return {
    async mark(bytes: Buffer, text: string) {
      try {
        const { default: sharp } = await import("sharp");
        const jpeg = await sharp(bytes, { limitInputPixels: 48_000_000 }).rotate()
          .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
          .flatten({ background: "white" }).jpeg({ quality: 85 }).toBuffer();
        if (jpeg.length > limit) return text;
        const token = hash(jpeg);
        await writeFile(join(root, token + ".jpg"), jpeg, { flag: "wx", mode: 0o600 })
          .catch(e => { if (e.code !== "EEXIST") throw e; });
        slots.push(token);
        return prefix + (slots.length - 1) + ":" + text + prefix + "end:";
      } catch {
        // A missing thumbnail must not discard an otherwise valid extraction.
        return text;
      }
    },
    async finish(markdown: string) {
      const figures: Figure[] = [];
      let heading = "";
      const lines = markdown.split("\n");
      const marker = new RegExp(prefix + "(\\d+|end):", "g");
      for (const [i, line] of lines.entries()) {
        if (/^## (第 \d+ 页|幻灯片 \d+)$/.test(line)) heading = line.slice(3);
        const label = lines[i - 1]?.match(/^> (截图 \d+) · .*?（模型解读）$/)?.[1];
        lines[i] = line.replace(marker, (_, index) => {
          if (index === "end") {
            const last = figures.at(-1);
            if (last) {
              last.end = i + 1;
              last.excerpt = lines.slice(last.start - 1, last.end).join(" ").replaceAll(marker, "").slice(0, 800);
            }
          } else {
            figures.push({ token: slots[Number(index)], label: label || heading, start: Math.max(1, i), end: i + 1, excerpt: "" });
          }
          return "";
        });
      }
      const output = Buffer.from(lines.join("\n"));
      if (output.length > 10 * 1024 * 1024) throw new KnowledgeError("document");
      if (figures.length) {
        const temp = join(root, randomUUID() + ".tmp");
        await writeFile(temp, JSON.stringify(figures), { flag: "wx", mode: 0o600 });
        await rename(temp, mapFile(root, path, output));
      }
      return output;
    },
  };
}

async function currentFigures(mirror: Mirror, path: string) {
  if (!mirror.vision || mirror.vision === LOCAL_TEXT || !canConvert(path, mirror.vision) ||
      path.split(/[\\/]/).some(part => !part || part === "." || part === ".." || /[:\0]/.test(part))) return [];
  const md = join(mirror.content, path + ".md");
  if (await realpath(md) !== md || (await lstat(md)).size > 10 * 1024 * 1024) return [];
  const map = mapFile(mirror.root, path, await readFile(md));
  if (await realpath(map) !== map) return [];
  return JSON.parse(await readFile(map, "utf8")) as Figure[];
}

export async function matchingFigures(mirror: Mirror, hit: { file_path: string; start_line: number; end_line: number; snippet: string }, query: string) {
  if (!hit.file_path.endsWith(".md")) return [];
  const path = hit.file_path.slice(0, -3);
  const figures = await currentFigures(mirror, path).catch(() => []);
  // Adaptive context can span several screenshots. Prefer the description
  // overlapping the actual query and snippet over the first image on the page.
  const pairs = (value: string) => {
    const chars = value.toLowerCase().replace(/\s/g, "").slice(0, 800);
    return new Set(Array.from({ length: Math.max(0, chars.length - 1) }, (_, i) => chars.slice(i, i + 2)));
  };
  const question = pairs(query);
  const snippet = pairs(hit.snippet);
  return figures.filter(f => f.start <= hit.end_line && f.end >= hit.start_line)
    .map(f => ({ ...f, score: [...pairs(f.excerpt ?? "")].reduce((n, pair) =>
      n + (question.has(pair) ? 4 : 0) + (snippet.has(pair) ? 1 : 0), 0) }))
    .sort((a, b) => b.score - a.score)
    .map(({ token, label }) => ({ token, label, path }));
}

export async function figureData(mirror: Mirror, path: string, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token) ||
      !(await currentFigures(mirror, path).catch(() => [])).some(f => f.token === token)) throw new KnowledgeError("gone");
  const file = join(mirror.root, token + ".jpg");
  if (await realpath(file) !== file || (await lstat(file)).size > limit) throw new KnowledgeError("gone");
  const bytes = await readFile(file);
  if (hash(bytes) !== token) throw new KnowledgeError("gone");
  return bytes.toString("base64");
}
