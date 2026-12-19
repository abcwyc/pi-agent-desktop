import assert from "node:assert/strict";
import test from "node:test";
import { parseLsofListeningPids, parseNetstatListeningPids, reclaimPort } from "./web-dev-port.mjs";

test("parseLsofListeningPids deduplicates numeric pids", () => {
  assert.deepEqual(parseLsofListeningPids("1234\n5678\n1234\n\n"), ["1234", "5678"]);
});

test("parseNetstatListeningPids matches only TCP LISTENING on the local port", () => {
  const sample = [
    "  TCP    127.0.0.1:30141        0.0.0.0:0              LISTENING       4100",
    "  TCP    [::1]:30141            [::]:0                 LISTENING       4100",
    "  TCP    127.0.0.1:51234        127.0.0.1:30141        ESTABLISHED     9999",
    "  TCP    127.0.0.1:301410       0.0.0.0:0              LISTENING       8888",
  ].join("\r\n");
  assert.deepEqual(parseNetstatListeningPids(sample, "30141"), ["4100"]);
});

test("reclaimPort escalates from SIGTERM to SIGKILL when a listener ignores SIGTERM", async () => {
  let active = ["2001"];
  const signals = [];
  const reclaimed = await reclaimPort("30141", {
    selfPid: 1000,
    listPids: () => active,
    signalPids(pids, signal) {
      signals.push({ pids, signal });
      if (signal === "SIGKILL") active = [];
    },
    sleep: () => new Promise((resolve) => setTimeout(resolve, 1)),
    termWaitMs: 5,
    killWaitMs: 20,
    pollIntervalMs: 1,
    log() {},
    warn() {},
  });
  assert.equal(reclaimed, true);
  assert.deepEqual(signals, [
    { pids: ["2001"], signal: "SIGTERM" },
    { pids: ["2001"], signal: "SIGKILL" },
  ]);
});
