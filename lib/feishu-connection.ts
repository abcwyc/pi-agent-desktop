export const FEISHU_SOURCE = "npm:@kismet2496/pi-feishu-bridge";
export type FeishuStatus = {
  phase: "offline" | "connecting" | "scan" | "connected" | "warning" | "failed" | "occupied";
  plugin: "missing" | "disabled" | "installed";
  version?: string;
  project?: string;
  saved?: boolean;
  qr?: string;
  sessions: { id: string; name?: string }[];
};
