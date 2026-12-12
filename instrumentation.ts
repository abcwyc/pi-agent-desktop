export async function register(): Promise<void> {
  // Next builds this file for both the Node and the Edge instrumentation entry.
  // The Edge graph rejects Node APIs, so `process.on` and undici live in
  // ./instrumentation-node, reached only through this compile-time-eliminated
  // NEXT_RUNTIME branch. An early `return` instead of this `if` would leave the
  // Node calls in the Edge module.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { registerNodeInstrumentation } = await import("./instrumentation-node");
    registerNodeInstrumentation();
  }
}

// Settings › General › "Send error reports and usage data": an error a route or
// page did not catch is counted (scrubbed first) in lib/telemetry/store.ts.
export async function onRequestError(
  error: unknown,
  _request: { path: string; method: string },
  context: { routePath?: string; routeType?: string },
): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { recordErrorValue } = await import("./lib/telemetry/store");
    const where = [context?.routeType, context?.routePath].filter(Boolean).join(" ");
    recordErrorValue("server", error, where || undefined);
  } catch {
    // Reporting never raises.
  }
}
