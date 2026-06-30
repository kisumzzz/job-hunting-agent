import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import {
  canStartLinkedInSearchRun,
  recordLinkedInSearchRun,
  RATE_LIMITS,
} from "../lib/rateLimiter.js";
import { searchLinkedInJobs, LinkedInLoginRequiredError } from "../browser/linkedinSearch.js";
import { getJob } from "../lib/repo.js";

export async function searchRoutes(app: FastifyInstance): Promise<void> {
  // Queues candidate jobs for human approval — nothing past this point
  // (description scraping, material generation, form filling) runs
  // automatically. Every result needs an explicit human click before any
  // further processing touches it, per the queued_for_approval gate.
  app.post<{ Body: { keywords: string; location?: string } }>(
    "/api/search/linkedin",
    async (request, reply) => {
      const { keywords, location } = request.body;
      if (!keywords?.trim()) {
        return reply.code(400).send({ error: "keywords is required" });
      }

      const rateLimit = canStartLinkedInSearchRun();
      if (!rateLimit.allowed) {
        return reply.code(429).send({
          error: `Daily LinkedIn search run cap reached (${rateLimit.usedToday}/${rateLimit.cap}) — try again tomorrow`,
        });
      }

      let results;
      try {
        results = await searchLinkedInJobs(keywords, location, RATE_LIMITS.LINKEDIN_SEARCH_RESULTS_PER_RUN_CAP);
      } catch (err) {
        if (err instanceof LinkedInLoginRequiredError) {
          return reply.code(401).send({ error: err.message });
        }
        return reply.code(502).send({ error: `LinkedIn search failed: ${(err as Error).message}` });
      }

      recordLinkedInSearchRun(keywords, results.length);

      const insertedIds: number[] = [];
      for (const result of results) {
        const existing = db.prepare("SELECT id FROM jobs WHERE url = ?").get(result.url) as
          | { id: number }
          | undefined;
        if (existing) continue; // don't re-queue a job we've already seen

        const insert = db
          .prepare(
            `INSERT INTO jobs (source, url, ats_type, title, status)
             VALUES ('linkedin_search', ?, 'linkedin', ?, 'queued_for_approval')`,
          )
          .run(result.url, result.roughTitle);
        const jobId = Number(insert.lastInsertRowid);
        db.prepare(
          "INSERT INTO status_history (job_id, from_status, to_status) VALUES (?, NULL, 'queued_for_approval')",
        ).run(jobId);
        insertedIds.push(jobId);
      }

      return { queuedCount: insertedIds.length, totalFound: results.length, jobs: insertedIds.map((id) => getJob(id)) };
    },
  );
}
