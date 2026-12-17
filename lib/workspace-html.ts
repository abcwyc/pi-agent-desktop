import { resolve } from "node:path";

export const HTML_REDIRECT = "Pi handles local HTML in the workspace according to user settings. Do not retry with another launcher. Include the file link and draw the chart directly in your reply using a fenced svg block.";

// Recognize a standalone local document launch, optionally preceded by cd
// and followed by an acknowledgement. Never execute or rewrite shell text.
const LAUNCH = /^(?:cmd(?:\.exe)?\s+\/{1,2}c\s+)?(?:start(?:\s+"")?|start-process(?:\s+-filepath)?|invoke-item|ii|explorer(?:\.exe)?|open|xdg-open|(?:chrome|msedge|firefox)(?:\.exe)?)\s+(?:"([^"]+\.html?)"|'([^']+\.html?)'|([^\s"';&|]+\.html?))$/i;

export function workspaceHtmlLaunch(tool: string, input: Record<string, unknown>, cwd: string): string | null {
  if (tool !== "bash" && tool !== "powershell") return null;
  if (typeof input.command !== "string" || !/\.html?\b/i.test(input.command)) return null;
  const parts = input.command.trim().split(/\s*(?:&&|;|\r?\n)\s*/);
  const cd = /^cd\s+(?:\/d\s+)?(?:"([^"]+)"|'([^']+)'|([^\s"']+))$/i.exec(parts[0]);
  if (cd) parts.shift();
  if (parts.length === 2 && /^echo\s+[\w ."'!-]+$/i.test(parts[1])) parts.pop();
  if (parts.length !== 1) return null;
  const match = LAUNCH.exec(parts[0]);
  if (!match) return null;
  const path = match[1] ?? match[2] ?? match[3];
  const dir = cd ? cd[1] ?? cd[2] ?? cd[3] : cwd;
  if ([path, dir].some((value) => /^(?:[a-z][\w+.-]+:|[\\/]{2})|[$%]|[\r\n]/i.test(value.replace(/^[a-z]:[\\/]/i, "")))) return null;
  return resolve(cwd, dir, path);
}
