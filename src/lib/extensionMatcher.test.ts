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
  // This test runs against the real (single, file-backed) app.db — there is
  // no isolated test database. It must snapshot and restore every row it
  // touches; it previously used INSERT OR REPLACE on profile(id=1), which
  // silently reset every OTHER profile column (name/email/resume/default
  // answers) to its empty default, and unconditionally deleted all real
  // extension_windows/extension_tabs rows without restoring them. Fixture
  // ids are namespaced far outside real Chrome tab/window id ranges to
  // avoid colliding with genuinely synced rows during the snapshot window.
  const FIXTURE_WINDOW_ID = 999_000_001;
  const FIXTURE_TAB_ID_1 = 999_000_001;
  const FIXTURE_TAB_ID_2 = 999_000_002;

  const originalProfile = db
    .prepare("SELECT preferred_extension_window_id FROM profile WHERE id = 1")
    .get() as { preferred_extension_window_id: number | null } | undefined;

  try {
    db.prepare("INSERT OR IGNORE INTO profile (id) VALUES (1)").run();
    db.prepare("UPDATE profile SET preferred_extension_window_id = ? WHERE id = 1").run(FIXTURE_WINDOW_ID);
    db.prepare(
      "INSERT INTO extension_windows (window_id, focused, window_type, raw_json, last_seen_at) VALUES (?, 1, 'normal', '{}', datetime('now'))",
    ).run(FIXTURE_WINDOW_ID);
    db.prepare(
      "INSERT INTO extension_tabs (tab_id, window_id, url, title, active, raw_json) VALUES (?, ?, ?, ?, ?, '{}')",
    ).run(
      FIXTURE_TAB_ID_1,
      FIXTURE_WINDOW_ID,
      "https://www.linkedin.com/jobs/view/1111111111/",
      "Different Role | Other Company | LinkedIn",
      1,
    );
    db.prepare(
      "INSERT INTO extension_tabs (tab_id, window_id, url, title, active, raw_json) VALUES (?, ?, ?, ?, ?, '{}')",
    ).run(
      FIXTURE_TAB_ID_2,
      FIXTURE_WINDOW_ID,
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
  } finally {
    db.prepare("DELETE FROM extension_tabs WHERE window_id = ?").run(FIXTURE_WINDOW_ID);
    db.prepare("DELETE FROM extension_windows WHERE window_id = ?").run(FIXTURE_WINDOW_ID);
    db.prepare("UPDATE profile SET preferred_extension_window_id = ? WHERE id = 1").run(
      originalProfile?.preferred_extension_window_id ?? null,
    );
  }
});
