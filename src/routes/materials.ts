import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { transitionJobStatus, InvalidTransitionError } from "../lib/statusMachine.js";
import { generateMaterials } from "../agent/materialGenerator.js";
import { getJob, getMaterials, getProfile } from "../lib/repo.js";

export async function materialsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/jobs/:id/materials", async (request, reply) => {
    const jobId = Number((request.params as { id: string }).id);
    const materials = getMaterials(jobId);
    if (!materials) return reply.code(404).send({ error: "No materials drafted yet for this job" });
    return materials;
  });

  // Single non-agentic Claude call: profile + job description -> structured
  // draft materials. Nothing here touches the browser or the live application
  // form — that only happens when the human later runs the filler.
  app.post("/api/jobs/:id/materials/generate", async (request, reply) => {
    const jobId = Number((request.params as { id: string }).id);
    const job = getJob(jobId);
    const profile = getProfile();
    if (!job) return reply.code(400).send({ error: "Job not found" });
    if (!profile) return reply.code(400).send({ error: "Profile not set up yet — fill it in on the settings page first" });

    let generated;
    try {
      generated = await generateMaterials(profile, job);
    } catch (err) {
      return reply.code(502).send({ error: `Material generation failed: ${(err as Error).message}` });
    }

    const existing = db.prepare("SELECT id FROM materials WHERE job_id = ?").get(jobId) as
      | { id: number }
      | undefined;

    if (existing) {
      db.prepare(
        `UPDATE materials SET resume_summary = ?, resume_bullets_json = ?, cover_letter = ?,
           screening_answers_json = ?, approved_at = datetime('now'), updated_at = datetime('now')
         WHERE job_id = ?`,
      ).run(
        generated.resumeSummary,
        JSON.stringify(generated.resumeBullets),
        generated.coverLetter,
        JSON.stringify(generated.screeningAnswers),
        jobId,
      );
    } else {
      db.prepare(
        `INSERT INTO materials (job_id, resume_summary, resume_bullets_json, cover_letter, screening_answers_json)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(
        jobId,
        generated.resumeSummary,
        JSON.stringify(generated.resumeBullets),
        generated.coverLetter,
        JSON.stringify(generated.screeningAnswers),
      );
    }

    if (job.status === "queued") {
      transitionJobStatus(jobId, "materials_approved");
    } else if (job.status === "materials_drafted") {
      transitionJobStatus(jobId, "materials_approved");
    }

    return getMaterials(jobId);
  });

  // Human edits keep the job runnable — no separate approval click required.
  app.put<{
    Body: {
      resumeSummary: string;
      resumeBullets: string[];
      coverLetter: string;
      screeningAnswers: Array<{ question: string; answer: string }>;
    };
  }>("/api/jobs/:id/materials", async (request, reply) => {
    const jobId = Number((request.params as { id: string }).id);
    const { resumeSummary, resumeBullets, coverLetter, screeningAnswers } = request.body;

    const existing = db.prepare("SELECT id FROM materials WHERE job_id = ?").get(jobId) as
      | { id: number }
      | undefined;
    if (!existing) return reply.code(404).send({ error: "No materials to edit — generate first" });

    db.prepare(
      `UPDATE materials SET resume_summary = ?, resume_bullets_json = ?, cover_letter = ?,
         screening_answers_json = ?, approved_at = datetime('now'), updated_at = datetime('now')
       WHERE job_id = ?`,
    ).run(resumeSummary, JSON.stringify(resumeBullets), coverLetter, JSON.stringify(screeningAnswers), jobId);

    const job = getJob(jobId);
    if (job?.status === "queued") {
      transitionJobStatus(jobId, "materials_approved");
    } else if (job?.status === "materials_drafted") {
      transitionJobStatus(jobId, "materials_approved");
    }

    return getMaterials(jobId);
  });

  // Kept for backward compatibility with older UI calls; approval is now implicit.
  app.post("/api/jobs/:id/materials/approve", async (request, reply) => {
    const jobId = Number((request.params as { id: string }).id);
    const materialsRow = db.prepare("SELECT id FROM materials WHERE job_id = ?").get(jobId) as
      | { id: number }
      | undefined;
    if (!materialsRow) return reply.code(404).send({ error: "No materials to approve" });

    const job = getJob(jobId);
    if (!job) return reply.code(404).send({ error: "Job not found" });

    if (job.status !== "materials_approved") {
      try {
        transitionJobStatus(jobId, "materials_approved");
      } catch (err) {
        if (err instanceof InvalidTransitionError) {
          return reply.code(409).send({ error: err.message });
        }
        throw err;
      }
    }

    db.prepare("UPDATE materials SET approved_at = datetime('now') WHERE job_id = ?").run(jobId);
    return { ok: true };
  });
}
