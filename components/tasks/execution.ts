import type { AgentMessage, ToolCallContent, ToolResultMessage } from "@/lib/types";
import type { AgentPhase } from "@/hooks/useAgentSession";

export type PlanStep = { step: string; status: "pending" | "in_progress" | "completed" };
export type Operation = {
  id: string;
  name: string;
  state: "running" | "completed" | "failed" | "unknown";
  durationMs?: number;
};

// Only a confirmed structured plan, never headings, unchecked Markdown or a tool count.
function readPlan(input: ToolCallContent["input"]): PlanStep[] | null {
  const plan = input?.plan;
  if (!Array.isArray(plan) || !plan.length || plan.length > 100) return null;
  const steps: PlanStep[] = [];
  for (const item of plan) {
    if (typeof item?.step !== "string" || !item.step.trim() ||
      !["pending", "in_progress", "completed"].includes(item.status)) return null;
    steps.push({ step: item.step, status: item.status });
  }
  return steps;
}

/** The loaded part of the latest displayed turn. A proposed call is not proof of execution. */
export function executionDetails(messages: readonly AgentMessage[], anchors: readonly boolean[], phase: AgentPhase) {
  const start = anchors.lastIndexOf(true);
  const calls = new Map<string, Operation>();
  const blocks = new Map<string, ToolCallContent>();
  const results = new Map<string, ToolResultMessage>();
  const plans = new Map<string, PlanStep[] | null>();
  let plan: PlanStep[] | null = null;
  for (let i = Math.max(0, start); i < messages.length; i++) {
    const message = messages[i];
    if (message.role === "assistant") {
      for (const block of message.content ?? []) {
        if (block.type !== "toolCall" || !block.toolCallId) continue;
        const { toolCallId: id, toolName: name } = block;
        if (!calls.has(id)) {
          calls.set(id, { id, name, state: "unknown" });
          blocks.set(id, block);
        }
        if (name === "update_plan") plans.set(id, readPlan(block.input));
      }
    } else if (message.role === "toolResult" && message.toolCallId) {
      const id = message.toolCallId;
      results.set(id, message);
      const name = calls.get(id)?.name ?? message.toolName;
      if (!name) continue;
      calls.set(id, { id, name, state: message.isError ? "failed" : "completed", durationMs: message.durationMs });
      if (!message.isError && plans.has(id)) plan = plans.get(id) ?? null;
    }
  }
  if (phase?.kind === "running_tools") {
    for (const { id, name } of phase.tools) {
      const existing = calls.get(id);
      if (!existing || existing.state === "unknown") calls.set(id, { id, name, state: "running" });
    }
  }
  const operations = [...calls.values()].reverse();
  return { operations, plan, blocks: [...blocks.values()], results, partial: start < 0, executed: operations.filter(op => op.state !== "unknown").length };
}
