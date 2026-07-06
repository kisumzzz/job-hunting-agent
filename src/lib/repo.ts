import { db } from "../db/index.js";
import { mergeManagedProfileDefaultAnswers } from "./profileDefaultAnswers.js";
import type { AtsType, Job, JobMatchBucket, Materials, Profile } from "../types.js";
import { applyProfileEnvFallbacks } from "./profileFallbacks.js";

export function getJob(jobId: number): Job | undefined {
  const row = db.prepare("SELECT * FROM jobs WHERE id = ?").get(jobId) as
    | {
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
        posted_date: string | null;
        reposted: number;
        status: Job["status"];
        submitted_at: string | null;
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
  };
}

export function getProfile(): Profile | undefined {
  const row = db.prepare("SELECT * FROM profile WHERE id = 1").get() as
    | {
        full_name: string;
        email: string;
        phone: string;
        location: string | null;
        resume_data_json: string;
        resume_pdf_path: string | null;
        preferred_window_id: number | null;
        preferred_extension_window_id: number | null;
        cover_letter_template: string;
        default_answers_json: string;
        updated_at: string;
      }
    | undefined;
  if (!row) return undefined;
  const resumeData = JSON.parse(row.resume_data_json);
  const defaultAnswers = mergeManagedProfileDefaultAnswers(
    {
      fullName: row.full_name,
      email: row.email,
      phone: row.phone,
      location: row.location ?? "",
      resumeData,
    },
    JSON.parse(row.default_answers_json),
  );
  return applyProfileEnvFallbacks({
    id: 1,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    location: row.location ?? "",
    resumeData,
    resumePdfPath: row.resume_pdf_path,
    preferredWindowId: row.preferred_window_id,
    preferredExtensionWindowId: row.preferred_extension_window_id,
    coverLetterTemplate: row.cover_letter_template,
    defaultAnswers,
    updatedAt: row.updated_at,
  });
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
