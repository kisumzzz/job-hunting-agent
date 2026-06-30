import { db } from "../db/index.js";

export type AuditActor = "agent" | "human" | "system";
export type AuditResult = "ok" | "error" | "blocked";

export function logAuditEntry(
  jobId: number,
  actor: AuditActor,
  actionType: string,
  target: string | null,
  valueSummary: string | null,
  result: AuditResult,
): void {
  db.prepare(
    `INSERT INTO audit_log (job_id, actor, action_type, target, value_summary, result)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(jobId, actor, actionType, target, valueSummary, result);
}

export function getAuditLog(jobId: number) {
  return db
    .prepare("SELECT * FROM audit_log WHERE job_id = ? ORDER BY created_at ASC")
    .all(jobId);
}
