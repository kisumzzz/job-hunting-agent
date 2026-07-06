import test from "node:test";
import assert from "node:assert/strict";
import { resolvePostedDate } from "./postedDate.js";

const NOW = new Date("2026-07-05T12:00:00Z");

test("resolvePostedDate resolves 'X ago' relative labels", () => {
  assert.equal(resolvePostedDate("2 weeks ago", NOW), "2026-06-21");
  assert.equal(resolvePostedDate("3 days ago", NOW), "2026-07-02");
  assert.equal(resolvePostedDate("1 month ago", NOW), "2026-06-05");
});

test("resolvePostedDate resolves 'yesterday' and 'just now'", () => {
  assert.equal(resolvePostedDate("yesterday", NOW), "2026-07-04");
  assert.equal(resolvePostedDate("Just now", NOW), "2026-07-05");
});

test("resolvePostedDate returns null for unparseable or missing labels", () => {
  assert.equal(resolvePostedDate(null, NOW), null);
  assert.equal(resolvePostedDate("", NOW), null);
  assert.equal(resolvePostedDate("some unrelated text", NOW), null);
});
