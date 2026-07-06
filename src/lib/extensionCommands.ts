import { detectAtsType, normalizeApplicationUrl } from "./atsUrls.js";
import { logAuditEntry } from "./auditLog.js";
import { getProfile } from "./repo.js";
import { db } from "../db/index.js";

export type ExtensionCommandType = "resolve_linkedin_external_apply" | "open_linkedin_url";
export type LinkedInScrapeMode = "search" | "posting";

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

interface OpenLinkedInUrlPayload {
  windowId: number;
  url: string;
  mode: LinkedInScrapeMode;
}

export interface OpenLinkedInUrlCommand extends BaseExtensionCommand<OpenLinkedInUrlPayload> {
  type: "open_linkedin_url";
}

export type ExtensionCommand = ResolveLinkedInExternalApplyCommand | OpenLinkedInUrlCommand;

// Raw per-card data as scraped from the search results DOM — the same
// shape the old Playwright-based scraper produced. Canonicalizing hrefs
// into deduped /jobs/view/{id}/ urls stays server-side in linkedinSearch.ts,
// not duplicated into the extension's background.js.
export interface LinkedInScrapedSearchLink {
  href: string;
  text: string;
  company: string | null;
  location: string | null;
  previewText: string | null;
  postedLabel: string | null;
  reposted: boolean;
}

// One flattened shape covers both command types' results — this is an
// internal, single-user tool talking to its own extension, so a small
// union-of-optional-fields is simpler to move around than a discriminated
// union that every call site would have to narrow.
export interface ExtensionCommandResult {
  ok: boolean;
  externalUrl?: string | null;
  title?: string | null;
  company?: string | null;
  description?: string | null;
  results?: LinkedInScrapedSearchLink[];
  message?: string | null;
  diagnostic?: string | null;
}

const CLAIM_STALE_MS = 15_000;
const pendingCommands: ExtensionCommand[] = [];
const commandResults = new Map<string, ExtensionCommandResult>();

function makeCommandId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function findReusablePendingResolve(jobId: number | null, linkedinUrl: string): ResolveLinkedInExternalApplyCommand | null {
  return (
    (pendingCommands.find(
      (command) =>
        command.type === "resolve_linkedin_external_apply" &&
        command.completedAt === null &&
        command.payload.jobId === jobId &&
        command.payload.linkedinUrl === linkedinUrl,
    ) as ResolveLinkedInExternalApplyCommand | undefined) ?? null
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

// Every LinkedIn page open (search results or an individual job posting)
// goes through the human's own Chrome, in the window they picked in
// Settings, via the extension — never through this app's separate CDP
// browser. That separate browser has its own cookie jar, which drifts out
// of a logged-in LinkedIn session independently of whether the user is
// still logged in on their real, everyday browser, and pages degrade
// silently (same URL, real title, just missing authenticated-only details)
// rather than always redirecting to a login wall — see linkedinAuth.ts.
export function enqueueOpenLinkedInUrl(windowId: number, url: string, mode: LinkedInScrapeMode): OpenLinkedInUrlCommand {
  const command: OpenLinkedInUrlCommand = {
    id: makeCommandId("open_linkedin"),
    type: "open_linkedin_url",
    payload: { windowId, url, mode },
    createdAt: Date.now(),
    claimedAt: null,
    completedAt: null,
  };
  pendingCommands.push(command);
  return command;
}

export function getNextExtensionCommand(): ExtensionCommand | null {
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
  result: ExtensionCommandResult,
): { command: ExtensionCommand; result: ExtensionCommandResult } | null {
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
): Promise<ExtensionCommandResult | null> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const result = commandResults.get(commandId) ?? null;
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return null;
}
