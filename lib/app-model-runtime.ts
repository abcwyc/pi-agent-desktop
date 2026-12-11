import { ModelRuntime, type CreateModelRuntimeOptions } from "@earendil-works/pi-coding-agent";

/**
 * Built-in providers this app must not offer.
 *
 * google-ai-ultra: pi's Google OAuth client is approved by Google for pi only
 * (`client-identity.js` in the SDK). This app has to register its own client
 * before it may enable the provider.
 */
const EXCLUDED_BUILTIN_PROVIDERS = ["google-ai-ultra"];

/**
 * `ModelRuntime.create()` without the excluded providers. Every runtime in the
 * app comes from here, and `createAgentSessionServices()` always gets one, since
 * it builds a plain one otherwise (`lib/app-model-runtime.test.mjs` checks both).
 * Lists, sessions and the login routes all ask the runtime, so a provider it
 * does not know can be neither shown, used nor signed in to.
 *
 * Stored credentials are not touched: the pi CLI may share the agent folder.
 */
export async function createAppModelRuntime(
  options: Omit<CreateModelRuntimeOptions, "allowModelNetwork" | "modelRefreshTimeoutMs"> = {},
): Promise<ModelRuntime> {
  const runtime = await ModelRuntime.create({ ...options, allowModelNetwork: false, refreshOnCreate: false });
  // The SDK has no option for this. Its refreshes rebuild the providers from
  // `defaultBuiltins`, so removing one there keeps it out for good. Bracket
  // access keeps tsc checking that these private members still exist.
  for (const id of EXCLUDED_BUILTIN_PROVIDERS) {
    runtime["defaultBuiltins"].delete(id);
    runtime["builtins"].delete(id);
  }
  runtime["rebuildProviders"]();
  // Only now, so an excluded provider's stored credential is never resolved.
  if (options.refreshOnCreate !== false) {
    await runtime.refresh({ allowNetwork: false, signal: options.signal });
  }
  return runtime;
}
