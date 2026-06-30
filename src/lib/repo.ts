import { db } from "../db/index.js";
import type { Job, Materials, Profile } from "../types.js";

export function getJob(jobId: number): Job | undefined {
  const row = db.prepare("SELECT * FROM jobs WHERE id = ?").get(jobId) as
    | {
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
    | undefined;
  if (!row) return undefined;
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

export function getProfile(): Profile | undefined {
  const row = db.prepare("SELECT * FROM profile WHERE id = 1").get() as
    | {
        full_name: string;
        email: string;
        phone: string;
        resume_data_json: string;
        resume_pdf_path: string | null;
        cover_letter_template: string;
        default_answers_json: string;
        updated_at: string;
      }
    | undefined;
  if (!row) return undefined;
  return {
    id: 1,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    resumeData: JSON.parse(row.resume_data_json),
    resumePdfPath: row.resume_pdf_path,
    coverLetterTemplate: row.cover_letter_template,
    defaultAnswers: JSON.parse(row.default_answers_json),
    updatedAt: row.updated_at,
  };
}

export function getMaterials(jobId: number): Materials | undefined {
  const row = db.prepare("SELECT * FROM materials WHERE job_id = ?").get(jobId) as
    | {
        id: number;
        job_id: number;
        resume_summary: string | null;
        resume_bullets_json: string | null;
        cover_letter: string | null;
        screening_answers_json: string | null;
        approved_at: string | null;
        created_at: string;
        updated_at: string;
      }
    | undefined;
  if (!row) return undefined;
  return {
    id: row.id,
    jobId: row.job_id,
    resumeSummary: row.resume_summary,
    resumeBullets: row.resume_bullets_json ? JSON.parse(row.resume_bullets_json) : [],
    coverLetter: row.cover_letter,
    screeningAnswers: row.screening_answers_json ? JSON.parse(row.screening_answers_json) : [],
    approvedAt: row.approved_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
