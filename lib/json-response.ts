/**
 * A JSON response for the session routes, left uncompressed.
 *
 * These routes used to gzip large bodies themselves (#731) and set
 * `Content-Encoding: gzip`. Next.js 16.4.6 drops `content-encoding`,
 * `content-length` and `transfer-encoding` from route-handler responses
 * (`FORBIDDEN_HEADERS` in next/dist/server/send-response.js, part of the
 * GHSA-pc58-hwjq-p385 fix), so the browser received gzip bytes labelled as
 * plain JSON and could not load any session. Compression is Next's job: its
 * router server compresses every response (`compress` is on by default) under
 * `next start`, `next dev` and the desktop app's standalone server.
 */
export function jsonResponse(
  _request: Request,
  data: unknown,
  init: ResponseInit = {},
): Response {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(data), { ...init, headers });
}
