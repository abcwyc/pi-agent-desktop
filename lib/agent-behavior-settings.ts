import { lstatSync, realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, relative } from "node:path";
import type { SettingsManager } from "@earendil-works/pi-coding-agent";
import { behaviorChange, type AgentBehavior } from "./agent-behavior";
import { getGlobalSettingsPath, parseSettings, updateGlobalSettings } from "./global-settings-file";
import { userHome } from "./user-home";
import { resolveProject } from "./worktree";

type Settings = Record<string, unknown>;
const defaults: AgentBehavior = {
  autoCompaction: true, autoRetry: true, steeringMode: "one-at-a-time", followUpMode: "one-at-a-time",
};

export function behaviorDefaultsPath() {
  return join(userHome(), ".pi", "settings.json");
}

export async function behaviorScope(cwd: string, chat: boolean, id: string, agentDir: string) {
  if (!chat) {
    const { projectRoot } = await resolveProject(cwd);
    // Opening the home directory as a project must never change global defaults.
    try {
      const root = realpathSync(projectRoot);
      if (relative(realpathSync(userHome()), root) !== "") return join(root, ".pi", "settings.json");
    } catch {
      // A removed workspace remains readable without re-creating its directory.
    }
  }
  // Keep even legacy chats sharing one cwd independent. Never use a raw session id as a path.
  return join(agentDir, "session-behavior", createHash("sha256").update(id).digest("hex") + ".json");
}

function checkFile(file: string) {
  const dir = lstatSync(dirname(file), { throwIfNoEntry: false });
  const entry = lstatSync(file, { throwIfNoEntry: false });
  if ((dir && !dir.isDirectory()) || (entry && !entry.isFile())) throw new Error("Unsafe Agent settings path");
}

function fields(settings: Settings): Partial<AgentBehavior> {
  return {
    ...behaviorChange({ autoCompaction: (settings.compaction as Settings | undefined)?.enabled }),
    ...behaviorChange({ autoRetry: (settings.retry as Settings | undefined)?.enabled }),
    ...behaviorChange({ steeringMode: settings.steeringMode }),
    ...behaviorChange({ followUpMode: settings.followUpMode }),
  };
}

function read(file: string): Partial<AgentBehavior> {
  checkFile(file);
  return fields(parseSettings(file));
}

export function globalBehavior() {
  // Preserve pre-existing SDK preferences until overridden in ~/.pi/settings.json.
  return { ...defaults, ...read(getGlobalSettingsPath()), ...read(behaviorDefaultsPath()) };
}

type ScopedBehavior = AgentBehavior & { customBehaviorEnabled: boolean };

export function effectiveBehavior(file: string, manager?: SettingsManager): ScopedBehavior {
  // An invalid file must not prevent loading the other layers or opening history.
  const safeRead = (path: string) => {
    try { return read(path); } catch { return {}; }
  };
  const legacy = manager ? fields({ ...manager.getGlobalSettings() }) : safeRead(getGlobalSettingsPath());
  const base = { ...defaults, ...legacy, ...safeRead(behaviorDefaultsPath()) };
  try {
    checkFile(file);
    const settings = parseSettings(file);
    if (settings.customBehaviorEnabled === true) return { ...base, ...fields(settings), customBehaviorEnabled: true };
  } catch { /* An unreadable local file cannot opt in. */ }
  return { ...base, customBehaviorEnabled: false };
}

export function automationState({ customBehaviorEnabled, autoCompaction, autoRetry, steeringMode, followUpMode }: ScopedBehavior) {
  return { customBehaviorEnabled, autoCompactionEnabled: autoCompaction, autoRetryEnabled: autoRetry, steeringMode, followUpMode };
}

export async function saveBehavior(file: string, value: unknown) {
  const local = file !== behaviorDefaultsPath();
  const toggle = local && typeof value === "object" && value !== null && "customBehaviorEnabled" in value
    && Object.keys(value).length === 1 ? value.customBehaviorEnabled : undefined;
  const change = behaviorChange(value);
  if (!change && typeof toggle !== "boolean") throw new Error("Invalid Agent behavior setting");
  checkFile(file);
  await updateGlobalSettings(file, settings => {
    if (!change) {
      settings.customBehaviorEnabled = toggle;
      return;
    }
    if (local && settings.customBehaviorEnabled !== true) throw new Error("Enable custom Agent behavior first");
    const { autoCompaction, autoRetry, ...modes } = change;
    const key = autoCompaction !== undefined ? "compaction" : "retry";
    const enabled = autoCompaction ?? autoRetry;
    if (enabled !== undefined) {
      const current = settings[key];
      if (current !== undefined && (!current || typeof current !== "object" || Array.isArray(current))) {
        throw new Error(`Invalid settings.json: ${key} must be an object`);
      }
      settings[key] = { ...current, enabled };
    } else Object.assign(settings, modes);
  });
  for (const session of globalThis.__piSessions?.values() ?? []) session.refreshBehavior?.(file);
}

// Pi's four public setters persist globally. Bind just the four effective getters
// on this session's manager so SDK saves/reloads cannot clear the scoped values.
export class SessionBehavior {
  current: ScopedBehavior;
  constructor(readonly file: string, private readonly manager: SettingsManager) {
    this.current = effectiveBehavior(file, manager);
    manager.getCompactionEnabled = () => this.current.autoCompaction;
    manager.getRetryEnabled = () => this.current.autoRetry;
    manager.getSteeringMode = () => this.current.steeringMode;
    manager.getFollowUpMode = () => this.current.followUpMode;
  }

  reload() {
    this.current = effectiveBehavior(this.file, this.manager);
  }
}
