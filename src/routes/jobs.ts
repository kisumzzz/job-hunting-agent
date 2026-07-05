import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { canStartFormFilling, canStartLinkedInSearchRun } from "../lib/rateLimiter.js";
import { detectAtsType, normalizeApplicationUrl, scrapeJobPosting } from "../browser/scrape.js";
import { getJob } from "../lib/repo.js";
import { transitionJobStatus, InvalidTransitionError } from "../lib/statusMachine.js";
import type { AtsType, Job, JobMatchBucket } from "../types.js";
import { resolveMatchedExternalApplyForJob } from "../lib/extensionMatcher.js";
import { dedupeJobs, findDuplicateJob } from "../lib/jobDedup.js";
import {
  enqueueResolveLinkedInExternalApply,
  waitForExtensionCommandResult,
} from "../lib/extensionCommands.js";

interface JobRow {
  id: number;
  source: Job["source"];
  url: string;
  ats_type: AtsType;
  title: string | null;
  company: string | null;
  location: string | null;
  description: string | null;
  match_score: number | null;
  match_bucket: JobMatchBucket;
  match_reasons: string | null;
  posted_label: string | null;
  reposted: number;
  status: Job["status"];
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
}

async function tryResolveLinkedInExternalApply(jobId: number, linkedinUrl: string): Promise<{
  url: string;
  atsType: AtsType;
  reason: string | null;
}> {
  return tryResolveLinkedInExternalApplyWithoutJob(linkedinUrl, jobId);
}

async function tryResolveLinkedInExternalApplyWithoutJob(
  linkedinUrl: string,
  jobId: number | null = null,
): Promise<{
  url: string;
  atsType: AtsType;
  reason: string | null;
}> {
  const command = enqueueResolveLinkedInExternalApply(jobId, linkedinUrl);
  if (!command) {
    return { url: linkedinUrl, atsType: "linkedin", reason: "No preferred extension window is configured" };
  }

  const result = await waitForExtensionCommandResult(command.id, 15_000);
  if (result?.ok && result.externalUrl) {
    // See extensionCommands.ts's completeExtensionCommand for why this
    // needs normalizing (Ashby's job-posting URL vs its application-form
    // URL) — this is a second, separate path that resolves the same kind
    // of link synchronously rather than via that async completion callback.
    const normalizedUrl = normalizeApplicationUrl(result.externalUrl);
    return {
      url: normalizedUrl,
      atsType: detectAtsType(normalizedUrl),
      reason: [result.message, result.diagnostic].filter(Boolean).join(" | ") || null,
    };
  }

  return {
    url: linkedinUrl,
    atsType: "linkedin",
    reason:
      [result?.message, result?.diagnostic].filter(Boolean).join(" | ") ||
      "Extension could not resolve an external apply link from LinkedIn",
  };
}

function rowToJob(row: JobRow): Job {
  return {
    id: row.id,
    source: row.source,
    url: row.url,
    atsType: row.ats_type,
    title: row.title,
    company: row.company,
    location: row.location,
    description: row.description,
    matchScore: row.match_score,
    matchBucket: row.match_bucket,
    matchReasons: row.match_reasons ? JSON.parse(row.match_reasons) : [],
    postedLabel: row.posted_label,
    reposted: Boolean(row.reposted),
    status: row.status,
    submittedAt: row.submitted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function jobsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/jobs", async () => {
    const rows = db.prepare("SELECT * FROM jobs ORDER BY created_at DESC").all() as JobRow[];
    return dedupeJobs(rows.map(rowToJob));
  });

  app.get("/api/jobs/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const job = getJob(id);
    if (!job) return reply.code(404).send({ error: "Job not found" });
    return job;
  });

  // Paste-a-single-URL intake: this is a one-page, human-chosen action
  // (no batch enumeration involved), so it goes straight to "queued" rather
  // than through the queued_for_approval gate that LinkedIn search results
  // require.
  app.post<{ Body: { url: string } }>("/api/jobs", async (request, reply) => {
    const { url } = request.body;
    if (!url || !/^https?:\/\//.test(url)) {
      return reply.code(400).send({ error: "A valid http(s) URL is required" });
    }

    let intakeUrl = normalizeApplicationUrl(url);
    let intakeAtsType = detectAtsType(intakeUrl);
    if (intakeAtsType === "linkedin") {
      const matched = resolveMatchedExternalApplyForJob({ url, title: null });
      if (matched?.url) {
        intakeUrl = normalizeApplicationUrl(matched.url);
        intakeAtsType = matched.atsType;
      } else {
        const resolved = await tryResolveLinkedInExternalApplyWithoutJob(url);
        if (resolved.atsType === "linkedin") {
          return reply.code(422).send({
            error: `Failed to resolve external apply from LinkedIn: ${resolved.reason ?? "unknown reason"}`,
          });
        }
        intakeUrl = normalizeApplicationUrl(resolved.url);
        intakeAtsType = detectAtsType(intakeUrl);
      }
    }

    let scraped;
    try {
      scraped = await scrapeJobPosting(intakeUrl);
    } catch (err) {
      return reply.code(502).send({ error: `Failed to open/scrape URL: ${(err as Error).message}` });
    }

    const duplicate = findDuplicateJob(
      (db.prepare("SELECT * FROM jobs ORDER BY created_at DESC").all() as JobRow[]).map(rowToJob),
      {
        url: intakeUrl,
        title: scraped.title,
        company: scraped.company,
      },
    );
    if (duplicate) {
      return reply.code(200).send(duplicate);
    }

    const insert = db
      .prepare(
        `INSERT INTO jobs (source, url, ats_type, title, company, description, status)
         VALUES ('manual_url', ?, ?, ?, ?, ?, 'queued')`,
      )
      .run(intakeUrl, scraped.atsType ?? intakeAtsType, scraped.title, scraped.company, scraped.description);

    const jobId = Number(insert.lastInsertRowid);
    db.prepare(
      "INSERT INTO status_history (job_id, from_status, to_status) VALUES (?, NULL, 'queued')",
    ).run(jobId);

    return reply.code(201).send(getJob(jobId));
  });

  // The human-approval gate for LinkedIn search results: only after this
  // click does the job get its full description scraped and become
  // eligible for material generation. Search itself never auto-advances a
  // result past queued_for_approval.
  app.post("/api/jobs/:id/approve-search-result", async (request, reply) => {
    const jobId = Number((request.params as { id: string }).id);
    const job = getJob(jobId);
    if (!job) return reply.code(404).send({ error: "Job not found" });
    if (job.status !== "queued_for_approval") {
      return reply.code(409).send({ error: `Job must be queued_for_approval (current: ${job.status})` });
    }

    let scrapeUrl = normalizeApplicationUrl(job.url);
    let scrapeAtsType = job.atsType ?? detectAtsType(job.url);
    if (scrapeAtsType === "linkedin") {
      const matched = resolveMatchedExternalApplyForJob(job);
      if (matched?.url) {
        scrapeUrl = normalizeApplicationUrl(matched.url);
        scrapeAtsType = matched.atsType;
      } else {
        const resolved = await tryResolveLinkedInExternalApply(jobId, job.url);
        if (resolved.atsType === "linkedin") {
          return reply.code(422).send({
            error: `Failed to resolve external apply from LinkedIn: ${resolved.reason ?? "unknown reason"}`,
          });
        }
        scrapeUrl = normalizeApplicationUrl(resolved.url);
        scrapeAtsType = detectAtsType(scrapeUrl);
      }
    }

    let scraped;
    try {
      scraped = await scrapeJobPosting(scrapeUrl);
    } catch (err) {
      return reply.code(502).send({ error: `Failed to scrape URL: ${(err as Error).message}` });
    }

    db.prepare(
      "UPDATE jobs SET url = ?, ats_type = ?, title = ?, company = ?, description = ?, updated_at = datetime('now') WHERE id = ?",
    ).run(scrapeUrl, scraped.atsType ?? scrapeAtsType, scraped.title, scraped.company, scraped.description, jobId);

    transitionJobStatus(jobId, "queued");
    return getJob(jobId);
  });

  // Reject a job at any point before it's been submitted (e.g. a search
  // result the human doesn't actually want to pursue).
  app.post("/api/jobs/:id/skip", async (request, reply) => {
    const jobId = Number((request.params as { id: string }).id);
    try {
      transitionJobStatus(jobId, "skipped");
    } catch (err) {
      if (err instanceof InvalidTransitionError) {
        return reply.code(409).send({ error: err.message });
      }
      throw err;
    }
    return getJob(jobId);
  });

  app.get("/api/rate-limits", async () => {
    return {
      apply: canStartFormFilling(),
      linkedinSearch: canStartLinkedInSearchRun(),
    };
  });
}
