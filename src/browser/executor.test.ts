import { test } from "node:test";
import assert from "node:assert/strict";
import { PLACEHOLDER_LIKE_VALUES, extractShortSelectValue } from "./executor.js";

// Confirmed against a real stuck run: the model requested
// select_option(..., value="Select...") three turns in a row because the
// field snapshot's reported "value" for an unselected combobox used to be
// its own placeholder text — this guard is the backstop against that
// misreading, independent of the snapshot fix itself.
test("flags placeholder-like text as not a real selectable option", () => {
  const samples = ["Select...", "Select", "Select..", "Choose...", "Choose", "Please select", "--"];
  for (const value of samples) {
    assert.ok(PLACEHOLDER_LIKE_VALUES.test(value), `expected "${value}" to be flagged`);
  }
});

test("does not flag real answers that happen to contain similar words", () => {
  const samples = ["Yes", "No", "United States", "Bachelor's Degree", "Select Software Company Inc."];
  for (const value of samples) {
    assert.ok(!PLACEHOLDER_LIKE_VALUES.test(value), `expected "${value}" not to be flagged`);
  }
});

// Confirmed against a real run: the model passed a full screening-answer
// sentence ("Yes — built and deployed a production ReAct-based agentic AI
// system...") as a Yes/No combobox's value, which matches neither "Yes"
// nor "No" in the widget's own filter, so it silently shows zero options —
// looking exactly like a technical failure rather than a value mismatch.
test("extracts a short leading answer from a full sentence", () => {
  assert.equal(
    extractShortSelectValue("Yes — built and deployed a production ReAct-based agentic AI system"),
    "Yes",
  );
  assert.equal(extractShortSelectValue("No — but have deep experience building agents"), "No");
});

test("leaves already-short values alone", () => {
  assert.equal(extractShortSelectValue("United States"), "United States");
  assert.equal(extractShortSelectValue("Yes"), "Yes");
  assert.equal(extractShortSelectValue("Bachelor's Degree"), "Bachelor's Degree");
});
