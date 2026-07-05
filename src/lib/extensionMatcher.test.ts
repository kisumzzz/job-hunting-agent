import test from "node:test";
import assert from "node:assert/strict";

import {
  extractCompanyHintFromLinkedInTitle,
  companyMatchScore,
  resolveMatchedExternalApplyForJob,
} from "./extensionMatcher.js";
import { db } from "../db/index.js";

test("extractCompanyHintFromLinkedInTitle pulls company names from LinkedIn job titles", () => {
  assert.equal(
    extractCompanyHintFromLinkedInTitle("Platform Engineer | 1Sphere AI | LinkedIn"),
    "1sphere",
  );
  assert.equal(
    extractCompanyHintFromLinkedInTitle("Software Engineer - Core Services | Snorkel AI | LinkedIn"),
    "snorkel",
  );
});

test("companyMatchScore favors url/title candidates that contain the company name", () => {
  assert.ok(
    companyMatchScore(
      "1sphere",
      "https://boards.greenhouse.io/1sphere/jobs/123",
      "Job Application for Platform Engineer at 1Sphere AI",
    ) > 0,
  );
  assert.equal(
    companyMatchScore(
      "1sphere",
      "https://job-boards.greenhouse.io/snorkelai/jobs/5984577004",
      "Job Application for Software Engineer at Snorkel AI",
    ),
    0,
  );
});

test("resolveMatchedExternalApplyForJob does not fuzzy-match without an exact LinkedIn job tab", () => {
  db.prepare("DELETE FROM extension_tabs").run();
  db.prepare("DELETE FROM extension_windows").run();
  db.prepare("INSERT OR REPLACE INTO profile (id, preferred_extension_window_id) VALUES (1, 999)").run();
  db.prepare(
    "INSERT INTO extension_windows (window_id, focused, window_type, raw_json, last_seen_at) VALUES (999, 1, 'normal', '{}', datetime('now'))",
  ).run();
  db.prepare(
    "INSERT INTO extension_tabs (tab_id, window_id, url, title, active, raw_json) VALUES (?, ?, ?, ?, ?, '{}')",
  ).run(
    1,
    999,
    "https://www.linkedin.com/jobs/view/1111111111/",
    "Different Role | Other Company | LinkedIn",
    1,
  );
  db.prepare(
    "INSERT INTO extension_tabs (tab_id, window_id, url, title, active, raw_json) VALUES (?, ?, ?, ?, ?, '{}')",
  ).run(
    2,
    999,
    "https://job-boards.greenhouse.io/example/jobs/123",
    "Job Application for Different Role at Other Company",
    0,
  );

  assert.equal(
    resolveMatchedExternalApplyForJob({
      url: "https://www.linkedin.com/jobs/view/2222222222/",
      title: "Software Engineer | Example | LinkedIn",
    }),
    null,
  );
});
