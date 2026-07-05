import { test } from "node:test";
import assert from "node:assert/strict";
import { classifySubmitButton } from "./submitClassifier.js";

// Real terminal-submit button text, captured from actually scraping a live
// Greenhouse posting (see src/browser/scrape.ts test run against
// https://job-boards.greenhouse.io/anthropic/jobs/4461450008 — the scraped
// page text ends with "...Submit application\n\nPowered by"). Lever/Workday/
// LinkedIn entries below reflect well-documented phrasing for those ATSes.
test("blocks known terminal submit buttons across all supported ATS", () => {
  const terminalSamples = [
    "Submit application", // Greenhouse (verified against real scraped posting)
    "Submit Application", // Lever
    "Submit", // Workday final-step button
    "Submit now",
    "Finish and Submit",
    "Send Application",
  ];
  for (const text of terminalSamples) {
    const result = classifySubmitButton({ text });
    assert.equal(result.blocked, true, `expected "${text}" to be blocked`);
  }
});

test("allows known safe multi-page navigation buttons", () => {
  const safeSamples = ["Next", "Continue", "Save & Continue", "Back", "Review", "Edit"];
  for (const text of safeSamples) {
    const result = classifySubmitButton({ text });
    assert.equal(result.blocked, false, `expected "${text}" to be allowed`);
  }
});

// Confirmed against a real Greenhouse posting: the agent clicked a
// combobox's "Toggle flyout" icon button directly, and the default-deny
// policy blocked it as if it were an unrecognized submit button, ending
// the run early even though nothing was actually submittable yet.
test("allows react-select's Toggle flyout icon button", () => {
  const result = classifySubmitButton({ text: "Toggle flyout" });
  assert.equal(result.blocked, false);
});

test("blocks ambiguous/unrecognized button text by default", () => {
  const ambiguousSamples = ["Apply now", "Apply", "Go", "Done", ""];
  for (const text of ambiguousSamples) {
    const result = classifySubmitButton({ text });
    assert.equal(result.blocked, true, `expected ambiguous "${text}" to be blocked by default`);
  }
});

// LinkedIn's "Easy Apply" only opens a modal — it is deliberately handled
// as its own pre-step (see browser/linkedinEasyApply.ts) rather than given
// a special exception here, precisely so the generic click classifier the
// agent loop relies on stays the same default-deny policy everywhere. This
// test exists to catch anyone tempted to "fix" that by special-casing it.
test("does not special-case LinkedIn's Easy Apply button — still blocked by default", () => {
  const result = classifySubmitButton({ text: "Easy Apply" });
  assert.equal(result.blocked, true);
});

test("falls back to ariaLabel when text is empty (icon-only buttons)", () => {
  const result = classifySubmitButton({ text: "", ariaLabel: "Submit application" });
  assert.equal(result.blocked, true);
});

test("is case-insensitive and tolerates extra whitespace", () => {
  const result = classifySubmitButton({ text: "  SUBMIT   APPLICATION  " });
  assert.equal(result.blocked, true);
});
