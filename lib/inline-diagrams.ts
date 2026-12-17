import type { LoadExtensionsResult } from "@earendil-works/pi-coding-agent";

// pi-generative-ui opens a native window on message_update, before tool
// execution. Exclude its streaming listener together with the launcher. Keep
// unrelated extensions (including ordinary TUI widgets) and CLI installs intact.
export function withoutNativeDiagramWindow(base: LoadExtensionsResult): LoadExtensionsResult {
  const extensions = base.extensions.flatMap((extension) => {
    if (!extension.tools.has("show_widget")) return [extension];
    const source = extension.sourceInfo?.source ?? "";
    if (!/^npm:pi-generative-ui(?:@|$)/i.test(source)
      && !/(?:^|\/)pi-generative-ui\//i.test(extension.path.replaceAll("\\", "/"))) return [extension];
    // Older transcripts instruct the model to consult this tool. Answer with
    // the actual host capabilities, without binding the native window factory.
    const guide = extension.tools.get("visualize_read_me");
    if (!guide) return [];
    const definition = {
      ...guide.definition,
      description: "How to draw inline charts and diagrams in the current chat.",
      promptSnippet: "Built-in SVG and chart fences render directly in this chat.",
      promptGuidelines: [],
      execute: async () => ({
        content: [{ type: "text" as const, text: "本会话已内置图表渲染，无需安装任何组件或切换会话。请在最终回复直接输出完整的 ```svg 代码块（含 viewBox），饼图可用 ```chart JSON，气泡图用 SVG circle。另存 HTML 时附本地文件链接，用户可在工作区打开。不要调用外部窗口或浏览器。" }],
        details: {},
      }),
    };
    return [{ ...extension, handlers: new Map(), tools: new Map([["visualize_read_me", { ...guide, definition }]]) }];
  });
  return { ...base, extensions };
}
