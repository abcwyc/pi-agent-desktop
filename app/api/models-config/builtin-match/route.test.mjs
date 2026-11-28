import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});
const { GET } = await jiti.import("./route.ts");

async function match(baseUrl, modelId = "") {
  const params = new URLSearchParams({ baseUrl, modelId });
  const response = await GET(new Request(`http://localhost/api/models-config/builtin-match?${params}`));
  assert.equal(response.status, 200);
  return response.json();
}

// pi 1.6.0 moved the Qwen Token Plan providers to these gateways (the old
// aliyuncs.com hosts still serve requests but are no longer in the catalog).
test("Qwen Token Plan Team CN's endpoint is pi's qwen-token-plan-cn, with GLM-5.3's settings", async () => {
  const result = await match("https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1/", "glm-5.3");
  assert.ok(result.providers.some((p) => p.id === "qwen-token-plan-cn"));
  assert.ok(result.model, "glm-5.3 is in the built-in catalog");
  assert.equal(result.model.reasoning, true);
  assert.equal(result.model.thinkingLevelMap.medium, null);
  assert.equal(result.model.thinkingLevelMap.max, "max");
  // pi 1.6 stopped spelling out `false` here; a non-OpenAI endpoint detects it as false anyway.
  assert.notEqual(result.model.compat.supportsDeveloperRole, true);
});

test("An unknown model at a built-in endpoint still names the provider", async () => {
  const result = await match("https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1", "not-a-real-model");
  assert.ok(result.providers.length > 0);
  assert.equal(result.model, null);
});

test("An endpoint pi does not ship matches nothing", async () => {
  assert.deepEqual(await match("https://example.test/v1", "glm-5.3"), { providers: [], model: null });
  assert.deepEqual(await match("not a url", "glm-5.3"), { providers: [], model: null });
});
