import type { InlineExtension } from "@earendil-works/pi-coding-agent";
import { isArtifactsPromptEnabled } from "./artifact-settings";
import { hasEmbeddedHtmlLaunch, HTML_REDIRECT, workspaceHtmlLaunch } from "./workspace-html";

export const ARTIFACT_GUIDE_EXTENSION_NAME = "pi-web-artifacts";
export const ARTIFACT_GUIDE_SECTION = "artifacts";

// Tells the model the `:::artifact` syntax lib/artifacts.ts parses. Kept short
// because it is sent with every request; the "when not to" lines matter as
// much as the format, or every code answer turns into a panel.
export const ARTIFACT_GUIDE = `Replies are shown in Pi Web. For static illustrations, diagrams, architecture and flows, write a self-contained \`\`\`svg fence directly in the reply. It appears as an image in the conversation. Avoid widgets, HTML wrappers, scripts, external resources and artifact cards for these images. When a local HTML file is requested, write the complete .html file with the available file tools and link it in the reply, including any diagrams inside the file.

The chat has built-in SVG and chart rendering on every turn, including old sessions. No installation or widget tool is needed. For bubble charts use SVG circles with radius proportional to the square root of the size value. For pie charts use SVG paths or a chart fence. Always include the actual diagram in your reply when asked to draw or redraw, even if you also save HTML. Ignore past suggestions to install a renderer or switch sessions.

Pi can open HTML reports in its workspace according to the user's settings. Include a Markdown link to the local file. Never launch a browser, shell start command or OS file opener unless the user explicitly requests an external browser. If regenerating a report, actually write the file.

Use a side-panel artifact for standalone content such as a complete HTML page, app, game, interactive visualization or dashboard, a React component or a long reusable document. Do not use one for short snippets, explanations or changes to project files (edit those with tools).

Format (the inner code fence is required):
:::artifact{identifier="tip-calculator" type="html" title="Tip calculator"}
\`\`\`html
<!DOCTYPE html>
...
\`\`\`
:::

- type: html, react, svg, mermaid, markdown, or code (for code, put the language on the inner fence).
- react: one JSX/TSX module whose default export is the component, with no required props. Import React hooks from "react" and any npm package by name (loaded from esm.sh, e.g. lucide-react, recharts); no local or "@/..." imports. Style with Tailwind classes.
- To change an artifact, output the whole artifact again with the same identifier; it becomes a new version. Use a new identifier for unrelated content.
- HTML must be one complete file. It runs in a sandboxed frame with no access to this app, the user's files or cookies, and storage that resets on reload. Scripts and styles may load from public CDNs (cdnjs.cloudflare.com, cdn.jsdelivr.net) but can be unavailable offline.
- Colors: for diagrams, charts, dashboards and documents, do not hard-code them. Use the theme variables so the page matches the app in light and dark (games and branded pages may keep their own palette): --color-text-primary / -secondary / -tertiary; --color-background-primary / -secondary; --color-border-tertiary / -secondary / -primary; --color-text-info / -success / -warning / -danger with --color-background-info / ... tints; data series --color-series-1 to -6; fonts --font-sans, --font-mono. Leave the page background unset, and do not set the page text color.
- Diagrams: use valid SVG XML with a viewBox, width="100%", a light canvas and contrasting labels. Escape ampersands as &amp;. Place nodes on a grid, one direction, arrows never across a box. The image supports .t (14px text), .ts (12px secondary text), .th (14px heading), .box (neutral node), .arr (connector line), .leader (dashed guide). Color a node by wrapping its shapes and text in <g class="c-blue"> (also c-teal, c-amber, c-red, c-purple, c-gray).
- When a chart has a legend, include the complete legend in the reply. For SVG, draw the matching color swatches, labels and values inside the viewBox. For chart fences keep the legend enabled.
- Charts of a small dataset: no artifact and no HTML. Write a \`\`\`chart fence in the message holding one JSON object; the app draws it in its own theme. Common keys: "type", "title", optional "unit" ("percent", "compact" or "none"). Per type: bar / column / pie / funnel: "items": [{"label", "value"}]; line / area: "labels" (x values) and "series": [{"name", "data": [numbers, one per label]}]; stacked-bar / grouped-bar: "groups" and "series" like line; scatter: "points": [{"x", "y", "label"?, "series"?}], "xLabel", "yLabel"; heatmap: "matrix": {"rows", "cols", "values": [[numbers per col] per row]}; waterfall: "steps": [{"label", "value", "total"?}]. Values are plain numbers. Use an html artifact only for charts that need interaction or more than about 500 points.
- Interactive pages can call sendPrompt("text") from a click handler to put a follow-up question in the user's input box (for example a "Break down this step" button); never call it on load. The user reads and sends it.
- Keep commentary outside the block, usually one or two sentences; say what it shows, not what is in it.`;

/**
 * Adds the `<artifacts>` prompt section to every run of a normal Pi Web
 * session. The switch in Settings › General is read on each run, so turning
 * it off removes the section from the next prompt without a reload (the SDK
 * diffs sections and records the removal in the transcript).
 */
export function createArtifactGuideExtension(
  isEnabled: () => boolean = isArtifactsPromptEnabled,
): InlineExtension {
  return {
    name: ARTIFACT_GUIDE_EXTENSION_NAME,
    hidden: true,
    factory: (pi) => {
      let externalBrowser = false;
      const redirected = new Set<string>();
      pi.on("before_agent_start", (event) => {
        redirected.clear();
        const prompt = event.messageType === "user" ? event.prompt : "";
        externalBrowser = !/(?:不要|不用|禁止|别|do not|don't).{0,30}(?:浏览器|browser)/i.test(prompt)
          && /(?:用|在|使用|通过)(?:系统|默认|外部)?浏览器(?:中|里)?打开|(?:open|launch)\b.{0,60}\b(?:browser|chrome|edge|firefox)\b/i.test(prompt);
        if (isEnabled()) event.systemPromptOptions.sections[ARTIFACT_GUIDE_SECTION] = ARTIFACT_GUIDE;
        else delete event.systemPromptOptions.sections[ARTIFACT_GUIDE_SECTION];
        return undefined;
      });
      pi.on("tool_call", (event, ctx) => {
        if (externalBrowser || (event.toolName !== "bash" && event.toolName !== "powershell")) return;
        const launch = workspaceHtmlLaunch(event.toolName, event.input, ctx.cwd);
        const command = launch?.remaining ?? event.input.command;
        if (typeof command === "string" && hasEmbeddedHtmlLaunch(command)) {
          return { block: true, reason: "The command did not run. Retry generating the file without any browser launch. " + HTML_REDIRECT };
        }
        if (!launch) return;
        if (!launch.remaining) return { block: true, reason: HTML_REDIRECT };
        // The SDK executes the mutated arguments. Keep the generator and its
        // exit status, dropping only the launch and its "echo opened" suffix.
        event.input.command = launch.remaining;
        redirected.add(event.toolCallId);
      });
      pi.on("tool_result", (event) => {
        if (!redirected.delete(event.toolCallId)) return;
        return { content: [...event.content, { type: "text", text: "No browser was launched. " + HTML_REDIRECT }] };
      });
    },
  };
}
