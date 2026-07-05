import { detectAtsType, normalizeApplicationUrl } from "../browser/scrape.js";
import { logAuditEntry } from "./auditLog.js";
import { getProfile } from "./repo.js";
import { db } from "../db/index.js";

type ExtensionCommandType = "resolve_linkedin_external_apply";

interface BaseExtensionCommand<TPayload extends object> {
  id: string;
  type: ExtensionCommandType;
  payload: TPayload;
  createdAt: number;
  claimedAt: number | null;
  completedAt: number | null;
}

interface ResolveLinkedInExternalApplyPayload {
  jobId: number | null;
  linkedinUrl: string;
  preferredWindowId: number;
}

export interface ResolveLinkedInExternalApplyCommand
  extends BaseExtensionCommand<ResolveLinkedInExternalApplyPayload> {
  type: "resolve_linkedin_external_apply";
}

export interface ResolveLinkedInExternalApplyResult {
  ok: boolean;
  externalUrl?: string | null;
  title?: string | null;
  message?: string | null;
  diagnostic?: string | null;
}

const CLAIM_STALE_MS = 15_000;
const pendingCommands: ResolveLinkedInExternalApplyCommand[] = [];
const commandResults = new Map<string, ResolveLinkedInExternalApplyResult>();

function makeCommandId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function findReusablePendingResolve(jobId: number | null, linkedinUrl: string): ResolveLinkedInExternalApplyCommand | null {
  return (
    pendingCommands.find(
      (command) =>
        command.type === "resolve_linkedin_external_apply" &&
        command.completedAt === null &&
        command.payload.jobId === jobId &&
        command.payload.linkedinUrl === linkedinUrl,
    ) ?? null
  );
}

export function enqueueResolveLinkedInExternalApply(
  jobId: number | null,
  linkedinUrl: string,
): ResolveLinkedInExternalApplyCommand | null {
  const preferredWindowId = getProfile()?.preferredExtensionWindowId ?? null;
  if (preferredWindowId === null) return null;

  const existing = findReusablePendingResolve(jobId, linkedinUrl);
  if (existing) return existing;

  const command: ResolveLinkedInExternalApplyCommand = {
    id: makeCommandId("resolve_linkedin"),
    type: "resolve_linkedin_external_apply",
    payload: {
      jobId,
      linkedinUrl,
      preferredWindowId,
    },
    createdAt: Date.now(),
    claimedAt: null,
    completedAt: null,
  };
  pendingCommands.push(command);
  return command;
}

export function getNextExtensionCommand(): ResolveLinkedInExternalApplyCommand | null {
  const now = Date.now();
  for (const command of pendingCommands) {
    if (command.completedAt !== null) continue;
    if (command.claimedAt !== null && now - command.claimedAt < CLAIM_STALE_MS) continue;
    command.claimedAt = now;
    return command;
  }
  return null;
}

export function completeExtensionCommand(
  commandId: string,
  result: ResolveLinkedInExternalApplyResult,
): { command: ResolveLinkedInExternalApplyCommand; result: ResolveLinkedInExternalApplyResult } | null {
  const command = pendingCommands.find((item) => item.id === commandId) ?? null;
  if (!command) return null;

  command.completedAt = Date.now();
  commandResults.set(commandId, result);

  if (command.type === "resolve_linkedin_external_apply") {
    const jobId = command.payload.jobId;
    if (jobId !== null && result.ok && result.externalUrl) {
      // Confirmed against a real ArtosAI/Ashby link resolved from a
      // LinkedIn job wrapping click: the extension hands back the job
      // POSTING page (.../artosai/{id}), not the application FORM page
      // (.../artosai/{id}/application) — without normalizing, the agent
      // later navigates to a page with no application fields on it at
      // all. scrapeJobPosting already normalizes for the paste-a-URL
      // intake path; this is the same fix for the extension-resolved path.
      const normalizedUrl = normalizeApplicationUrl(result.externalUrl);
      const atsType = detectAtsType(normalizedUrl);
      db.prepare(
        `UPDATE jobs
            SET url = ?,
                ats_type = ?,
                title = COALESCE(?, title),
                updated_at = datetime('now')
          WHERE id = ?`,
      ).run(normalizedUrl, atsType, result.title ?? null, jobId);
      logAuditEntry(
        jobId,
        "system",
        "extension_resolved_external_apply",
        normalizedUrl,
        [result.message, result.diagnostic].filter(Boolean).join(" | ") || `Extension resolved external apply (${atsType ?? "unknown"})`,
        "ok",
      );
    } else if (jobId !== null) {
      logAuditEntry(
        jobId,
        "system",
        "extension_resolved_external_apply",
        command.payload.linkedinUrl,
        [result.message, result.diagnostic].filter(Boolean).join(" | ") || "Extension could not resolve external apply link",
        "blocked",
      );
    }
  }

  return { command, result };
}

export async function waitForExtensionCommandResult(
  commandId: string,
  timeoutMs = 15_000,
): Promise<ResolveLinkedInExternalApplyResult | null> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const result = commandResults.get(commandId) ?? null;
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return null;
}
