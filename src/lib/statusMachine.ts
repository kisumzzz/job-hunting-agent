import { db } from "../db/index.js";
import type { JobStatus } from "../types.js";

const VALID_TRANSITIONS: Record<JobStatus, JobStatus[]> = {
  // "submitted" is reachable directly from every other status — the actual
  // submit click always happens by hand, outside this tool entirely, so by
  // the time a human tells us a job is submitted, whatever state it was
  // sitting in here is just stale bookkeeping, not a real blocker.
  //
  // "skipped" is likewise reachable from every other status — a human
  // deciding they no longer want to pursue a job is a valid call at any
  // point in the pipeline, not just before it's been touched.
  queued_for_approval: ["queued", "skipped", "form_filling", "submitted"],
  queued: ["materials_drafted", "materials_approved", "form_filling", "skipped", "error", "submitted"],
  materials_drafted: ["materials_approved", "form_filling", "skipped", "error", "submitted"],
  materials_approved: ["form_filling", "skipped", "error", "submitted"],
  form_filling: ["form_filling", "ready_for_review", "skipped", "error", "submitted"],
  ready_for_review: ["form_filling", "submitted", "skipped", "error"],
  submitted: ["form_filling", "skipped"],
  skipped: ["form_filling", "submitted"],
  error: ["queued", "materials_drafted", "materials_approved", "form_filling", "skipped", "submitted"], // allow direct retry
};

export class InvalidTransitionError extends Error {}

export function transitionJobStatus(jobId: number, toStatus: JobStatus): void {
  const row = db.prepare("SELECT status FROM jobs WHERE id = ?").get(jobId) as
    | { status: JobStatus }
    | undefined;
  if (!row) throw new Error(`Job ${jobId} not found`);

  const fromStatus = row.status;
  if (!VALID_TRANSITIONS[fromStatus].includes(toStatus)) {
    throw new InvalidTransitionError(
      `Cannot transition job ${jobId} from ${fromStatus} to ${toStatus}`,
    );
  }

  const tx = db.transaction(() => {
    // submitted_at previously only got backfilled once at server startup
    // (see db/index.ts's migrate()), from status_history — so marking a
    // job submitted while the server was already running left it NULL
    // until the next restart. Setting it directly on the transition into
    // "submitted" is the actual fix; the startup backfill stays as a
    // one-time repair for rows that predate this.
    if (toStatus === "submitted") {
      db.prepare(
        "UPDATE jobs SET status = ?, submitted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
      ).run(toStatus, jobId);
    } else {
      db.prepare("UPDATE jobs SET status = ?, updated_at = datetime('now') WHERE id = ?").run(
        toStatus,
        jobId,
      );
    }
    db.prepare(
      "INSERT INTO status_history (job_id, from_status, to_status) VALUES (?, ?, ?)",
    ).run(jobId, fromStatus, toStatus);
  });
  tx();
}
