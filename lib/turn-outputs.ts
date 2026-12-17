import { stat } from "node:fs/promises";
import { normalize } from "node:path";
import { createRepoCheck, resolveFileOpPath } from "./artifact-index";
import { readFileRoleOverrides } from "./artifact-file-roles";
import { normalizeSandboxFileHref, resolveLocalFilePath } from "./file-links";
import {
  classifyFileOutput, extractFileMentions, isDeliverablePath, isHiddenOutputPath,
  isInAppOrTempFolder, isInDotFolder,
} from "./file-output-role";
import { extractTurnWrittenFiles } from "./turn-written-files";
import { isEditToolName, isWriteToolName } from "./tool-names";
import type { AgentMessage, ToolResultMessage } from "./types";
import { userHome } from "./user-home";

/** Only the latest user turn on the active branch, in workspace tab order. */
export async function turnOutputs(messages: AgentMessage[], cwd: string) {
  const start = messages.findLastIndex((message) => message.role === "user");
  if (start < 0 || !cwd) return [];
  const turn = messages.slice(start);
  const results = new Map<string, ToolResultMessage>();
  const requested = new Set<string>();
  const mentioned = new Set<string>();
  for (const message of turn) {
    if (message.role === "toolResult") results.set(message.toolCallId, message);
    if (message.role !== "user" && message.role !== "assistant") continue;
    const paths = message.role === "user" ? requested : mentioned;
    const blocks = typeof message.content === "string" ? [{ type: "text", text: message.content }] as const : message.content;
    for (const block of blocks) {
      if (block.type !== "text") continue;
      for (const raw of extractFileMentions(block.text)) {
        const path = normalizeSandboxFileHref(raw);
        if (path) paths.add(normalize(resolveFileOpPath(path, cwd)));
      }
    }
  }
  const calls = turn.flatMap((message) => message.role === "assistant" ? message.content : []);
  const written = new Set(extractTurnWrittenFiles(calls, results, cwd).map(({ filePath }) => normalize(filePath)));
  if (!written.size && !mentioned.size) return [];
  // A mention must not turn an interrupted or failed write into a successful one.
  const attempted = new Set<string>();
  const replaced = new Set<string>();
  for (const call of calls) {
    if (call.type !== "toolCall" || !(isWriteToolName(call.toolName) || isEditToolName(call.toolName))) continue;
    const raw = call.input.file_path ?? call.input.path;
    if (typeof raw !== "string") continue;
    const path = normalize(resolveFileOpPath(raw, cwd));
    attempted.add(path);
    const result = results.get(call.toolCallId);
    if (result && !result.isError && isWriteToolName(call.toolName)) replaced.add(path);
  }
  const home = userHome();
  const overrides = readFileRoleOverrides();
  const inRepo = createRepoCheck();
  const outputs: string[] = [];
  for (const path of new Set([...written, ...mentioned])) {
    if (/^[\\/]{2}/.test(path) || isHiddenOutputPath(path) || !isDeliverablePath(path)) continue;
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) continue;
    // A command may have produced a linked document. A link to an older
    // document alone must never reopen it on a follow-up question.
    const born = info.birthtimeMs > 0 ? info.birthtimeMs : info.mtimeMs;
    const created = replaced.has(path) || (born >= (turn[0].timestamp ?? Infinity) && born <= Date.now());
    if (!written.has(path) && (attempted.has(path) || !created)) continue;
    const { role } = classifyFileOutput({
      path, created, userMentioned: requested.has(path), assistantMentioned: mentioned.has(path),
      inRepo: inRepo(path), inDotFolder: isInDotFolder(path, cwd, home),
      inAppOrTempFolder: isInAppOrTempFolder(path, home), override: overrides.get(path),
    });
    const localPath = resolveLocalFilePath(path, cwd);
    if (role === "output" && localPath) outputs.push(localPath);
  }
  return outputs;
}
