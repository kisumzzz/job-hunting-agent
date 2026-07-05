import type { FastifyInstance } from "fastify";
import { getBrowserContext } from "../browser/context.js";
import { openLinkedInEasyApply } from "../browser/linkedinEasyApply.js";
import { runFormFillingAgent, RateLimitedError } from "../agent/loop.js";
import { transitionJobStatus, InvalidTransitionError } from "../lib/statusMachine.js";
import { logAuditEntry, getAuditLog } from "../lib/auditLog.js";
import { getJob, getProfile } from "../lib/repo.js";
import { getMissingRequiredProfileFields } from "../lib/profileFallbacks.js";

export async function runRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/jobs/:id/audit-log", async (request) => {
    const jobId = Number((request.params as { id: string }).id);
    return getAuditLog(jobId);
  });

  // Starts the browser agent loop on this job's application form. The
  // browser window this opens is always visible — the human is meant to be
  // watching, and is the one who clicks the real submit button once the
  // run reaches ready_for_review.
  app.post("/api/jobs/:id/run", async (request, reply) => {
    const jobId = Number((request.params as { id: string }).id);
    const job = getJob(jobId);
    const profile = getProfile();
    if (!job) return reply.code(404).send({ error: "Job not found" });
    if (!profile) {
      return reply.code(400).send({ error: "Profile not set up yet. Fill it in on the settings page first." });
    }

    const missingFields = getMissingRequiredProfileFields(profile);
    if (missingFields.length > 0) {
      return reply.code(400).send({
        error:
          `Candidate profile is missing required fields: ${missingFields.join(", ")}. ` +
          `Save them in Settings or set PROFILE_FULL_NAME / PROFILE_EMAIL in .env.`,
      });
    }

    const context = await getBrowserContext();
    const page = await context.newPage();
    try {
      await page.goto(job.url, { waitUntil: "domcontentloaded", timeout: 30000 });

      if (job.atsType === "linkedin") {
        const easyApply = await openLinkedInEasyApply(page);
        logAuditEntry(jobId, "system", "open_easy_apply", null, easyApply.message, easyApply.opened ? "ok" : "error");
        if (!easyApply.opened) {
          return reply.code(422).send({ error: easyApply.message });
        }
      }

      const outcome = await runFormFillingAgent(jobId, page);
      return outcome;
    } catch (err) {
      if (err instanceof RateLimitedError) {
        return reply.code(429).send({ error: err.message });
      }
      logAuditEntry(jobId, "system", "run_error", null, (err as Error).message, "error");
      return reply.code(500).send({ error: `Agent run failed: ${(err as Error).message}` });
    }
    // Deliberately not closing `page` — it stays open in the visible browser
    // so the human can review and submit it themselves.
  });

  // The one authoritative action that marks a job submitted: the human
  // saying so, after reviewing it themselves in the real browser. The tool
  // never sets this status on its own.
  app.post("/api/jobs/:id/mark-submitted", async (request, reply) => {
    const jobId = Number((request.params as { id: string }).id);
    try {
      transitionJobStatus(jobId, "submitted");
    } catch (err) {
      if (err instanceof InvalidTransitionError) {
        return reply.code(409).send({ error: err.message });
      }
      throw err;
    }
    logAuditEntry(jobId, "human", "mark_submitted", null, null, "ok");
    return { ok: true };
  });
}
