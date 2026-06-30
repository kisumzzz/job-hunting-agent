import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { canStartFormFilling, canStartLinkedInSearchRun } from "../lib/rateLimiter.js";
import { scrapeJobPosting } from "../browser/scrape.js";
import { getJob } from "../lib/repo.js";
import { transitionJobStatus, InvalidTransitionError } from "../lib/statusMachine.js";
import type { Job } from "../types.js";

interface JobRow {
  id: number;
  source: Job["source"];
  url: string;
  ats_type: string | null;
  title: string | null;
  company: string | null;
  description: string | null;
  status: Job["status"];
  created_at: string;
  updated_at: string;
}

function rowToJob(row: JobRow): Job {
  return {
    id: row.id,
    source: row.source,
    url: row.url,
    atsType: row.ats_type,
    title: row.title,
    company: row.company,
    description: row.description,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function jobsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/jobs", async () => {
    const rows = db.prepare("SELECT * FROM jobs ORDER BY created_at DESC").all() as JobRow[];
    return rows.map(rowToJob);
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

    let scraped;
    try {
      scraped = await scrapeJobPosting(url);
    } catch (err) {
      return reply.code(502).send({ error: `Failed to open/scrape URL: ${(err as Error).message}` });
    }

    const insert = db
      .prepare(
        `INSERT INTO jobs (source, url, ats_type, title, company, description, status)
         VALUES ('manual_url', ?, ?, ?, ?, ?, 'queued')`,
      )
      .run(url, scraped.atsType, scraped.title, scraped.company, scraped.description);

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

    let scraped;
    try {
      scraped = await scrapeJobPosting(job.url);
    } catch (err) {
      return reply.code(502).send({ error: `Failed to scrape URL: ${(err as Error).message}` });
    }

    db.prepare(
      "UPDATE jobs SET title = ?, company = ?, description = ?, updated_at = datetime('now') WHERE id = ?",
    ).run(scraped.title, scraped.company, scraped.description, jobId);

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
