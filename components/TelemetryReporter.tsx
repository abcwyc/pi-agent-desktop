"use client";

import { useEffect } from "react";
import { installTelemetryReporter } from "@/lib/telemetry/client";

/** Settings › General › "Send error reports and usage data": the page's errors and counts. */
export function TelemetryReporter() {
  useEffect(() => installTelemetryReporter(), []);
  return null;
}
