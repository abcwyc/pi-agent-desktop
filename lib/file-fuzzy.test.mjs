import assert from "node:assert/strict";
import test from "node:test";

async function loadSubject() {
  return import("./file-fuzzy.ts");
}

test("builds closed file mentions and quotes paths containing spaces", async () => {
  const { buildAtMentionText, buildFileAtMentionsText } = await loadSubject();

  assert.equal(buildAtMentionText("notes/todo.md", false), "notes/todo.md ");
  assert.equal(buildAtMentionText("project files/design brief.md", false), "\"project files/design brief.md\" ");
  assert.equal(
    buildFileAtMentionsText(["notes/todo.md", "project files/design brief.md"]),
    "notes/todo.md \"project files/design brief.md\" ",
  );
});

test("builds line-scoped file mentions", async () => {
  const { buildFileLineMentionText } = await loadSubject();

  assert.equal(buildFileLineMentionText("src/app.ts", 12, 12), "src/app.ts:12 ");
  assert.equal(buildFileLineMentionText("src/app.ts", 18, 12), "src/app.ts:12-18 ");
  assert.equal(
    buildFileLineMentionText("project files/app.ts", 3, 9),
    "\"project files/app.ts\":3-9 ",
  );
  assert.equal(buildFileLineMentionText("src/app.ts", 0, 0), "src/app.ts:1 ");
});

test("builds session mentions from the visible name", async () => {
  const { buildSessionMentionText } = await loadSubject();

  assert.equal(buildSessionMentionText("Design review"), '#"Design review" ');
  assert.equal(buildSessionMentionText("abc-1"), "#abc-1 ");
});

test("a completed path carries no @ and cannot read as a command", async () => {
  const { buildAtInsertText, buildAtMentionText } = await loadSubject();
  assert.deepEqual(buildAtInsertText("src/a.ts", false), { text: "src/a.ts ", cursorOffset: 9 });
  assert.deepEqual(buildAtInsertText("my dir", true), { text: '"my dir/"', cursorOffset: 8 });
  assert.equal(buildAtMentionText("!date", false), "./!date ");
  assert.equal(buildAtMentionText("会議　メモ.md", false), '"会議　メモ.md" ');
  // A name that really starts with @ keeps it: pi's tools take it as written.
  assert.equal(buildAtMentionText("@types/global.d.ts", false), "@types/global.d.ts ");
});

test("completion goes on inside a directory whose @ was removed, and only there", async () => {
  const { extractFileQuery } = await loadSubject();
  const open = { before: "see ", inserted: "src/" };
  assert.deepEqual(extractFileQuery("see src/", open), { start: 4, query: "src/", quoted: false });
  assert.deepEqual(extractFileQuery("see src/ap", open), { start: 4, query: "src/ap", quoted: false });
  assert.deepEqual(extractFileQuery('see "my dir/a', { before: "see ", inserted: '"my dir/' }),
    { start: 4, query: "my dir/a", quoted: true });
  assert.equal(extractFileQuery("see src/ ", open), null);
  assert.equal(extractFileQuery("see sr", open), null);
  assert.equal(extractFileQuery("saw src/", open), null);
  assert.equal(extractFileQuery("see src/", null), null);
  assert.deepEqual(extractFileQuery("see src/a @b", open), { start: 10, query: "b", quoted: false });
});
