export interface ReportLegendRow {
  color?: string;
  label: string;
  value?: string;
  total: boolean;
}

export interface ReportGraphic {
  code: string;
  legend: ReportLegendRow[];
}

const legendSelector = ".legend, .chart-legend, .pie-legend, [data-legend], #legend";

function legendRow(row: Element): ReportLegendRow[] {
  const marker = [row, ...row.querySelectorAll("[style], [fill], [bgcolor]")].find((node) =>
    (node as HTMLElement).style?.backgroundColor || node.hasAttribute("fill") || node.hasAttribute("bgcolor"));
  const swatch = marker && ((marker as HTMLElement).style?.backgroundColor || marker.getAttribute("fill") || marker.getAttribute("bgcolor"));
  // Take only a literal color. Never copy a report's styles, handlers or markup.
  const color = swatch && CSS.supports("color", swatch) && !/var\(|url\(/i.test(swatch) ? swatch : undefined;
  const fields = [...row.childNodes].map((node) =>
    node.nodeType === Node.TEXT_NODE || node.nodeType === Node.ELEMENT_NODE ? node.textContent?.trim() : ""
  ).filter(Boolean);
  if (!fields.length) return [];
  return [{ color, label: fields[0]!, value: fields.slice(1).join(" "), total: row.matches(".total, .summary, tfoot tr") }];
}

// Fenced copies often omit report-only classes and titles and add width/height.
// Match the actual marks instead, so a different report cannot label the chart.
function marks(svg: Element) {
  return JSON.stringify([...svg.querySelectorAll("path, circle, rect, polyline, polygon, line, ellipse")].map((shape) => [
    shape.localName,
    ...["d", "points", "x", "y", "width", "height", "cx", "cy", "r", "rx", "ry", "x1", "x2", "y1", "y2", "transform", "fill", "stroke"]
      .map((key) => shape.getAttribute(key)?.trim().replace(/\s+/g, " ")),
  ]));
}

export function extractReportGraphic(html: string, matchCode?: string): ReportGraphic | null {
  // Template contents stay inert, including remote images. No report node is
  // ever attached to the document, even temporarily.
  const template = document.createElement("template");
  template.innerHTML = html;
  const root = template.content;
  for (const node of root.querySelectorAll("script, style, iframe, object, embed, noscript, [hidden]")) node.remove();
  const charts = [...root.querySelectorAll("svg[viewBox]")].filter((node) =>
    !node.closest(legendSelector) && !node.querySelector("foreignObject") && node.querySelector("path, circle, rect, polyline"));
  let svg = charts[0];
  if (matchCode !== undefined) {
    const copy = document.createElement("template");
    copy.innerHTML = matchCode;
    const inline = copy.content.querySelector("svg");
    if (!inline || inline.querySelector(legendSelector)) return null;
    const signature = marks(inline);
    const matches = charts.filter((chart) => marks(chart) === signature);
    if (matches.length !== 1) return null;
    svg = matches[0];
  }
  if (!svg) return null;
  const code = new XMLSerializer().serializeToString(svg);
  if (svg.querySelector(legendSelector)) return { code, legend: [] };

  // Walk out from the figure, stopping before another chart's legend could
  // be mistaken for its own.
  for (let parent: ParentNode | null = svg.parentNode; parent; parent = parent.parentNode) {
    if (charts.some((other) => other !== svg && parent.contains(other))) break;
    const legend = parent.querySelector(legendSelector);
    if (!legend) continue;
    const items = legend.querySelectorAll("li, tr, .lg, .legend-item, .legend-row, .total, .summary");
    const rows = items.length ? items : legend.children;
    return { code, legend: [...rows].flatMap(legendRow) };
  }
  return { code, legend: [] };
}
