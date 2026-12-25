"use client";

import { useEffect, useState } from "react";
import type { WorkspaceAvailability } from "@/lib/workspace-availability";

const NONE: ReadonlySet<string> = new Set();

/**
 * The listed projects whose folder no longer exists, asked again each time a
 * chooser opens. A probe that fails says nothing, so its project stays usable.
 */
export function useMissingProjects(projects: readonly string[], open: boolean): ReadonlySet<string> {
  const [missing, setMissing] = useState(NONE);
  // The list is rebuilt on every render; only its content starts a new probe.
  const key = JSON.stringify(projects);
  useEffect(() => {
    const paths = JSON.parse(key) as string[];
    if (!open || paths.length === 0) return;
    const controller = new AbortController();
    void Promise.all(paths.map(async (path) => {
      try {
        const response = await fetch(`/api/cwd/status?cwd=${encodeURIComponent(path)}`, { signal: controller.signal });
        const data = await response.json() as { availability?: WorkspaceAvailability };
        return response.ok && data.availability === "missing" ? path : null;
      } catch {
        return null;
      }
    })).then((results) => {
      if (!controller.signal.aborted) setMissing(new Set(results.filter((path) => path !== null)));
    });
    return () => controller.abort();
  }, [key, open]);
  return missing;
}
