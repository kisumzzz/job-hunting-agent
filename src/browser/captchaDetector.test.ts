import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesChallengeText } from "./captchaDetector.js";

test("flags known CAPTCHA/verification challenge phrasing", () => {
  const samples = [
    "Please verify you're human before continuing.",
    "I'm not a robot",
    "Complete the security check to proceed",
    "We've detected unusual activity on your account",
    "Security verification required",
  ];
  for (const text of samples) {
    assert.notEqual(matchesChallengeText(text), null, `expected "${text}" to match`);
  }
});

test("does not flag ordinary job application page text", () => {
  const samples = [
    "Submit application",
    "First Name* Last Name* Email* Phone*",
    "We are an equal opportunity employer",
    "Why do you want to work at this company?",
  ];
  for (const text of samples) {
    assert.equal(matchesChallengeText(text), null, `expected "${text}" not to match`);
  }
});
