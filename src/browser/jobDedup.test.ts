import test from "node:test";
import assert from "node:assert/strict";
import type { Job } from "../types.js";
import { buildJobFingerprint, dedupeJobs, jobsAreLikelyDuplicates } from "../lib/jobDedup.js";

function makeJob(overrides: Partial<Job>): Job {
  return {
    id: 1,
    source: "manual_url",
    url: "https://example.com/job",
    atsType: null,
    title: "Example Role",
    company: "Example",
    location: null,
    description: null,
    matchScore: null,
    matchBucket: null,
    matchReasons: [],
    postedLabel: null,
    postedDate: null,
    reposted: false,
    status: "queued",
    submittedAt: null,
    createdAt: "2026-07-05",
    updatedAt: "2026-07-05",
    ...overrides,
  };
}

test("buildJobFingerprint uses linkedin job id when available", () => {
  assert.equal(
    buildJobFingerprint(
      makeJob({
        url: "https://www.linkedin.com/jobs/view/4325251054/",
        title: "1Sphere AI hiring Platform Engineer in Oakland, CA | LinkedIn",
        company: null,
      }),
    ),
    "linkedin:4325251054",
  );
});

test("jobsAreLikelyDuplicates matches linkedin and external versions of the same role", () => {
  const linkedinJob = makeJob({
    id: 39,
    url: "https://www.linkedin.com/jobs/view/4325251054/",
    atsType: "linkedin",
    title: "1Sphere AI hiring Platform Engineer in Oakland, CA | LinkedIn",
    company: null,
    status: "materials_approved",
  });
  const ashbyJob = makeJob({
    id: 44,
    source: "linkedin_search",
    url: "https://jobs.ashbyhq.com/1sphere/f246b5aa-470f-4329-ae46-3ef9137ba12c/application?utm_source=xP97qVgLMV",
    atsType: "ashby",
    title: "Platform Engineer @ 1Sphere AI",
    company: "1sphere",
    status: "error",
  });

  assert.equal(jobsAreLikelyDuplicates(linkedinJob, ashbyJob), true);
});

test("dedupeJobs keeps the more advanced duplicate job", () => {
  const jobs = [
    makeJob({
      id: 39,
      url: "https://www.linkedin.com/jobs/view/4325251054/",
      atsType: "linkedin",
      title: "1Sphere AI hiring Platform Engineer in Oakland, CA | LinkedIn",
      company: null,
      status: "materials_approved",
    }),
    makeJob({
      id: 44,
      source: "linkedin_search",
      url: "https://jobs.ashbyhq.com/1sphere/f246b5aa-470f-4329-ae46-3ef9137ba12c/application?utm_source=xP97qVgLMV",
      atsType: "ashby",
      title: "Platform Engineer @ 1Sphere AI",
      company: "1sphere",
      status: "error",
    }),
  ];

  const deduped = dedupeJobs(jobs);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0]?.id, 39);
});
