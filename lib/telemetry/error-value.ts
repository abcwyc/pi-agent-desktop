/**
 * What an error report takes from a thrown value, shared by the server
 * (lib/telemetry/store.ts) and the page (lib/telemetry/client.ts); no Node
 * imports, so the page can bundle it. lib/telemetry/sanitize.ts scrubs the
 * result before it is kept.
 */

/** How many `cause`s a report names: wrappers rarely nest deeper than this. */
export const MAX_ERROR_CAUSES = 3;

/** `name` and `message` can be overwritten with anything; reporting an error must not throw. */
function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function firstLine(value: unknown): string {
  return asText(value).split(/\r?\n/, 1)[0] ?? "";
}

/**
 * The error's message with its `cause` chain on the first line, the only line
 * the sanitizer keeps of most messages. A wrapper such as Next's "failed to pipe
 * response" says nothing on its own; what failed is in its cause.
 */
export function errorMessageWithCauses(error: Error): string {
  const causes: string[] = [];
  const seen = new Set<unknown>([error]);
  let cause: unknown = error.cause;
  while (cause !== undefined && cause !== null && causes.length < MAX_ERROR_CAUSES && !seen.has(cause)) {
    seen.add(cause);
    if (cause instanceof Error) {
      causes.push(`${asText(cause.name)}: ${firstLine(cause.message)}`);
      cause = cause.cause;
    } else {
      if (typeof cause === "string") causes.push(firstLine(cause));
      break;
    }
  }
  if (causes.length === 0) return error.message;
  const [head = "", ...rest] = asText(error.message).split(/\r?\n/);
  const suffix = causes.map((text) => ` [cause: ${text}]`).join("");
  return [`${head}${suffix}`, ...rest].join("\n");
}

export function describeErrorValue(value: unknown): { kind: string; message: string; stack?: string } {
  if (value instanceof Error) return { kind: value.name, message: errorMessageWithCauses(value), stack: value.stack };
  return { kind: "NonError", message: typeof value === "string" ? value : "" };
}
