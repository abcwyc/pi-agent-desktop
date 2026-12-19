import { extname, posix } from "node:path";
import { KnowledgeError } from "./knowledge-copy";
import { imagePath } from "./knowledge-formats";

type ReadImage = (bytes: Buffer, mime: string) => Promise<string>;
const maxOutput = 10 * 1024 * 1024;

async function picture(bytes: Buffer, read: ReadImage) {
  const { default: sharp } = await import("sharp");
  const input = sharp(bytes, { limitInputPixels: 48_000_000 });
  const { format } = await input.metadata();
  if (!["png", "jpeg", "webp", "gif", "tiff"].includes(format)) throw new KnowledgeError("document");
  const jpg = await input.rotate().resize(2048, 2048, { fit: "inside", withoutEnlargement: true })
    .flatten({ background: "white" }).jpeg({ quality: 92 }).toBuffer();
  return read(jpg, "image/jpeg");
}

async function pdf(bytes: Buffer, signal: AbortSignal, read?: ReadImage) {
  const { PDFiumLibrary } = await import("@hyzyla/pdfium/inline");
  const library = await PDFiumLibrary.init({ disableBase64Warning: true });
  try {
    const doc = await library.loadDocument(bytes);
    let out = "";
    try {
      let n = 0;
      for (const page of doc.pages()) {
        try {
          signal.throwIfAborted();
          const text = page.getText().trim();
          out += "\n## 第 " + (++n) + " 页\n\n" + text + "\n";
          if (read && (!text || Array.from(page.objects()).some(o => o.type === "image" || o.type === "form"))) {
            const { originalWidth, originalHeight } = page.getOriginalSize();
            const longest = Math.max(originalWidth, originalHeight);
            if (!Number.isFinite(longest) || Math.min(originalWidth, originalHeight) <= 0) throw new KnowledgeError("document");
            const { default: sharp } = await import("sharp");
            const rendered = await page.render({
              scale: Math.min(3, 2048 / longest), colorSpace: "RGBA",
              render: ({ data, width, height }) => sharp(data, { raw: { width, height, channels: 4 } }).jpeg({ quality: 92 }).toBuffer(),
            });
            out += "\n页面识别（模型解读）\n" + await read(Buffer.from(rendered.data), "image/jpeg") + "\n";
          }
          if (out.length > maxOutput) throw new KnowledgeError("document");
        } finally { page.close(); }
      }
      return out;
    } finally { doc.destroy(); }
  } finally { library.destroy(); }
}

async function spreadsheet(bytes: Buffer, signal: AbortSignal) {
  const { read, utils } = await import("@e965/xlsx");
  const book = read(bytes, { type: "buffer", cellHTML: false, cellFormula: false });
  let out = "";
  for (const [index, name] of book.SheetNames.entries()) {
    signal.throwIfAborted();
    if (book.Workbook?.Sheets?.[index]?.Hidden) continue;
    const sheet = book.Sheets[name];
    if (!sheet["!ref"]) continue;
    const { s, e } = utils.decode_range(sheet["!ref"]);
    const cols = e.c - s.c + 1;
    if (cols * (e.r - s.r + 1) > 2_000_000) throw new KnowledgeError("document");
    out += "\n## 工作表 · " + name + "\n\n";
    let first = true;
    for (let r = s.r; r <= e.r; r++) {
      const cells = [];
      for (let c = s.c; c <= e.c; c++) {
        const cell = sheet[utils.encode_cell({ r, c })];
        cells.push(cell ? utils.format_cell(cell).replace(/\|/g, "\\|").replace(/\r?\n/g, " ") : "");
      }
      if (!cells.some(Boolean)) continue;
      out += "| " + cells.join(" | ") + " |\n";
      if (first) out += "|" + " --- |".repeat(cols) + "\n";
      first = false;
      if (out.length > maxOutput) throw new KnowledgeError("document");
    }
  }
  return out;
}

// PowerPoint 97–2003 stores UTF-16 TextCharsAtom and compact TextBytesAtom
// inside nested records. Ignore macros, embedded OLE and arbitrary strings.
async function legacySlides(bytes: Buffer) {
  const { CFB } = await import("@e965/xlsx");
  const stream = CFB.find(CFB.read(bytes, { type: "buffer" }), "PowerPoint Document");
  if (!stream?.content) throw new KnowledgeError("document");
  const data = Buffer.from(stream.content);
  const lines: string[] = [];
  function records(start: number, end: number, depth: number) {
    if (depth > 32) throw new KnowledgeError("document");
    for (let i = start; i + 8 <= end;) {
      const type = data.readUInt16LE(i + 2);
      const next = i + 8 + data.readUInt32LE(i + 4);
      if (next > end) throw new KnowledgeError("document");
      if ((data[i] & 15) === 15) records(i + 8, next, depth + 1);
      else if (type === 4000 || type === 4008) {
        lines.push(data.toString(type === 4000 ? "utf16le" : "latin1", i + 8, next).replace(/\r/g, "\n"));
      }
      i = next;
    }
  }
  records(0, data.length, 0);
  return lines.join("\n");
}

async function slides(bytes: Buffer, signal: AbortSignal, read?: ReadImage) {
  const { default: JSZip } = await import("jszip");
  const { DOMParser } = await import("@xmldom/xmldom");
  const zip = await JSZip.loadAsync(bytes);
  async function xml(path: string) {
    const raw = await zip.file(path)?.async("string");
    if (!raw || raw.length > maxOutput || /<!DOCTYPE/i.test(raw)) throw new KnowledgeError("document");
    return new DOMParser().parseFromString(raw, "application/xml");
  }
  async function relations(path: string) {
    const map = new Map<string, string>();
    if (!zip.file(path)) return map;
    for (const item of Array.from((await xml(path)).getElementsByTagNameNS("*", "Relationship"))) {
      if (item.getAttribute("TargetMode") === "External") continue;
      map.set(item.getAttribute("Id") ?? "", item.getAttribute("Target") ?? "");
    }
    return map;
  }
  const ids = (await xml("ppt/presentation.xml")).getElementsByTagNameNS("*", "sldId");
  const targets = await relations("ppt/_rels/presentation.xml.rels");
  let out = "";
  for (const [i, id] of Array.from(ids).entries()) {
    signal.throwIfAborted();
    const target = targets.get(id.getAttribute("r:id") ?? "");
    if (!target) throw new KnowledgeError("document");
    const path = posix.resolve("/ppt", target).slice(1);
    if (!/^ppt\/slides\/[^/]+\.xml$/.test(path)) throw new KnowledgeError("document");
    const slide = await xml(path);
    if (slide.documentElement?.getAttribute("show") === "0") continue;
    out += "\n## 幻灯片 " + (i + 1) + "\n\n";
    const media = await relations("ppt/slides/_rels/" + posix.basename(path) + ".rels");
    for (const node of Array.from(slide.getElementsByTagName("*"))) {
      if (node.localName === "t") out += node.textContent + "\n";
      if (!read || node.localName !== "blip") continue;
      const src = media.get(node.getAttribute("r:embed") ?? "");
      if (!src) continue;
      const file = posix.resolve("/ppt/slides", src).slice(1);
      if (!file.startsWith("ppt/media/") || !imagePath.test(file)) continue;
      const image = await zip.file(file)?.async("nodebuffer");
      if (image) out += "\n图片（模型解读）\n" + await picture(image, read) + "\n";
    }
    if (out.length > maxOutput) throw new KnowledgeError("document");
  }
  return out;
}

export async function extractDocument(path: string, bytes: Buffer, signal: AbortSignal, read?: ReadImage) {
  signal.throwIfAborted();
  switch (extname(path).toLowerCase()) {
    case ".pdf": return pdf(bytes, signal, read);
    case ".xls":
    case ".xlsx": return spreadsheet(bytes, signal);
    case ".ppt": return legacySlides(bytes);
    case ".pptx": return slides(bytes, signal, read);
    case ".doc": {
      const { default: WordExtractor } = await import("word-extractor");
      const word = await new WordExtractor().extract(bytes);
      return [word.getBody(), word.getTextboxes()].join("\n");
    }
    default:
      if (read && imagePath.test(path)) return "图片（模型解读）\n" + await picture(bytes, read);
      throw new KnowledgeError("document");
  }
}
