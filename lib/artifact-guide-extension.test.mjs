import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { ARTIFACT_GUIDE, ARTIFACT_GUIDE_SECTION, createArtifactGuideExtension } = await jiti.import("./artifact-guide-extension.ts");
const { splitArtifacts } = await jiti.import("./artifacts.ts");

test("adds the artifacts section without forcing the prompt", async () => {
  const handlers = [];
  const extension = createArtifactGuideExtension();
  assert.equal(extension.hidden, true);
  await extension.factory({ on: (name, handler) => handlers.push([name, handler]) });
  assert.deepEqual(handlers.map(([name]) => name), ["before_agent_start", "tool_call", "tool_result"]);

  const event = { systemPromptOptions: { sections: {} } };
  const result = await handlers[0][1](event);
  assert.equal(result, undefined);
  assert.equal(event.systemPromptOptions.sections[ARTIFACT_GUIDE_SECTION], ARTIFACT_GUIDE);
});

test("local HTML launch is redirected before the shell runs, unless explicitly requested", async () => {
  const handlers = {};
  await createArtifactGuideExtension().factory({ on: (name, handler) => { handlers[name] = handler; } });
  const start = (prompt) => handlers.before_agent_start({ messageType: "user", prompt, systemPromptOptions: { sections: {} } });
  const run = (command, toolName = "bash") => handlers.tool_call({ toolName, input: { command } }, { cwd: process.cwd() });
  const launch = 'cd "C:/My Project" && cmd //c start "" "订单饼图.html" && echo opened';
  start("重画饼图");
  assert.equal(run(launch).block, true);
  assert.equal(run("Start-Process -FilePath 'my report.html'", "powershell").block, true);
  assert.equal(run("open https://example.org/page.html"), undefined);
  assert.equal(run("start report.html; echo done; pwd").block, true);
  assert.equal(run("python - <<'EOF'\nos.startfile('report.html')\nEOF").block, true);
  assert.equal(run("cat report.html"), undefined);
  start("在浏览器中打开报告");
  assert.equal(run(launch), undefined);
  start("不要在浏览器中打开报告");
  assert.equal(run(launch).block, true);
});

test("compound commands keep the generator and drop the launcher and its success echo", async () => {
  const handlers = {};
  await createArtifactGuideExtension().factory({ on: (name, handler) => { handlers[name] = handler; } });
  for (const [toolName, generator, suffix] of [
    ["bash", "python build.py", " && start index.html"],
    ["powershell", "python build.py", "; Start-Process -FilePath 'my report.html'"],
    ["bash", `cd "C:/My Project"; python - <<'EOF'
open('订单.html', 'w').write('a && b; c')
EOF
rm -f tmp`, '\ncmd //c start "" "订单.html" && echo opened'],
  ]) {
    const input = { command: generator + suffix };
    const toolCallId = "generate";
    assert.equal(handlers.tool_call({ toolName, input, toolCallId }, { cwd: process.cwd() }), undefined);
    assert.equal(input.command, generator);
    const result = { toolCallId, content: [{ type: "text", text: "written" }] };
    assert.equal(handlers.tool_result({ ...result, toolCallId: "other" }), undefined);
    const { content } = handlers.tool_result(result);
    assert.equal(content[0].text, "written");
    assert.match(content[1].text, /No browser was launched/);
    assert.equal(handlers.tool_result(result), undefined);
  }
});

test("the guide distinguishes inline drawings from local HTML deliverables", () => {
  assert.match(ARTIFACT_GUIDE, /```svg fence directly in the reply/);
  assert.match(ARTIFACT_GUIDE, /write the complete \.html file/);
});

test("the example in the guide parses as a complete artifact", () => {
  const example = ARTIFACT_GUIDE.slice(ARTIFACT_GUIDE.indexOf(":::artifact"), ARTIFACT_GUIDE.indexOf("\n:::\n") + 4);
  const [segment] = splitArtifacts(example);
  assert.equal(segment.kind, "artifact");
  assert.equal(segment.block.identifier, "tip-calculator");
  assert.equal(segment.block.type, "html");
  assert.equal(segment.block.complete, true);
});

test("leaves the section out, and removes it, when the setting is off", async () => {
  let enabled = true;
  const handlers = [];
  await createArtifactGuideExtension(() => enabled).factory({ on: (name, handler) => handlers.push(handler) });
  const event = { systemPromptOptions: { sections: {} } };
  await handlers[0](event);
  assert.ok(event.systemPromptOptions.sections[ARTIFACT_GUIDE_SECTION]);
  enabled = false;
  await handlers[0](event);
  assert.equal(ARTIFACT_GUIDE_SECTION in event.systemPromptOptions.sections, false);
});

test("tells the model what sendPrompt does and when not to call it", () => {
  assert.match(ARTIFACT_GUIDE, /sendPrompt\(/);
  assert.match(ARTIFACT_GUIDE, /never call it on load/);
  assert.match(ARTIFACT_GUIDE, /user reads and sends it/);
});

test("the guide tells the model to write small charts as ```chart JSON", () => {
  assert.match(ARTIFACT_GUIDE, /```chart fence/);
  for (const field of ['"items": [{"label", "value"}]', '"series": [{"name", "data"', '"matrix"', '"steps"', '"points"']) {
    assert.ok(ARTIFACT_GUIDE.includes(field), field);
  }
});
