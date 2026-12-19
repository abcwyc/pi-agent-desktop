import { realpath, stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { isChatWorkspacePath } from "./chat-workspace";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "./file-access";
import { samePath } from "./paths";

// Both social bridges run project tools. Never accept a chat directory or an
// arbitrary descendant of a readable root as a project selection.
export async function connectionProject(root: string) {
  if (!isAbsolute(root)) return null;
  const cwd = resolve(root);
  const roots = await getAllowedFileRoots();
  if (![...roots].some(item => samePath(item, cwd)) || !isExistingFilePathAllowed(cwd, roots)
    || isChatWorkspacePath(cwd) || isChatWorkspacePath(await realpath(cwd)) || !(await stat(cwd)).isDirectory()) return null;
  return cwd;
}
