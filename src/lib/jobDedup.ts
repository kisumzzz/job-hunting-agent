import type { Job, JobStatus } from "../types.js";
import { extractLinkedInJobId } from "./linkedinJobId.js";

function normalizeToken(value: string | null | undefined): string | null {
  if (!value) return null;
  const normalized = value
    .toLowerCase()
    .replace(/\b(linkedin|job application for|hiring)\b/g, " ")
    .replace(/[@|,()]/g, " ")
    .replace(/\bin\s+[a-z\s]+$/i, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return normalized || null;
}

function normalizeCompany(value: string | null | undefined): string | null {
  const normalized = normalizeToken(value);
  if (!normalized) return null;
  return (
    normalized
      .replace(/\b(ai|inc|llc|ltd|corp|corporation|company|co|technologies|technology|labs|systems)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim() || null
  );
}

function inferCompanyAndRole(job: Pick<Job, "title" | "company">): { company: string | null; role: string | null } {
  const explicitCompany = normalizeCompany(job.company);
  const title = job.title?.trim() ?? "";

  const linkedinHiring = /^(.*?)\s+hiring\s+(.*?)\s+in\s+.*?(?:\|\s*linkedin)?$/i.exec(title);
  if (linkedinHiring) {
    return {
      company: explicitCompany ?? normalizeCompany(linkedinHiring[1]),
      role: normalizeToken(linkedinHiring[2]),
    };
  }

  const atPattern = /^(.*?)\s+@\s+(.*?)$/i.exec(title);
  if (atPattern) {
    return {
      company: explicitCompany ?? normalizeCompany(atPattern[2]),
      role: normalizeToken(atPattern[1]),
    };
  }

  const greenhousePattern = /^job application for\s+(.*?)\s+at\s+(.*?)$/i.exec(title);
  if (greenhousePattern) {
    return {
      company: explicitCompany ?? normalizeCompany(greenhousePattern[2]),
      role: normalizeToken(greenhousePattern[1]),
    };
  }

  const linkedinBars = /^(.*?)\s+\|\s+(.*?)\s+\|\s+linkedin$/i.exec(title);
  if (linkedinBars) {
    return {
      company: explicitCompany ?? normalizeCompany(linkedinBars[2]),
      role: normalizeToken(linkedinBars[1]),
    };
  }

  return {
    company: explicitCompany,
    role: normalizeToken(title),
  };
}

export function buildJobFingerprint(job: Pick<Job, "url" | "title" | "company">): string | null {
  const linkedinJobId = extractLinkedInJobId(job.url);
  if (linkedinJobId) return `linkedin:${linkedinJobId}`;

  const { company, role } = inferCompanyAndRole(job);
  if (company && role) return `${company}::${role}`;
  return null;
}

function duplicateFingerprintsFor(job: Pick<Job, "url" | "title" | "company">): string[] {
  const fingerprints = new Set<string>();
  const direct = buildJobFingerprint(job);
  if (direct) fingerprints.add(direct);

  const linkedinJobId = extractLinkedInJobId(job.url);
  const { company, role } = inferCompanyAndRole(job);
  if (linkedinJobId && company && role) {
    fingerprints.add(`${company}::${role}`);
  }

  return Array.from(fingerprints);
}

export function jobsAreLikelyDuplicates(
  a: Pick<Job, "url" | "title" | "company">,
  b: Pick<Job, "url" | "title" | "company">,
): boolean {
  const aFingerprints = duplicateFingerprintsFor(a);
  const bFingerprints = new Set(duplicateFingerprintsFor(b));
  return aFingerprints.some((fingerprint) => bFingerprints.has(fingerprint));
}

const STATUS_RANK: Record<JobStatus, number> = {
  queued_for_approval: 1,
  queued: 2,
  materials_drafted: 3,
  materials_approved: 4,
  form_filling: 5,
  ready_for_review: 6,
  submitted: 7,
  skipped: 0,
  error: 2,
};

function preferredJob(a: Job, b: Job): Job {
  const aRank = STATUS_RANK[a.status];
  const bRank = STATUS_RANK[b.status];
  if (aRank !== bRank) return aRank > bRank ? a : b;
  if ((a.atsType === "linkedin") !== (b.atsType === "linkedin")) {
    return a.atsType !== "linkedin" ? a : b;
  }
  return a.id <= b.id ? a : b;
}

export function dedupeJobs(jobs: Job[]): Job[] {
  const deduped: Job[] = [];
  for (const job of jobs) {
    const existingIndex = deduped.findIndex((candidate) => jobsAreLikelyDuplicates(candidate, job));
    if (existingIndex === -1) {
      deduped.push(job);
      continue;
    }
    deduped[existingIndex] = preferredJob(deduped[existingIndex], job);
  }
  return deduped;
}

export function findDuplicateJob(jobs: Job[], candidate: Pick<Job, "url" | "title" | "company">): Job | undefined {
  return jobs.find((job) => jobsAreLikelyDuplicates(job, candidate));
}
