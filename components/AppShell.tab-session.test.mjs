import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { resolveInitialNavigation } from "../lib/workspace-state.ts";
import { withTabOpen } from "../lib/initial-navigation.ts";

const source = await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8");

test("empty URL hydrates identically before checking desktop and tab sessions", () => {
  const start = source.indexOf("  const [initialSessionRestored, setInitialSessionRestored]");
  const end = source.indexOf("  }, [initialNavigation]);", start);
  assert.ok(start >= 0 && end > start);
  const restore = source.slice(start, end + "  }, [initialNavigation]);".length);
  const placeholder = source.match(/const showPlaceholder = (.*);/)[1];
  function render(workspace, tab) {
    const initialNavigation = resolveInitialNavigation(new URLSearchParams(), workspace);
    let layout;
    let ready;
    const first = vm.runInNewContext(restore + "\n" + placeholder, {
      initialNavigation, initialSessionId: initialNavigation.sessionId, showChat: false,
      useState(value) {
        ready = typeof value === "function" ? value() : value;
        return [ready, next => { ready = next; }];
      },
      useLayoutEffect(effect) { layout = effect; },
      withTabOpen, getTabOpen: () => tab, setInitialNavigation() {},
    });
    layout();
    return [first, ready];
  }
  assert.deepEqual(render(null, null), [false, true]);
  assert.deepEqual(render({ sessionId: "remembered" }, null), [false, false]);
  assert.deepEqual(render(null, { kind: "session", sessionId: "tab" }), [false, false]);
});

test("first paint does not read tab sessionStorage", () => {
  // The fork initializes navigation through its workspace-aware wrapper
  // (desktop cold-start restore); it calls getInitialNavigation internally,
  // so tab sessionStorage is still read only in the post-mount effect.
  assert.match(
    source,
    /const \[initialNavigation, setInitialNavigation\] = useState\(\(\) => resolveInitialNavigation\(searchParams, persistedWorkspace\)\);/,
  );
  assert.doesNotMatch(
    source,
    /useState\(\(\) => getInitialNavigation\(searchParams,\s*getTabOpen/,
  );
});

test("applies tab session memory after mount instead of suppressing hydration", () => {
  assert.match(
    source,
    /useLayoutEffect\(\(\) => \{\s+const next = withTabOpen\(initialNavigation, getTabOpen\(\)\);[\s\S]*?setInitialNavigation\(next\);[\s\S]*?if \(next\.sessionId\) setInitialSessionRestored\(false\);[\s\S]*?\}, \[initialNavigation\]\);/,
  );
  assert.doesNotMatch(source, /suppressHydrationWarning/);
});

test("writes the session URL when tab memory restores onto an empty address bar", () => {
  assert.match(
    source,
    /if \(!isRestore \|\| new URLSearchParams\(window\.location\.search\)\.get\("session"\) !== session\.id\) \{\s+router\.replace\(`\?session=\$\{encodeURIComponent\(session\.id\)\}`/,
  );
});

test("New session is remembered as this tab's selection", () => {
  const start = source.indexOf("  const handleNewSession = useCallback");
  const end = source.indexOf("  // Global keyboard shortcuts", start);
  const body = source.slice(start, end);
  assert.match(body, /router\.replace\(`\?cwd=\$\{encodeURIComponent\(cwd\)\}`/);
});

test("deleting the current session forgets its tab memory", () => {
  const start = source.indexOf("  const handleSessionDeleted = useCallback");
  const end = source.indexOf("  const handleOpenFile = useCallback", start);
  const body = source.slice(start, end);
  assert.match(body, /clearTabOpenSession\(sessionId\);/);
  assert.ok(body.indexOf("clearTabOpenSession(sessionId)") < body.indexOf("setSelectedSession(null)"));
});
