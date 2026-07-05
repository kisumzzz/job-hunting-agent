import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import {
  canStartLinkedInSearchRun,
  recordLinkedInSearchRun,
  RATE_LIMITS,
} from "../lib/rateLimiter.js";
import {
  searchLinkedInJobs,
  LinkedInLoginRequiredError,
  InvalidLinkedInSearchInputError,
  buildLinkedInSearchRequest,
} from "../browser/linkedinSearch.js";
import { getJob } from "../lib/repo.js";
import { resolveMatchedExternalApplyForJob } from "../lib/extensionMatcher.js";

export async function searchRoutes(app: FastifyInstance): Promise<void> {
  // Queues candidate jobs for human approval — nothing past this point
  // (description scraping, material generation, form filling) runs
  // automatically. Every result needs an explicit human click before any
  // further processing touches it, per the queued_for_approval gate.
  app.post<{ Body: { jobName?: string; location?: string; level?: string[]; keywords?: string } }>(
    "/api/search/linkedin",
    async (request, reply) => {
      const jobName = request.body.jobName?.trim() || request.body.keywords?.trim() || "";
      const location = request.body.location;
      const level = Array.isArray(request.body.level) ? request.body.level : undefined;
      if (!jobName) {
        return reply.code(400).send({ error: "jobName is required" });
      }

      let searchRequest;
      try {
        searchRequest = buildLinkedInSearchRequest({ jobName, location, level });
      } catch (err) {
        if (err instanceof InvalidLinkedInSearchInputError) {
          return reply.code(400).send({ error: err.message });
        }
        throw err;
      }

      const rateLimit = canStartLinkedInSearchRun();
      if (!rateLimit.allowed) {
        return reply.code(429).send({
          error: `Daily LinkedIn search run cap reached (${rateLimit.usedToday}/${rateLimit.cap}) — try again tomorrow`,
        });
      }

      let results;
      try {
        results = await searchLinkedInJobs(
          { jobName, location, level },
          RATE_LIMITS.LINKEDIN_SEARCH_RESULTS_PER_RUN_CAP,
        );
      } catch (err) {
        if (err instanceof InvalidLinkedInSearchInputError) {
          return reply.code(400).send({ error: err.message });
        }
        if (err instanceof LinkedInLoginRequiredError) {
          return reply.code(401).send({ error: err.message });
        }
        return reply.code(502).send({ error: `LinkedIn search failed: ${(err as Error).message}` });
      }

      recordLinkedInSearchRun(searchRequest.label, results.length);

      const insertedIds: number[] = [];
      for (const result of results) {
        const matched = resolveMatchedExternalApplyForJob({
          url: result.url,
          title: result.roughTitle,
        });
        const queueUrl = matched?.url ?? result.url;
        const queueAtsType = matched?.atsType ?? "linkedin";
        const queueTitle = matched?.title ?? result.roughTitle;

        const existing = db.prepare("SELECT id FROM jobs WHERE url = ?").get(queueUrl) as
          | { id: number }
          | undefined;
        if (existing) continue; // don't re-queue a job we've already seen

        const insert = db
          .prepare(
            `INSERT INTO jobs (
               source, url, ats_type, title, company, location, description,
               match_score, match_bucket, match_reasons, status
             )
             VALUES (
               'linkedin_search', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued_for_approval'
             )`,
          )
          .run(
            queueUrl,
            queueAtsType,
            queueTitle,
            result.company,
            result.location,
            result.previewText,
            result.score,
            result.recommendation,
            JSON.stringify(result.reasons),
          );
        const jobId = Number(insert.lastInsertRowid);
        db.prepare(
          "INSERT INTO status_history (job_id, from_status, to_status) VALUES (?, NULL, 'queued_for_approval')",
        ).run(jobId);
        insertedIds.push(jobId);
      }

      return {
        queuedCount: insertedIds.length,
        totalFound: results.length,
        searchLabel: searchRequest.label,
        searchUrl: searchRequest.searchUrl,
        searchTags: searchRequest.tags,
        jobs: insertedIds.map((id) => getJob(id)),
      };
    },
  );
}
