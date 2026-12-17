import { resolve } from "node:path";

export const HTML_REDIRECT = "Pi handles local HTML in the workspace according to user settings. Do not retry with another launcher. Include the file link and draw the chart directly in your reply using a fenced svg block.";

// Match from a shell command boundary to the end. A report generator may
// contain a whole Python heredoc, so never split and rejoin its source.
const LAUNCH = /(?:^|&&|;|\r?\n)[ \t]*(?:cmd(?:\.exe)?\s+\/{1,2}c\s+)?(?:start(?:\s+"")?|start-process(?:\s+-filepath)?|invoke-item|ii|explorer(?:\.exe)?|open|xdg-open|(?:chrome|msedge|firefox)(?:\.exe)?)\s+(?:"([^"\r\n]+\.html?)"|'([^'\r\n]+\.html?)'|([^\s"';&|]+\.html?))[ \t]*(?:(?:&&|;|\r?\n)\s*echo\s+[\w ."'!-]+)?;?$/i;
const CD = /^\s*cd\s+(?:\/d\s+)?(?:"([^"]+)"|'([^']+)'|([^\s"';&]+))\s*(?=&&|;|\r?\n|$)/i;

// For embedded launchers we cannot safely separate from the script, ask the
// model to retry the file generation alone. File I/O such as open(..., "w")
// and HTML's own JavaScript do not launch a desktop browser.
export function hasEmbeddedHtmlLaunch(command: string): boolean {
  if (!/\.html?\b/i.test(command)) return false;
  return /(?:^|&&|;|\n)[ \t]*(?:(?:cmd(?:\.exe)?\s+\/{1,2}c\s+)?start(?:-process)?|invoke-item|explorer(?:\.exe)?|xdg-open|open|(?:chrome|msedge|firefox)(?:\.exe)?)\s+(?!["']?https?:\/\/)[^\r\n;&|]*(?:\.html?\b|\$\w+|%\w+%)/i.test(command)
    || /(?:^|;|\n)[ \t]*(?:webbrowser\.open(?:_new(?:_tab)?)?|os\.startfile)\s*\(\s*(?!["']https?:\/\/)/i.test(command);
}

export function workspaceHtmlLaunch(tool: string, input: Record<string, unknown>, cwd: string) {
  if (tool !== "bash" && tool !== "powershell") return null;
  if (typeof input.command !== "string" || !/\.html?\b/i.test(input.command)) return null;
  const command = input.command.trimEnd();
  const match = LAUNCH.exec(command);
  if (!match) return null;
  const prefix = command.slice(0, match.index).trimEnd();
  const cd = CD.exec(prefix);
  const path = match[1] ?? match[2] ?? match[3];
  const dir = cd ? cd[1] ?? cd[2] ?? cd[3] : cwd;
  if ([path, dir].some((value) => /^(?:[a-z][\w+.-]+:|[\\/]{2})|[$%]|[\r\n]/i.test(value.replace(/^[a-z]:[\\/]/i, "")))) return null;
  return {
    path: resolve(cwd, dir, path),
    // A bare launcher (with or without cd) has no work left to execute.
    remaining: cd?.[0] === prefix ? "" : prefix,
  };
}
