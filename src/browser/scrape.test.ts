import { test } from "node:test";
import assert from "node:assert/strict";
import { detectAtsType, normalizeApplicationUrl } from "./scrape.js";

test("detectAtsType identifies supported ATS hosts including ashby", () => {
  assert.equal(detectAtsType("https://jobs.ashbyhq.com/company/123/application"), "ashby");
  assert.equal(detectAtsType("https://jobs.gem.com/company/job-id"), "gem");
  assert.equal(detectAtsType("https://job-boards.greenhouse.io/affirm/jobs/7778204003"), "greenhouse");
  assert.equal(detectAtsType("https://jobs.lever.co/snaplogic/a7fce63d/apply"), "lever");
  assert.equal(detectAtsType("https://www.linkedin.com/jobs/view/123"), "linkedin");
});

test("detectAtsType returns null for unknown hosts", () => {
  assert.equal(detectAtsType("https://example.com/jobs/123"), null);
});

test("normalizeApplicationUrl upgrades Ashby job pages to application pages", () => {
  assert.equal(
    normalizeApplicationUrl("https://jobs.ashbyhq.com/1sphere/f246b5aa-470f-4329-ae46-3ef9137ba12c?utm_source=xP97qVgLMV"),
    "https://jobs.ashbyhq.com/1sphere/f246b5aa-470f-4329-ae46-3ef9137ba12c/application?utm_source=xP97qVgLMV",
  );
  assert.equal(
    normalizeApplicationUrl("https://jobs.ashbyhq.com/1sphere/f246b5aa-470f-4329-ae46-3ef9137ba12c/application?utm_source=xP97qVgLMV"),
    "https://jobs.ashbyhq.com/1sphere/f246b5aa-470f-4329-ae46-3ef9137ba12c/application?utm_source=xP97qVgLMV",
  );
});
