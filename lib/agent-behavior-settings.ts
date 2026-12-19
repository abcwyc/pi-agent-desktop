// The four global pi settings Settings › General › Agent behavior edits (#333).
// They are not session state: pi's setters for them write settings.json too.
// Free of Node imports, so the settings panel can use the types.

export const QUEUE_MODES = ["one-at-a-time", "all"] as const;
export type QueueMode = (typeof QUEUE_MODES)[number];

export interface AgentBehaviorSettings {
  autoCompaction: boolean;
  autoRetry: boolean;
  steeringMode: QueueMode;
  followUpMode: QueueMode;
}

/** pi's SETTINGS_DEFAULTS, which the package does not export. */
export const AGENT_BEHAVIOR_DEFAULTS: AgentBehaviorSettings = {
  autoCompaction: true,
  autoRetry: true,
  steeringMode: "one-at-a-time",
  followUpMode: "one-at-a-time",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isQueueMode(value: unknown): value is QueueMode {
  return (QUEUE_MODES as readonly unknown[]).includes(value);
}

function enabledOf(value: unknown, fallback: boolean): boolean {
  return isRecord(value) && typeof value.enabled === "boolean" ? value.enabled : fallback;
}

/** What pi reads from a parsed settings.json; anything else in a key reads as its default. */
export function readAgentBehavior(settings: Record<string, unknown>): AgentBehaviorSettings {
  // pi renames the legacy `queueMode` on load unless `steeringMode` is set.
  const steeringMode = "steeringMode" in settings ? settings.steeringMode : settings.queueMode;
  return {
    autoCompaction: enabledOf(settings.compaction, AGENT_BEHAVIOR_DEFAULTS.autoCompaction),
    autoRetry: enabledOf(settings.retry, AGENT_BEHAVIOR_DEFAULTS.autoRetry),
    steeringMode: isQueueMode(steeringMode) ? steeringMode : AGENT_BEHAVIOR_DEFAULTS.steeringMode,
    followUpMode: isQueueMode(settings.followUpMode) ? settings.followUpMode : AGENT_BEHAVIOR_DEFAULTS.followUpMode,
  };
}

/** A non-empty change naming only known keys with valid values; undefined otherwise. */
export function parseAgentBehaviorChange(body: unknown): Partial<AgentBehaviorSettings> | undefined {
  if (!isRecord(body)) return undefined;
  const entries = Object.entries(body);
  const valid = entries.every(([key, value]) => {
    if (key === "autoCompaction" || key === "autoRetry") return typeof value === "boolean";
    return (key === "steeringMode" || key === "followUpMode") && isQueueMode(value);
  });
  return valid && entries.length > 0 ? body as Partial<AgentBehaviorSettings> : undefined;
}

/** Writes a change into parsed settings, keeping the other `compaction` and `retry` keys. */
export function applyAgentBehaviorChange(settings: Record<string, unknown>, change: Partial<AgentBehaviorSettings>): void {
  const setEnabled = (key: "compaction" | "retry", enabled: boolean) => {
    settings[key] = { ...(isRecord(settings[key]) ? settings[key] : {}), enabled };
  };
  if (change.autoCompaction !== undefined) setEnabled("compaction", change.autoCompaction);
  if (change.autoRetry !== undefined) setEnabled("retry", change.autoRetry);
  if (change.steeringMode !== undefined) settings.steeringMode = change.steeringMode;
  if (change.followUpMode !== undefined) settings.followUpMode = change.followUpMode;
}
