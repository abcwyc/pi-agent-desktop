import { existsSync } from "node:fs";
import { NextResponse } from "next/server";
import { getGlobalSettingsPath, readGlobalSettings, updateGlobalSettings } from "@/lib/global-settings-file";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { NOTICE_SETTING_KEYS, noticesFromSettings, type NoticeSettings } from "@/lib/transcript-notices-server";

export const dynamic = "force-dynamic";

// The global switches for pi's transcript notices (#1265): since pi 1.6.1 one
// per notice under `notices` (`cacheMisses`, `cacheWarming`, `compactionCosts`,
// `reasoningDrops`), replacing `showCacheMissNotices`. Written to the global
// settings.json under the lock pi's SettingsManager takes. Off is pi's default,
// so turning one off removes its key. A project's .pi/settings.json still
// overrides each key, as in pi.

type NoticeKey = (typeof NOTICE_SETTING_KEYS)[number];

async function readNotices(): Promise<NoticeSettings> {
  return readGlobalSettings(getGlobalSettingsPath(), (settings) => ({
    cacheMisses: false,
    cacheWarming: false,
    compactionCosts: false,
    reasoningDrops: false,
    ...noticesFromSettings(settings),
  }));
}

async function respond() {
  const notices = await readNotices();
  return NextResponse.json({ enabled: NOTICE_SETTING_KEYS.every((key) => notices[key]), notices });
}

/** `{ enabled }` switches all four; `{ notices: { key: boolean } }` switches the named ones. */
function parseChanges(body: unknown): Partial<Record<NoticeKey, boolean>> | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const { enabled, notices } = body as { enabled?: unknown; notices?: unknown };
  if (typeof enabled === "boolean" && notices === undefined) {
    return Object.fromEntries(NOTICE_SETTING_KEYS.map((key) => [key, enabled]));
  }
  if (enabled !== undefined || typeof notices !== "object" || notices === null || Array.isArray(notices)) return undefined;
  const changes: Partial<Record<NoticeKey, boolean>> = {};
  for (const [key, value] of Object.entries(notices)) {
    if (!(NOTICE_SETTING_KEYS as readonly string[]).includes(key) || typeof value !== "boolean") return undefined;
    changes[key as NoticeKey] = value;
  }
  return Object.keys(changes).length > 0 ? changes : undefined;
}

function errorResponse(error: unknown) {
  return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
}

export async function GET() {
  try {
    return await respond();
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(req: Request) {
  if (!isApiRequestAllowed(req)) {
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }
  if (!hasJsonContentType(req)) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const changes = parseChanges(body);
  if (!changes) {
    return NextResponse.json({ error: "Send { enabled: boolean } or { notices: { cacheMisses | cacheWarming | compactionCosts | reasoningDrops: boolean } }" }, { status: 400 });
  }
  try {
    // Off with no settings file is already pi's default: nothing to create.
    if (!Object.values(changes).some(Boolean) && !existsSync(getGlobalSettingsPath())) return await respond();
    await updateGlobalSettings(getGlobalSettingsPath(), (settings) => {
      // Migrate as pi does on load, so the legacy key cannot outvote these.
      const notices: Record<string, unknown> = {
        ...noticesFromSettings(settings),
        ...(typeof settings.notices === "object" && settings.notices !== null && !Array.isArray(settings.notices)
          ? settings.notices as Record<string, unknown>
          : {}),
      };
      delete settings.showCacheMissNotices;
      for (const [key, shown] of Object.entries(changes)) {
        if (shown) notices[key] = true;
        else delete notices[key];
      }
      if (Object.keys(notices).length > 0) settings.notices = notices;
      else delete settings.notices;
    });
    return await respond();
  } catch (error) {
    return errorResponse(error);
  }
}
