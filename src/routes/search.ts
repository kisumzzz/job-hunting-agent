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
  LINKEDIN_POSTED_PERIODS,
  type LinkedInPostedPeriod,
} from "../browser/linkedinSearch.js";
import { getJob, getProfile } from "../lib/repo.js";
import { resolveMatchedExternalApplyForJob } from "../lib/extensionMatcher.js";
import { findDuplicateJob } from "../lib/jobDedup.js";
import { scoreJobMatch } from "../lib/jobMatch.js";
import { resolvePostedDate } from "../lib/postedDate.js";
import type { Job } from "../types.js";

export async function searchRoutes(app: FastifyInstance): Promise<void> {
  // Queues candidate jobs for human approval — nothing past this point
  // (description scraping, material generation, form filling) runs
  // automatically. Every result needs an explicit human click before any
  // further processing touches it, per the queued_for_approval gate.
  app.post<{
    Body: {
      jobName?: string;
      location?: string;
      level?: string[];
      keywords?: string;
      period?: string;
    };
  }>(
    "/api/search/linkedin",
    async (request, reply) => {
      const jobName = request.body.jobName?.trim() || request.body.keywords?.trim() || "";
      const location = request.body.location;
      const levels = (request.body.level ?? []).filter((level): level is string => Boolean(level?.trim()));
      const period = (request.body.period ?? "past-24-hours").trim() as LinkedInPostedPeriod;
      if (!jobName) {
        return reply.code(400).send({ error: "jobName is required" });
      }
      if (!LINKEDIN_POSTED_PERIODS.includes(period)) {
        return reply.code(400).send({
          error: `period must be one of: ${LINKEDIN_POSTED_PERIODS.join(", ")}`,
        });
      }

      const rateLimit = canStartLinkedInSearchRun();
      if (!rateLimit.allowed) {
        return reply.code(429).send({
          error: `Daily LinkedIn search run cap reached (${rateLimit.usedToday}/${rateLimit.cap}) — try again tomorrow`,
        });
      }

      let results;
      try {
        const maxResults =
          RATE_LIMITS.LINKEDIN_SEARCH_RESULTS_PER_RUN_CAP <= 0
            ? Number.MAX_SAFE_INTEGER
            : RATE_LIMITS.LINKEDIN_SEARCH_RESULTS_PER_RUN_CAP;
        results = await searchLinkedInJobs(jobName, location, maxResults, levels, period);
      } catch (err) {
        if (err instanceof LinkedInLoginRequiredError) {
          return reply.code(401).send({ error: err.message });
        }
        return reply.code(502).send({ error: `LinkedIn search failed: ${(err as Error).message}` });
      }

      recordLinkedInSearchRun(jobName, results.length);
      const existingJobs = db.prepare("SELECT * FROM jobs ORDER BY created_at DESC").all().map((row: any) => ({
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
        postedDate: row.posted_date,
        reposted: Boolean(row.reposted),
        status: row.status,
        submittedAt: row.submitted_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })) as Job[];

      const profile = getProfile();
      const insertedIds: number[] = [];
      for (const result of results) {
        const matched = resolveMatchedExternalApplyForJob({
          url: result.url,
          title: result.roughTitle,
        });
        const queueUrl = matched?.url ?? result.url;
        const queueAtsType = matched?.atsType ?? "linkedin";
        const queueTitle = matched?.title ?? result.roughTitle;

        const existing =
          (db.prepare("SELECT id FROM jobs WHERE url = ?").get(queueUrl) as { id: number } | undefined) ??
          findDuplicateJob(existingJobs, {
            url: result.url,
            title: queueTitle,
            company: null,
          });
        if (existing) continue; // don't re-queue a job we've already seen

        const match = profile
          ? scoreJobMatch(profile, {
              title: queueTitle,
              location: result.location,
              previewText: result.previewText,
            })
          : { score: null, bucket: null, reasons: [] };

        const postedDate = resolvePostedDate(result.postedLabel);

        const insert = db
          .prepare(
            `INSERT INTO jobs (
               source, url, ats_type, title, company, location, description,
               match_score, match_bucket, match_reasons, posted_label, posted_date, reposted, status
             )
            VALUES (
               'linkedin_search', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued_for_approval'
             )`,
          )
          .run(
            queueUrl,
            queueAtsType,
            queueTitle,
            result.company,
            result.location,
            null,
            match.score,
            match.bucket,
            JSON.stringify(match.reasons),
            result.postedLabel,
            postedDate,
            result.reposted ? 1 : 0,
          );
        const jobId = Number(insert.lastInsertRowid);
        db.prepare(
          "INSERT INTO status_history (job_id, from_status, to_status) VALUES (?, NULL, 'queued_for_approval')",
        ).run(jobId);
        insertedIds.push(jobId);
        existingJobs.push(getJob(jobId) as Job);
      }

      return {
        queuedCount: insertedIds.length,
        totalFound: results.length,
        searchLabel: jobName,
        period,
        jobs: insertedIds.map((id) => getJob(id)),
      };
    },
  );
}
