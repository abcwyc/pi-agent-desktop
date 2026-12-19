import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  sanitizeText,
  sanitizeErrorMessage,
  sanitizeStack,
  sanitizeErrorKind,
  scrubPath,
  isValidUsageName,
} = await jiti.import("./sanitize.ts");

const context = { homes: ["/Users/alice", "C:\\Users\\alice"], appRoot: "/Applications/Pi Agent.app/Contents/Resources/server" };

test("project and document paths never survive, app files keep their tail", () => {
  assert.equal(sanitizeErrorMessage("ENOENT: no such file or directory, open '/Users/alice/work/secret-project/notes.md'", context),
    "ENOENT: no such file or directory, open '<path>'");
  assert.equal(scrubPath("/Users/alice/dev/app/node_modules/next/dist/server/base.js", context), "node_modules/next/dist/server/base.js");
  assert.equal(scrubPath("/Applications/Pi Agent.app/Contents/Resources/server/lib/x.js", context), "<app>/lib/x.js");
  assert.equal(scrubPath("/tmp/build/.next/server/chunks/12.js", context), ".next/server/chunks/12.js");
  assert.equal(sanitizeText("C:\\Users\\alice\\Documents\\plan.docx failed", context), "<path> failed");
  assert.equal(sanitizeText("cannot read ~/Desktop/tax.pdf", context), "cannot read <path>");
  assert.equal(sanitizeText("cwd /home/bob/projects/acme", context), "cwd <path>");
});

test("roots with spaces are matched whole, so nothing after the space leaks", () => {
  const spaced = { homes: ["C:\\Users\\Jane Doe"], appRoot: "/Applications/Pi Agent.app/Contents/Resources/server" };
  assert.equal(
    sanitizeText("at x (/Applications/Pi Agent.app/Contents/Resources/server/.next/server/app.js:1:2)", spaced),
    "at x (.next/server/app.js:1:2)",
  );
  assert.equal(sanitizeText("open C:\\Users\\Jane Doe\\Documents\\Budget 2027.xlsx", spaced), "open <path> <file>");
  assert.ok(!sanitizeText("C:\\Users\\Jane Doe\\AppData\\x", spaced).includes("Doe"));
});

test("bare document names are replaced, code file names are kept", () => {
  assert.equal(sanitizeText("Unexpected token in quarterly report.json", context), "Unexpected token in quarterly <file>");
  assert.equal(sanitizeText("Cannot find module 'react-dom.js'", context), "Cannot find module 'react-dom.js'");
  assert.equal(sanitizeText("JSON.parse failed", context), "JSON.parse failed");
});

test("credentials, emails and URL queries are replaced", () => {
  const out = sanitizeText(
    "401 from https://api.example.com/v1/chat?key=abc123#frag with Authorization: Bearer sk-live-1234567890abcdef for alice@example.com",
    context,
  );
  assert.ok(!out.includes("abc123"), out);
  assert.ok(!out.includes("sk-live"), out);
  assert.ok(!out.includes("alice@example.com"), out);
  assert.match(out, /https:\/\/api\.example\.com\/<path>|https:\/\/api\.example\.com/);
  assert.equal(sanitizeText("token=ghp_abcdefghijklmnopqrstuvwxyz0123", context), "<redacted>");
  assert.equal(sanitizeText("id 0123456789abcdef0123456789abcdef0123", context), "id <redacted>");
});

test("only the first message line is kept, and it is clipped", () => {
  assert.equal(sanitizeErrorMessage("bad input\nthe user's whole prompt", context), "bad input");
  assert.ok(sanitizeErrorMessage("x".repeat(2000), context).length <= 500);
  assert.equal(sanitizeErrorMessage(undefined, context), "");
});

test("a message keeps a public service's host but not one from the user's own network", () => {
  const message = (url) => sanitizeErrorMessage(`fetch failed: ${url}`, context);
  assert.match(message("https://api.anthropic.com/v1/messages"), /https:\/\/api\.anthropic\.com/);
  for (const url of [
    "http://192.168.1.20:11434/api/chat",
    "http://[fd7a:115c:a1e0::9]:8080/x",
    "https://mac.tail1234.ts.net/api",
    "http://nas.local:5000/",
    "http://gitlab.corp/api/v4",
    "http://devbox:3000/",
  ]) {
    const scrubbed = message(url);
    assert.match(scrubbed, /<host>|<url>/, url);
    assert.doesNotMatch(scrubbed, /192\.168|fd7a|tail1234|nas\.local|gitlab|devbox/, url);
  }
});

test("stacks keep frames only, scrub them, and drop page origins", () => {
  const stack = [
    "TypeError: Cannot read properties of undefined (reading 'secret prompt text')",
    "    at render (/Users/alice/app/node_modules/react-dom/cjs/react-dom.js:10:5)",
    "    at load (/Users/alice/projects/client/data.json:1:1)",
    "    at http://my-mac.tailnet.ts.net:30141/_next/static/chunks/app.js:2:3",
    "fn@http://localhost:30141/_next/static/chunks/main.js:4:5",
  ].join("\n");
  const out = sanitizeStack(stack, context);
  assert.ok(!out.includes("secret prompt text"), out);
  assert.ok(!out.includes("tailnet"), out);
  assert.ok(!out.includes("alice"), out);
  assert.match(out, /node_modules\/react-dom\/cjs\/react-dom\.js:10:5/);
  assert.match(out, /_next\/static\/chunks\/app\.js:2:3/);
  assert.match(out, /<path>:1:1/);
  assert.equal(sanitizeStack("no frames here", context), undefined);
});

test("error kinds and usage names are restricted to plain identifiers", () => {
  assert.equal(sanitizeErrorKind("TypeError"), "TypeError");
  assert.equal(sanitizeErrorKind("<script>x</script>"), "scriptxscript");
  assert.equal(sanitizeErrorKind(42), "Error");
  assert.equal(isValidUsageName("cmd.prompt"), true);
  assert.equal(isValidUsageName("page.tasks"), true);
  assert.equal(isValidUsageName("Prompt text"), false);
  assert.equal(isValidUsageName("a.".repeat(40)), false);
  assert.equal(isValidUsageName("/Users/alice"), false);
});

test("an Authorization header loses its credential, not just its scheme", () => {
  for (const header of [
    "Authorization: Basic dXNlcjpodW50ZXIy",
    "authorization=Token abcdefgh12345678",
    "Proxy-Authorization: Basic YWxpY2U6c2VjcmV0",
    "Authorization: Bearer abc.def.ghi",
  ]) {
    const out = sanitizeText(`request failed (${header})`, context);
    assert.ok(!/dXNlcjpodW50ZXIy|abcdefgh12345678|YWxpY2U6c2VjcmV0|abc\.def\.ghi/.test(out), out);
    assert.match(out, /<redacted>/);
  }
  assert.equal(sanitizeText("got Basic dXNlcjpodW50ZXIy back", context), "got <redacted> back");
});

test("short provider keys are redacted", () => {
  for (const key of [
    "AKIAIOSFODNN7EXAMPLE",
    "ASIAQWERTYUIOPASDFGH",
    "hf_abcdefghijklmnopqrstuv",
    "gsk_abcdefghijklmnopqrstuv",
    "xai-abcdefghijklmnopqrstuv",
    "glpat-abcdefghij_klmnopq-rst",
  ]) {
    const out = sanitizeText(`invalid key ${key} rejected`, context);
    assert.equal(out, "invalid key <redacted> rejected", key);
  }
});

test("Windows UNC paths are redacted like other paths", () => {
  assert.equal(sanitizeText("open \\\\fileserver\\finance\\2027\\payroll failed", context), "open <path> failed");
  assert.equal(sanitizeText("EPERM: '\\\\nas\\home$\\alice'", context), "EPERM: '<path>'");
});

test("ordinary text survives the new rules", () => {
  for (const text of [
    "Basic setup failed",
    "Basic authentication is not supported",
    "Authorization required",
    "the shared folder was not found",
    "use a backslash \\ to escape",
    "AKIA prefix is reserved",
  ]) {
    assert.equal(sanitizeText(text, context), text);
  }
});

test("a hydration mismatch keeps where it happened as an outline, never the text or prop values", () => {
  const message = [
    "Hydration failed because the server rendered HTML didn't match the client. As a result this tree will be regenerated on the client. This can happen if a SSR-ed Client Component used:",
    "",
    "- A server/client branch `if (typeof window !== 'undefined')`.",
    "",
    "https://react.dev/link/hydration-mismatch",
    "",
    "  <AppShell>",
    "    <div className=\"app-shell secret-acme\">",
    "      <SessionSidebar sessions={[...]}>",
    "+       <span>",
    "-       <div title=\"Acme merger plan\">",
    "      <ChatWindow>",
    "        <h1>",
    "+         Acme merger plan /Users/alice/acme",
    "-         New session",
    "+         title=\"alice@example.com\"",
    "        ...",
  ].join("\n");
  assert.equal(sanitizeErrorMessage(message, context), [
    "Hydration failed because the server rendered HTML didn't match the client.",
    "   <AppShell>",
    "     <div>",
    "       <SessionSidebar>",
    "+       <span>",
    "-       <div>",
    "       <ChatWindow>",
    "         <h1>",
    "+         <text>",
    "-         <text>",
    "+         <text>",
    "         ...",
  ].join("\n"));
  const kept = sanitizeErrorMessage(message, context);
  assert.doesNotMatch(kept, /Acme|alice|secret|New session|typeof window/);
  assert.ok(sanitizeErrorMessage(`${message}\n${"  <Row>\n".repeat(200)}`, context).length <= 500);
});

test("text that reads like a prop is still text; props are named only inside a spread-out tag", () => {
  // The layout React 19 prints.
  const message = [
    "Hydration failed because the server rendered text didn't match the client. As a result…",
    "",
    "https://react.dev/link/hydration-mismatch",
    "",
    "  <Row v=\"Bluebird: ...\">",
    "    <h1",
    "+     title=\"Bluebird\"",
    "-     title=\"Zephyrcorp\"",
    "    >",
    "+     Bluebird: layoffs list",
    "-     PROJECTX={plan}",
  ].join("\n");
  assert.equal(sanitizeErrorMessage(message, context), [
    "Hydration failed because the server rendered text didn't match the client.",
    "   <Row>",
    "     <h1>",
    "+     title=…",
    "-     title=…",
    "     >",
    "+     <text>",
    "-     <text>",
  ].join("\n"));
});

test("a hydration error without React's diff keeps only its first line", () => {
  assert.equal(
    sanitizeErrorMessage("Hydration failed because the server rendered text didn't match the client. As a result…\nplain", context),
    "Hydration failed because the server rendered text didn't match the client. As a result…",
  );
});
