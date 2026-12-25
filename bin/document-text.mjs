/**
 * Reads the text of one PDF, XLSX or DOCX file. Runs as its own process
 * (lib/document-text.ts starts it), because the file is untrusted: a slow or
 * memory-hungry document must not take the server and every open session with it.
 *
 *   node document-text.mjs <input> <output dir> <display name> <pdf|xlsx|docx>
 *
 * Writes text files into the output directory and prints one JSON line:
 * `{ ok: true, kind, files, ... }` or `{ ok: false, reason }`.
 *
 * It lives in `bin/` because that directory is published to npm as it is; the
 * desktop build copies it (scripts/prepare-desktop.mjs).
 */

import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);

const MAX_OUTPUT_CHARS = 10 * 1024 * 1024;
/** What a zip-based document may inflate to, counted while inflating, whatever its headers claim. */
const MAX_INFLATED_BYTES = 200 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 10_000;
/** pi's `read` cannot show a line longer than 50 KB, so long ones are folded. */
const MAX_LINE_CHARS = 2000;
const MAX_SHEETS = 100;
const MAX_COLUMNS = 16_384;

class DocumentError extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

/** Collects output up to the cap and remembers whether anything was dropped. */
class Output {
  parts = [];
  length = 0;
  truncated = false;
  constructor(budget) {
    this.budget = budget;
  }
  add(text) {
    if (this.truncated) return false;
    const room = this.budget.left;
    if (text.length > room) {
      this.parts.push(text.slice(0, room));
      this.length += room;
      this.budget.left = 0;
      this.truncated = true;
      return false;
    }
    this.parts.push(text);
    this.length += text.length;
    this.budget.left -= text.length;
    return true;
  }
  toString() {
    return this.parts.join("");
  }
}

/**
 * Browsers print some Han characters through Kangxi radical code points (U+2F40 for 支), which
 * look the same but never match a search. Only those blocks: a full NFKC would also rewrite
 * full-width punctuation and digits.
 */
function plainHan(text) {
  return text.replace(/[\u2E80-\u2FDF]/g, (char) => char.normalize("NFKC"));
}

function foldLongLines(text) {
  return text.split("\n").map((line) => {
    if (line.length <= MAX_LINE_CHARS) return line;
    const chars = Array.from(line);
    const rows = [];
    for (let at = 0; at < chars.length; at += MAX_LINE_CHARS) rows.push(chars.slice(at, at + MAX_LINE_CHARS).join(""));
    return rows.join("\n");
  }).join("\n");
}

const cleanText = (text) => foldLongLines(plainHan(text.replace(/\r\n?/g, "\n").replaceAll("\0", "")));

// --- PDF -------------------------------------------------------------------------------

async function readPdf(data, budget) {
  const root = dirname(require.resolve("pdfjs-dist/package.json"));
  const build = join(root, "legacy", "build");
  const { getDocument, GlobalWorkerOptions } = await import(pathToFileURL(join(build, "pdf.min.mjs")).href);
  GlobalWorkerOptions.workerSrc = pathToFileURL(join(build, "pdf.worker.min.mjs")).href;
  const task = getDocument({
    data: new Uint8Array(data),
    // Without the maps a CJK PDF yields empty text and no error.
    cMapUrl: `${join(root, "cmaps").replaceAll("\\", "/")}/`,
    cMapPacked: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  let document;
  try {
    document = await task.promise;
  } catch (error) {
    throw new DocumentError(error?.name === "PasswordException" ? "password" : "damaged");
  }
  const output = new Output(budget);
  let emptyPages = 0;
  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number);
    const { items } = await page.getTextContent();
    const text = cleanText(items.map((item) => `${item.str ?? ""}${item.hasEOL ? "\n" : ""}`).join("")).trim();
    page.cleanup();
    if (!text) emptyPages += 1;
    if (!output.add(`--- page ${number} ---\n${text}\n\n`)) break;
  }
  if (emptyPages === document.numPages) throw new DocumentError("no-text");
  return {
    pages: document.numPages,
    emptyPages,
    truncated: output.truncated,
    texts: [{ suffix: ".txt", text: output.toString() }],
  };
}

// --- Zip containers --------------------------------------------------------------------

async function openZip(data) {
  const JSZip = require("jszip");
  let zip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    // An encrypted Office file is an OLE container, not a zip.
    throw new DocumentError(data.subarray(0, 4).toString("hex") === "d0cf11e0" ? "password" : "damaged");
  }
  if (Object.keys(zip.files).length > MAX_ZIP_ENTRIES) throw new DocumentError("too-large");
  let inflated = 0;
  const bytes = (name) => new Promise((resolve, reject) => {
    const entry = zip.file(name);
    if (!entry) return resolve(null);
    const chunks = [];
    const stream = entry.nodeStream();
    stream.on("data", (chunk) => {
      inflated += chunk.length;
      if (inflated > MAX_INFLATED_BYTES) {
        stream.pause();
        reject(new DocumentError("too-large"));
        return;
      }
      chunks.push(chunk);
    });
    stream.on("error", () => reject(new DocumentError("damaged")));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
  });
  return {
    names: Object.keys(zip.files).filter((name) => !zip.files[name].dir),
    bytes,
    async xml(name) {
      const content = await bytes(name);
      if (!content) return null;
      const text = content.toString("utf8");
      if (/<!DOCTYPE/i.test(text)) throw new DocumentError("damaged");
      return text;
    },
  };
}

// --- XLSX ------------------------------------------------------------------------------

const NAMED_ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function decodeXml(text) {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (whole, hex, decimal, name) => {
    if (name) return NAMED_ENTITIES[name] ?? whole;
    const code = Number.parseInt(hex ?? decimal, hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

/** Excel writes characters XML cannot hold as `_x000D_`. */
const decodeCellText = (text) => decodeXml(text).replace(/_x([0-9a-f]{4})_/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));

/**
 * Walks an XML part without building a tree: a sheet can hold a million cells. `on` gets
 * `(kind, name, attributes-or-text)`; names lose their prefix, since some writers use `x:`.
 */
function walkXml(xml, on) {
  const token = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<(\/?)([\w.:-]+)((?:"[^"]*"|'[^']*'|[^'">])*)>|([^<]+)/g;
  for (const match of xml.matchAll(token)) {
    if (match[5] !== undefined) {
      if (on("text", "", match[5]) === false) return;
      continue;
    }
    if (match[1] !== undefined) {
      if (on("text", "", match[1].replaceAll("&", "&amp;")) === false) return;
      continue;
    }
    if (!match[3]) continue;
    const name = match[3].slice(match[3].lastIndexOf(":") + 1);
    if (match[2]) {
      if (on("close", name, "") === false) return;
      continue;
    }
    const selfClosing = match[4].endsWith("/");
    if (on("open", name, match[4]) === false) return;
    if (selfClosing && on("close", name, "") === false) return;
  }
}

function attribute(attributes, name) {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes);
  return match ? decodeXml(match[1] ?? match[2]) : undefined;
}

function sharedStrings(xml) {
  const strings = [];
  let current = "";
  let inText = false;
  let phonetic = 0;
  if (xml) {
    walkXml(xml, (kind, name, value) => {
      if (kind === "open") {
        if (name === "si") current = "";
        else if (name === "rPh") phonetic += 1;
        else if (name === "t") inText = phonetic === 0;
      } else if (kind === "close") {
        if (name === "si") strings.push(decodeCellText(current));
        else if (name === "rPh") phonetic -= 1;
        else if (name === "t") inText = false;
      } else if (inText) current += value;
    });
  }
  return strings;
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

/** For each cell style: "date", "duration" or null. */
function styleKinds(xml) {
  const custom = new Map();
  const kinds = [];
  let inCellFormats = false;
  if (xml) {
    walkXml(xml, (kind, name, value) => {
      if (kind === "open" && name === "numFmt") {
        const code = (attribute(value, "formatCode") ?? "").replace(/"[^"]*"|\\./g, "");
        const elapsed = /\[(?:h+|m+|s+)\]/i.test(code);
        const plain = code.replace(/\[[^\]]*\]/g, "").split(";")[0];
        custom.set(Number(attribute(value, "numFmtId")), elapsed ? "duration" : /[ymdhs]/i.test(plain) && !/general/i.test(plain) ? "date" : null);
      } else if (name === "cellXfs") {
        inCellFormats = kind === "open";
      } else if (kind === "open" && name === "xf" && inCellFormats) {
        const id = Number(attribute(value, "numFmtId") ?? 0);
        kinds.push(custom.has(id) ? custom.get(id) : id === 46 ? "duration" : BUILTIN_DATE_FORMATS.has(id) ? "date" : null);
      }
    });
  }
  return kinds;
}

const two = (value) => String(value).padStart(2, "0");

function formatDuration(serial) {
  const seconds = Math.round(Math.abs(serial) * 86_400);
  return `${serial < 0 ? "-" : ""}${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
}

function formatDate(serial, date1904) {
  if (serial < 0 || serial > 2_958_466) return null;
  // A value under one day is a time of day.
  if (serial < 1 && !date1904) return formatDuration(serial);
  // Excel counts a 29 February 1900 that never was.
  const days = date1904 ? serial + 1462 : serial < 60 ? serial + 1 : serial;
  const date = new Date(Math.round((days - 25_569) * 86_400) * 1000);
  const day = `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;
  const time = `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}`;
  return time === "00:00:00" ? day : `${day} ${time}`;
}

function columnIndex(reference) {
  let index = 0;
  for (const char of /^[A-Z]+/i.exec(reference)?.[0].toUpperCase() ?? "") index = index * 26 + char.charCodeAt(0) - 64;
  return index - 1;
}

const csvField = (value) => (/[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

function sheetCsv(xml, strings, styles, date1904, output) {
  let row = [];
  let cell = null;
  let field = "";
  let rows = 0;
  let nextColumn = 0;
  let missingFormulas = 0;
  let phonetic = 0;

  const cellValue = () => {
    const { type, style, value, formula, inline } = cell;
    if (type === "inlineStr") return decodeCellText(inline);
    if (value === null) {
      if (formula === null) return "";
      missingFormulas += 1;
      return formula ? `=${decodeXml(formula)}` : "=?";
    }
    if (type === "s") return strings[Number(value)] ?? "";
    if (type === "b") return value.trim() === "1" ? "TRUE" : "FALSE";
    if (type === "str" || type === "e" || type === "d") return decodeCellText(value);
    const kind = styles[style];
    const number = Number(value);
    if (kind && Number.isFinite(number)) {
      return (kind === "duration" ? formatDuration(number) : formatDate(number, date1904)) ?? value;
    }
    return value.trim();
  };

  walkXml(xml, (kind, name, value) => {
    if (kind === "text") {
      if (!cell || !field || phonetic) return;
      if (field === "v") cell.value = (cell.value ?? "") + value;
      else if (field === "f") cell.formula += value;
      else cell.inline += value;
      return;
    }
    if (kind === "open") {
      if (name === "row") {
        row = [];
        nextColumn = 0;
      } else if (name === "c") {
        const reference = attribute(value, "r");
        const column = reference ? columnIndex(reference) : nextColumn;
        cell = { column, type: attribute(value, "t") ?? "n", style: Number(attribute(value, "s") ?? 0), value: null, formula: null, inline: "" };
        nextColumn = column + 1;
      } else if (name === "rPh") phonetic += 1;
      else if (cell && (name === "v" || name === "f" || name === "t")) {
        field = name;
        if (name === "f") cell.formula = "";
      }
      return;
    }
    if (name === "rPh") phonetic -= 1;
    else if (name === field) field = "";
    else if (name === "c" && cell) {
      const text = plainHan(cellValue());
      if (text && cell.column >= 0 && cell.column < MAX_COLUMNS) {
        while (row.length < cell.column) row.push("");
        row[cell.column] = text;
      }
      cell = null;
      field = "";
    } else if (name === "row") {
      // A formatted but empty sheet can hold a million blank rows.
      if (row.length === 0) return;
      rows += 1;
      if (!output.add(`${row.map((text) => csvField(text ?? "")).join(",")}\n`)) return false;
    } else if (name === "sheetData") return false;
  });
  return { rows, missingFormulas };
}

function resolveTarget(target) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = ["xl"];
  for (const part of target.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== ".") parts.push(part);
  }
  return parts.join("/");
}

/** A sheet name as part of a file name. */
function sheetFileName(name) {
  let short = "";
  for (const char of name.normalize("NFC").replace(/[\x00-\x1f<>:"/\\|?*;[\]]+/g, "_").replace(/^[. ]+|[. ]+$/g, "")) {
    if (Buffer.byteLength(short + char) > 60) break;
    short += char;
  }
  return short || "sheet";
}

async function readXlsx(data, budget) {
  const zip = await openZip(data);
  const workbook = await zip.xml("xl/workbook.xml");
  if (!workbook) throw new DocumentError("damaged");
  const targets = new Map();
  walkXml(await zip.xml("xl/_rels/workbook.xml.rels") ?? "", (kind, name, value) => {
    if (kind === "open" && name === "Relationship") targets.set(attribute(value, "Id"), attribute(value, "Target") ?? "");
  });
  const sheets = [];
  let date1904 = false;
  walkXml(workbook, (kind, name, value) => {
    if (kind !== "open") return;
    if (name === "workbookPr") date1904 = /^(1|true)$/.test(attribute(value, "date1904") ?? "");
    if (name === "sheet") {
      sheets.push({
        name: attribute(value, "name") ?? `Sheet${sheets.length + 1}`,
        hidden: (attribute(value, "state") ?? "visible") !== "visible",
        target: targets.get(attribute(value, "[\\w]+:id")),
      });
    }
  });
  const strings = sharedStrings(await zip.xml("xl/sharedStrings.xml"));
  const styles = styleKinds(await zip.xml("xl/styles.xml"));

  const texts = [];
  let missingFormulas = 0;
  let truncated = sheets.length > MAX_SHEETS;
  let anyRows = false;
  for (const [index, sheet] of sheets.slice(0, MAX_SHEETS).entries()) {
    const path = sheet.target ? resolveTarget(sheet.target) : "";
    // A chart sheet has no cells.
    if (!path.includes("worksheets/")) continue;
    const xml = await zip.xml(path);
    if (xml === null) continue;
    const output = new Output(budget);
    const result = sheetCsv(xml, strings, styles, date1904, output);
    anyRows ||= result.rows > 0;
    missingFormulas += result.missingFormulas;
    truncated ||= output.truncated;
    texts.push({
      suffix: `.${index + 1}-${sheetFileName(sheet.name)}.csv`,
      text: output.toString(),
      sheet: sheet.name,
      rows: result.rows,
      ...(sheet.hidden ? { hidden: true } : {}),
    });
  }
  if (!anyRows) throw new DocumentError("no-text");
  return { sheets: texts.length, missingFormulas, truncated, texts };
}

// --- DOCX ------------------------------------------------------------------------------

async function readDocx(data, budget) {
  // mammoth inflates without a limit of its own, so measure first.
  const zip = await openZip(data);
  if (!zip.names.includes("word/document.xml")) throw new DocumentError("damaged");
  for (const name of zip.names) {
    if (name.endsWith(".xml") || name.endsWith(".rels")) await zip.xml(name);
    else await zip.bytes(name);
  }
  const mammoth = require("mammoth");
  let value;
  try {
    ({ value } = await mammoth.extractRawText({ buffer: data }));
  } catch {
    throw new DocumentError("damaged");
  }
  const text = cleanText(value).trim();
  if (!text) throw new DocumentError("no-text");
  const output = new Output(budget);
  output.add(`${text}\n`);
  return { truncated: output.truncated, texts: [{ suffix: ".txt", text: output.toString() }] };
}

// ---------------------------------------------------------------------------------------

// pdf.js warns that it cannot draw pages without a canvas; only text is read here.
console.warn = () => {};

const [input, outputDir, displayName, kind] = process.argv.slice(2);
const readers = { pdf: readPdf, xlsx: readXlsx, docx: readDocx };

try {
  const data = await readFile(input);
  const { texts, ...details } = await readers[kind](data, { left: MAX_OUTPUT_CHARS });
  const files = [];
  for (const { suffix, text, ...info } of texts) {
    const name = `${displayName}${suffix}`;
    await writeFile(join(outputDir, name), text, { flag: "wx", mode: 0o600 });
    files.push({ name, ...info });
  }
  process.stdout.write(JSON.stringify({ ok: true, kind, ...details, files }));
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, reason: error instanceof DocumentError ? error.reason : "damaged" }));
  if (!(error instanceof DocumentError)) process.stderr.write(String(error?.stack ?? error).slice(0, 4000));
}
// pdf.js can keep handles open; stdout to a pipe is flushed before the callback.
process.stdout.write("", () => process.exit(0));
