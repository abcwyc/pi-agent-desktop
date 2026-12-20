import assert from "node:assert/strict";
import test from "node:test";
import { withDirectUrls } from "./updater-direct-urls.mjs";

const repository = "abcwyc/pi-agent-desktop";
const api = `https://api.github.com/repos/${repository}/releases/assets/`;
const direct = `https://github.com/${repository}/releases/download/v1.2.3/`;
const assets = [
  // A draft's own url carries an untagged-… segment that stops working on publish.
  { name: "Pi.Agent_1.2.3_x64-setup.exe", apiUrl: `${api}1`, url: `https://github.com/${repository}/releases/download/untagged-abc/Pi.Agent_1.2.3_x64-setup.exe` },
  { name: "Pi.Agent_1.2.3_amd64.deb", apiUrl: `${api}2`, url: "" },
];

test("API asset URLs become tag download links and the rest is kept", () => {
  const manifest = {
    version: "1.2.3",
    notes: "notes",
    platforms: {
      "windows-x86_64": { signature: "win", url: `${api}1` },
      "linux-x86_64": { signature: "deb", url: `${api}2` },
    },
  };
  const updated = withDirectUrls(manifest, assets, repository, "v1.2.3");
  assert.deepEqual(updated, {
    version: "1.2.3",
    notes: "notes",
    platforms: {
      "windows-x86_64": { signature: "win", url: `${direct}Pi.Agent_1.2.3_x64-setup.exe` },
      "linux-x86_64": { signature: "deb", url: `${direct}Pi.Agent_1.2.3_amd64.deb` },
    },
  });
  // A rerun of the job meets links that are already direct.
  assert.deepEqual(withDirectUrls(updated, assets, repository, "v1.2.3"), updated);
});

test("a URL that is not an asset of the release stops the publish", () => {
  const manifest = { platforms: { "windows-x86_64": { signature: "win", url: `${api}9` } } };
  assert.throws(() => withDirectUrls(manifest, assets, repository, "v1.2.3"), /windows-x86_64: .* is not an asset of v1\.2\.3/);
  assert.throws(() => withDirectUrls({ platforms: {} }, assets, repository, "v1.2.3"), /no platforms/);
});
