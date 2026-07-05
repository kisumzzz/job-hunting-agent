import test from "node:test";
import assert from "node:assert/strict";
import { scoreJobMatch } from "./jobMatch.js";
import type { Profile } from "../types.js";

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: 1,
    fullName: "Test Candidate",
    email: "test.candidate@example.com",
    phone: "+1 555-555-5555",
    location: "San Jose, CA",
    resumeData: {
      workHistory: [
        { company: "Amazon", title: "SDE", startDate: "", endDate: "", bullets: [] },
      ],
      skills: ["TypeScript", "AWS", "Node.js"],
      education: [],
    },
    resumePdfPath: null,
    preferredWindowId: null,
    preferredExtensionWindowId: null,
    coverLetterTemplate: "",
    defaultAnswers: {},
    updatedAt: "2026-07-05",
    ...overrides,
  };
}

test("scoreJobMatch scores higher when skills and past title overlap", () => {
  const profile = makeProfile();
  const strong = scoreJobMatch(profile, {
    title: "SDE - TypeScript / AWS backend",
    previewText: "Node.js team building on AWS",
    location: "San Jose, CA",
  });
  assert.equal(strong.bucket, "strong_match");
  assert.ok(strong.score > 50);
  assert.ok(strong.reasons.some((r) => r.includes("TypeScript")));
});

test("scoreJobMatch scores low with no keyword overlap", () => {
  const profile = makeProfile();
  const weak = scoreJobMatch(profile, {
    title: "Pastry Chef",
    previewText: "Looking for an experienced baker",
    location: "Paris, France",
  });
  assert.equal(weak.bucket, "unlikely");
});

test("scoreJobMatch returns null bucket when there is no readable text", () => {
  const profile = makeProfile();
  const empty = scoreJobMatch(profile, { title: null });
  assert.equal(empty.bucket, null);
  assert.equal(empty.score, 0);
});

test("scoreJobMatch credits remote listings", () => {
  const profile = makeProfile();
  const remote = scoreJobMatch(profile, {
    title: "Backend Engineer",
    location: "Remote",
  });
  assert.ok(remote.reasons.some((r) => r.includes("Remote")));
});
