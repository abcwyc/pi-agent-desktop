/** Small documents built in memory, for the document tests and scripts/verify-packaged-documents.mjs. */

import JSZip from "jszip";

/** Text drawn with a font that is not embedded; `hex` is the text in the map's own encoding. */
export const CJK_PDF_SAMPLES = [
  { name: "UniGB-UCS2-H", ordering: "GB1", hex: "7b2c4e097ae07ed38bbaff1a652f51fa67009ad8", text: "第三章结论：支出最高" },
  { name: "GBK-EUC-H", ordering: "GB1", hex: "b5dac8fdd5c2bde1c2dba3bad6a7b3f6d7eeb8df", text: "第三章结论：支出最高" },
  // Glyph numbers only: readable only through Adobe-GB1-UCS2.
  { name: "Identity-H", ordering: "GB1", hex: "11cf", text: "中" },
  { name: "ETen-B5-H", ordering: "CNS1", hex: "b5b2bdd7a4e4a558b3ccb0aa", text: "結論支出最高" },
];

export function samplePdf({ name, ordering, hex }) {
  const content = `BT /F1 20 Tf 60 760 Td <${hex}> Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    `<< /Type /Font /Subtype /Type0 /BaseFont /Sample /Encoding /${name} /DescendantFonts [6 0 R] >>`,
    `<< /Type /Font /Subtype /CIDFontType0 /BaseFont /Sample /CIDSystemInfo << /Registry (Adobe) /Ordering (${ordering}) /Supplement 4 >> /DW 1000 /FontDescriptor 7 0 R >>`,
    "<< /Type /FontDescriptor /FontName /Sample /Flags 6 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 80 >>",
  ];
  let pdf = "%PDF-1.5\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

async function zip(parts) {
  const archive = new JSZip();
  for (const [name, content] of Object.entries(parts)) archive.file(name, content);
  return archive.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const OFFICE = "http://schemas.openxmlformats.org";

export function sampleDocx(paragraphs) {
  return zip({
    "[Content_Types].xml": `${HEAD}<Types xmlns="${OFFICE}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    "_rels/.rels": `${HEAD}<Relationships xmlns="${OFFICE}/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/document.xml": `${HEAD}<w:document xmlns:w="${OFFICE}/wordprocessingml/2006/main"><w:body>${paragraphs.map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`,
  });
}

/** `sheets`: `{ name, xml, state? }`, where `xml` is the content of `<sheetData>`. */
export function sampleXlsx(sheets, { sharedStrings, cellFormats = [], numFmts = "", workbookPr = "", extra = {} } = {}) {
  return zip({
    "xl/workbook.xml": `${HEAD}<workbook xmlns="${OFFICE}/spreadsheetml/2006/main" xmlns:r="${OFFICE}/officeDocument/2006/relationships"><workbookPr ${workbookPr}/><sheets>${sheets.map((sheet, index) => `<sheet name="${sheet.name}" sheetId="${index + 1}" ${sheet.state ? `state="${sheet.state}"` : ""} r:id="rId${index + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${HEAD}<Relationships xmlns="${OFFICE}/package/2006/relationships">${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Target="worksheets/sheet${index + 1}.xml"/>`).join("")}</Relationships>`,
    "xl/styles.xml": `${HEAD}<styleSheet xmlns="${OFFICE}/spreadsheetml/2006/main"><numFmts>${numFmts}</numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs>${[0, ...cellFormats].map((id) => `<xf numFmtId="${id}"/>`).join("")}</cellXfs></styleSheet>`,
    ...(sharedStrings ? { "xl/sharedStrings.xml": `${HEAD}<sst>${sharedStrings}</sst>` } : {}),
    ...Object.fromEntries(sheets.map((sheet, index) => [`xl/worksheets/sheet${index + 1}.xml`, `${HEAD}<worksheet><sheetData>${sheet.xml}</sheetData></worksheet>`])),
    ...extra,
  });
}
