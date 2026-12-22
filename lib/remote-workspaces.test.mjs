import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
import { readFile } from "node:fs/promises";
import { readRemoteWorkspaces, remoteOrigin } from "./remote-workspaces.ts";

test("remote addresses are HTTPS origins, never credentials, paths or queries", () => {
  assert.equal(remoteOrigin(" https://Pi.Example:443/ "), "https://pi.example");
  assert.equal(remoteOrigin("https://[::1]:8443"), "https://[::1]:8443");
  for (const url of ["http://host", "https://a:b@host", "https://a/../", "https://a?secret",
    "https://a#secret", "https://a\\b", "file:///tmp", "https://", "https://a:99999"]) {
    assert.equal(remoteOrigin(url), null, url);
  }
});

test("same-server accounts retain distinct storage IDs, never serialized credentials", () => {
  const a = { id: "a".repeat(32), origin: "https://pi.example", name: "A" };
  const b = { ...a, id: "b".repeat(32), name: "B" };
  assert.deepEqual(readRemoteWorkspaces([{ ...a, password: "bad" }, b, null, a, { ...a, id: "../" }]), [a, b]);
  assert.deepEqual(readRemoteWorkspaces({}), []);
});

test("probe requires a desktop token and never forwards it, follows redirects or returns upstream text", async t => {
  const token = "t".repeat(48);
  const original = process.env.PI_DESKTOP_API_TOKEN;
  t.after(() => {
    if (original === undefined) delete process.env.PI_DESKTOP_API_TOKEN;
    else process.env.PI_DESKTOP_API_TOKEN = original;
  });
  process.env.PI_DESKTOP_API_TOKEN = token;
  const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
  const { POST } = await jiti.import("../app/api/desktop/remote-probe/route.ts");
  const probe = (secret = token, origin = "https://pi.example") => POST(new Request("http://127.0.0.1/api/desktop/remote-probe", {
    method: "POST", headers: { host: "127.0.0.1", "x-pi-desktop-token": secret, cookie: "local=private" },
    body: JSON.stringify({ origin }),
  }));
  let reply;
  const fetch = t.mock.method(globalThis, "fetch", async () => reply);
  assert.equal((await probe("bad")).status, 403);
  assert.equal((await probe(token, "http://pi.example")).status, 400);
  assert.equal(fetch.mock.callCount(), 0);
  reply = Response.json({ enabled: true, authenticated: false });
  assert.deepEqual(await (await probe()).json(), { ok: true });
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, "https://pi.example/api/web-auth");
  assert.equal(options.headers, undefined);
  assert.equal(options.credentials, "omit");
  assert.equal(options.redirect, "manual");
  reply = Response.json({ enabled: false, authenticated: true });
  assert.deepEqual(await (await probe()).json(), { error: "unprotected" });
  for (reply of [Response.redirect("https://elsewhere.example"), new Response("secret"), new Response("x".repeat(4097))]) {
    assert.deepEqual(await (await probe()).json(), { error: "incompatible" });
  }
});

test("remote windows have no desktop capabilities or command path", async () => {
  for (const name of ["desktop-dialog", "desktop-updater", "window-controls"]) {
    const capability = JSON.parse(await readFile("src-tauri/capabilities/" + name + ".json", "utf8"));
    assert.deepEqual(capability.windows, ["main"]);
  }
  const rust = await readFile("src-tauri/src/lib.rs", "utf8");
  assert.match(rust, /invoke_handler\(main_window_only\(/);
  assert.match(rust, /webview_ref\(\).label\(\) == WINDOW_LABEL && handler\(invoke\)/);
  const remote = await readFile("src-tauri/src/remote_workspace.rs", "utf8");
  assert.match(remote, /same_origin\(target, &url\)/);
  assert.match(remote, /data_directory\(dir\)/);
  assert.match(remote, /data_store_identifier\(_profile\)/);
});
