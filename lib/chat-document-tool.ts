import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { Type } from "typebox";
import { defineTool, type InlineExtension } from "@earendil-works/pi-coding-agent";
import { keepChatDocument, stageChatDocument } from "./chat-document-store";
import { CHAT_DOCUMENT_MAX_BYTES, chatDocumentBlockText, chatDocumentKind, type ChatDocumentFailure } from "./chat-documents";
import { resolvePiToolPath } from "./pi-tool-path";

export const CHAT_DOCUMENT_EXTENSION_NAME = "pi-web-chat-document";
export const READ_DOCUMENT_TOOL_NAME = "read_document";

const FAILURES: Record<ChatDocumentFailure, string> = {
  "no-text": "it has no readable text; it may be a scan",
  password: "it is protected by a password",
  damaged: "it is damaged, or not really this kind of file",
  "too-large": "it is too large to read here",
  timeout: "it took too long to read",
  failed: "reading it failed",
};

/**
 * `read_document`: the text of a PDF, Excel or Word file, which `read` shows as noise. Same
 * parser and result as an attached document. Which files it may open is the chat policy's
 * decision (`chatFolderToolBlockReason`), the same as for `read`.
 */
export function createChatDocumentExtension(options: { folder: string }): InlineExtension {
  return {
    name: CHAT_DOCUMENT_EXTENSION_NAME,
    hidden: true,
    factory: (pi) => {
      pi.registerTool(defineTool({
        name: READ_DOCUMENT_TOOL_NAME,
        label: "Read document",
        description: "Read the text of a PDF, Excel (.xlsx) or Word (.docx) file. Use this instead of read for these files. A long document returns its beginning and the path of its full text in this chat's folder, to continue with read or grep.",
        promptSnippet: "Read the text of a PDF, Excel or Word file",
        parameters: Type.Object({
          path: Type.String({ description: "Path of the document." }),
        }),
        async execute(_toolCallId, params) {
          const path = resolvePiToolPath(params.path, options.folder, "existing");
          const kind = path && chatDocumentKind({ name: path });
          if (!path || !kind) throw new Error("read_document opens .pdf, .xlsx and .docx files. Use read for text files.");
          const info = await stat(path);
          if (!info.isFile()) throw new Error("Not a file.");
          if (info.size > CHAT_DOCUMENT_MAX_BYTES) {
            throw new Error(`Not read: it is larger than ${CHAT_DOCUMENT_MAX_BYTES / (1024 * 1024)} MB.`);
          }
          const staged = await stageChatDocument(await readFile(path), basename(path), kind);
          if (!staged.ok) throw new Error(`Not read: ${FAILURES[staged.reason]}.`);
          keepChatDocument(options.folder, staged.document.key);
          return { content: [{ type: "text", text: chatDocumentBlockText(staged.document) }], details: undefined };
        },
      }));
    },
  };
}
