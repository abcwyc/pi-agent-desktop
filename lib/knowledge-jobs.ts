import { randomUUID } from "node:crypto";
import { KnowledgeError } from "./knowledge-copy";
import { progress, type VisionProgress } from "./knowledge-vision";

export interface VisionJob extends VisionProgress {
  id: string; running: boolean; error?: string;
}

const host = globalThis as typeof globalThis & { piKnowledgeJob?: { state: VisionJob; controller: AbortController } };

export function startVision(task: (state: VisionProgress, signal: AbortSignal) => Promise<unknown>) {
  if (host.piKnowledgeJob?.state.running) throw new KnowledgeError("busy");
  const state: VisionJob = { ...progress(), id: randomUUID(), running: true };
  const controller = new AbortController();
  host.piKnowledgeJob = { state, controller };
  void task(state, controller.signal).catch(error => {
    state.error = controller.signal.aborted ? "cancelled" : error instanceof KnowledgeError ? error.message : "vision";
  }).finally(() => { state.running = false; });
  return state;
}

export function visionStatus(id: unknown, cancel: boolean) {
  const job = host.piKnowledgeJob;
  if (!job || id !== job.state.id) throw new KnowledgeError("gone");
  if (cancel && job.state.running) job.controller.abort();
  return job.state;
}
