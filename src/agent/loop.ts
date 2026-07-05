import type { Page } from "playwright";
import type OpenAI from "openai";
import { getLlmClient, FORM_FILL_AGENT_MODEL } from "../llm/client.js";
import { snapshotForm } from "../browser/snapshot.js";
import { executeAction, type AgentAction } from "../browser/executor.js";
import { detectCaptchaChallenge } from "../browser/captchaDetector.js";
import { AGENT_TOOLS } from "./tools.js";
import { buildSystemPrompt } from "./systemPrompt.js";
import { getJob, getMaterials, getProfile } from "../lib/repo.js";
import { transitionJobStatus } from "../lib/statusMachine.js";
import { logAuditEntry } from "../lib/auditLog.js";
import { canStartFormFilling } from "../lib/rateLimiter.js";

const MAX_STEPS = 60;
const MAX_REPEATED_ACTION_SIGNATURE = 3;
const MAX_NUDGE_RETRIES = 3; // if the model replies without calling a tool

export class RateLimitedError extends Error {}

function parseAction(
  toolCall: OpenAI.Chat.Completions.ChatCompletionMessageFunctionToolCall,
  allowedFiles: { resume: string | null; coverLetter: string | null },
): AgentAction {
  const name = toolCall.function.name;
  const args = JSON.parse(toolCall.function.arguments || "{}");

  switch (name) {
    case "click":
      return { type: "click", agentId: args.agentId };
    case "type_text":
      return { type: "type_text", agentId: args.agentId, text: args.text };
    case "select_option":
      return { type: "select_option", agentId: args.agentId, value: args.value };
    case "upload_file": {
      const path = allowedFiles[args.fileKey as "resume" | "coverLetter"];
      if (!path) {
        throw new Error(
          `No stored file available for fileKey "${args.fileKey}" — this candidate has no file on record for it`,
        );
      }
      return { type: "upload_file", agentId: args.agentId, filePath: path };
    }
    case "check_radio":
      return { type: "check_radio", agentId: args.agentId, checked: args.checked };
    case "check_checkbox":
      return { type: "check_checkbox", agentId: args.agentId, checked: args.checked };
    case "scroll":
      return { type: "scroll", agentId: args.agentId, direction: args.direction };
    case "screenshot":
      return { type: "screenshot" };
    case "report_blocker":
      return { type: "report_blocker", reason: args.reason, details: args.details };
    case "done":
      return { type: "done", summary: args.summary };
    default:
      throw new Error(`Unknown tool requested by model: ${name}`);
  }
}

function actionSignature(action: AgentAction): string {
  switch (action.type) {
    case "click":
      return `click:${action.agentId}`;
    case "type_text":
      return `type_text:${action.agentId}:${action.text}`;
    case "select_option":
      return `select_option:${action.agentId}:${action.value}`;
    case "check_radio":
    case "check_checkbox":
      return `${action.type}:${action.agentId}:${action.checked}`;
    case "scroll":
      return `scroll:${action.agentId ?? ""}:${action.direction ?? ""}`;
    case "screenshot":
      return "screenshot"; // repeated screenshots with no other action in between is also a stall
    default:
      return `${action.type}:${Date.now()}`; // report_blocker/done end the run anyway, no need to dedupe
  }
}

export interface RunOutcome {
  finalStatus: "ready_for_review" | "error";
  reason: string;
}

// The core "computer-use-like" loop: snapshot the form, let the model pick
// exactly one action, execute it via Playwright, log it, repeat. Stops on
// done/report_blocker/a classifier-blocked click/step cap/repeated-action
// loop detection — never on the model deciding to "submit", because no such
// tool exists for it to call (see tools.ts).
export async function runFormFillingAgent(jobId: number, page: Page): Promise<RunOutcome> {
  const rateLimit = canStartFormFilling();
  if (!rateLimit.allowed) {
    throw new RateLimitedError(
      `Daily apply cap reached (${rateLimit.usedToday}/${rateLimit.cap}) — try again tomorrow`,
    );
  }

  const job = getJob(jobId);
  const profile = getProfile();
  const materials = getMaterials(jobId);
  if (!job) throw new Error("Job not found");
  if (!profile) throw new Error("Profile not set up");

  const allowedFiles = { resume: profile.resumePdfPath, coverLetter: null as string | null };

  transitionJobStatus(jobId, "form_filling");
  logAuditEntry(jobId, "system", "run_started", null, null, "ok");

  const client = getLlmClient();
  const systemPrompt = buildSystemPrompt(profile, job, materials);

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: systemPrompt },
  ];

  const recentSignatures: string[] = [];
  let nudgeRetries = 0;

  for (let step = 0; step < MAX_STEPS; step++) {
    // Checked every iteration, not just at the start — a challenge can be
    // triggered mid-flow (e.g. by typing too quickly into a field). Never
    // attempt to solve or click through this; just stop and hand off.
    const captchaCheck = await detectCaptchaChallenge(page);
    if (captchaCheck.detected) {
      logAuditEntry(jobId, "system", "captcha_detected", null, captchaCheck.reason, "blocked");
      transitionJobStatus(jobId, "ready_for_review");
      return {
        finalStatus: "ready_for_review",
        reason: `Possible CAPTCHA/verification challenge detected: ${captchaCheck.reason}`,
      };
    }

    const fields = await snapshotForm(page);
    messages.push({
      role: "user",
      content: `Current visible form fields (JSON):\n${JSON.stringify(fields.slice(0, 80))}`,
    });

    const response = await client.chat.completions.create({
      model: FORM_FILL_AGENT_MODEL,
      messages,
      tools: AGENT_TOOLS,
      tool_choice: "auto",
    });

    const assistantMessage = response.choices[0]?.message;
    if (!assistantMessage) {
      transitionJobStatus(jobId, "error");
      logAuditEntry(jobId, "system", "halt_no_response", null, null, "error");
      return { finalStatus: "error", reason: "LLM returned no response" };
    }

    const toolCalls = (assistantMessage.tool_calls?.filter((tc) => tc.type === "function") ??
      []) as OpenAI.Chat.Completions.ChatCompletionMessageFunctionToolCall[];

    if (toolCalls.length === 0) {
      nudgeRetries++;
      if (nudgeRetries > MAX_NUDGE_RETRIES) {
        transitionJobStatus(jobId, "error");
        logAuditEntry(jobId, "system", "halt_no_tool_call", null, null, "error");
        return { finalStatus: "error", reason: "Model repeatedly failed to call a tool" };
      }
      messages.push({ role: "assistant", content: assistantMessage.content ?? "" });
      messages.push({ role: "user", content: "You must call at least one tool. Please retry." });
      continue;
    }

    // Qwen routinely returns several tool calls in one turn (e.g. filling
    // first name, last name, and email together) — all of them must be
    // executed and answered with a matching tool-result message, or the
    // conversation history becomes inconsistent on the next turn.
    messages.push({
      role: "assistant",
      content: assistantMessage.content,
      tool_calls: toolCalls,
    });

    let haltOutcome: RunOutcome | null = null;

    for (let callIndex = 0; callIndex < toolCalls.length; callIndex++) {
      const toolCall = toolCalls[callIndex];
      let action: AgentAction;
      try {
        action = parseAction(toolCall, allowedFiles);
      } catch (err) {
        logAuditEntry(jobId, "agent", toolCall.function.name, null, (err as Error).message, "error");
        messages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: `Error: ${(err as Error).message}`,
        });
        continue;
      }

      const signature = actionSignature(action);
      recentSignatures.push(signature);
      if (recentSignatures.length > MAX_REPEATED_ACTION_SIGNATURE) recentSignatures.shift();
      const isStuck =
        recentSignatures.length === MAX_REPEATED_ACTION_SIGNATURE &&
        recentSignatures.every((s) => s === signature);
      if (isStuck) {
        logAuditEntry(jobId, "system", "halt_stuck_loop", null, signature, "error");
        transitionJobStatus(jobId, "error");
        return { finalStatus: "error", reason: `Detected repeated action loop: ${signature}` };
      }

      // A later action in this same batch can target an element that an
      // earlier action in the batch just invalidated (e.g. typing into one
      // field causes another to re-render). That's a recoverable, expected
      // situation — log it and let the model react on the next snapshot,
      // rather than failing the whole run over one stale reference.
      let result;
      try {
        result = await executeAction(page, action);
      } catch (err) {
        const message = (err as Error).message;
        logAuditEntry(jobId, "agent", action.type, ("agentId" in action ? action.agentId : null) ?? null, message, "error");
        messages.push({ role: "tool", tool_call_id: toolCall.id, content: `Error: ${message}` });
        continue;
      }

      logAuditEntry(
        jobId,
        "agent",
        action.type,
        ("agentId" in action ? action.agentId : null) ?? null,
        result.message,
        result.blocked ? "blocked" : result.ok ? "ok" : "error",
      );

      messages.push({
        role: "tool",
        tool_call_id: toolCall.id,
        content: result.message,
      });

      if (action.type === "done") {
        transitionJobStatus(jobId, "ready_for_review");
        haltOutcome = { finalStatus: "ready_for_review", reason: action.summary };
        break;
      }

      if (action.type === "report_blocker") {
        transitionJobStatus(jobId, "ready_for_review");
        haltOutcome = {
          finalStatus: "ready_for_review",
          reason: `Blocked: ${action.reason} — ${action.details}`,
        };
        break;
      }

      if (result.blocked) {
        // This is the expected, successful end state for a normal run: the
        // agent tried to advance past what the classifier recognized as a
        // terminal submit button, so the run stops here for human review.
        // Any remaining tool calls in this same batch are intentionally
        // left unanswered — we're ending the conversation here regardless.
        transitionJobStatus(jobId, "ready_for_review");
        haltOutcome = { finalStatus: "ready_for_review", reason: result.message };
        break;
      }

      // Opening a combobox (see executor.ts's selectComboboxOption) inserts
      // a whole options listbox into the DOM and shifts everything after
      // it, invalidating the positional agentIds every later action in
      // this same batch was computed against — confirmed against a real
      // application, where the first select_option calls in a batch
      // succeeded and every one after them failed with "no options
      // appeared" because the click landed on a now-stale element. Stop
      // the batch here and let the next turn re-snapshot instead of
      // continuing to act on a layout that's already moved.
      if (action.type === "select_option" && callIndex < toolCalls.length - 1) {
        for (let skipIndex = callIndex + 1; skipIndex < toolCalls.length; skipIndex++) {
          messages.push({
            role: "tool",
            tool_call_id: toolCalls[skipIndex].id,
            content:
              "Skipped: a select_option action earlier in this batch likely changed the page layout. Re-check this field against the next snapshot instead.",
          });
        }
        break;
      }
    }

    if (haltOutcome) return haltOutcome;
  }

  transitionJobStatus(jobId, "error");
  logAuditEntry(jobId, "system", "halt_step_cap", null, String(MAX_STEPS), "error");
  return { finalStatus: "error", reason: `Exceeded max steps (${MAX_STEPS}) without finishing` };
}
