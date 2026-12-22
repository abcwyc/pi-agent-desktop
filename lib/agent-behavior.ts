export type DeliveryMode = "all" | "one-at-a-time";
export interface AgentBehavior {
  autoCompaction: boolean;
  autoRetry: boolean;
  steeringMode: DeliveryMode;
  followUpMode: DeliveryMode;
}

export function behaviorChange(value: unknown): Partial<AgentBehavior> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length !== 1) return null;
  const [key, item] = entries[0];
  if ((key === "autoCompaction" || key === "autoRetry") && typeof item === "boolean") return { [key]: item };
  if ((key === "steeringMode" || key === "followUpMode") && (item === "all" || item === "one-at-a-time")) return { [key]: item };
  return null;
}
