import assert from "node:assert/strict";
import test from "node:test";
import { buildLinkedInSearchUrl } from "./linkedinSearch.js";

test("buildLinkedInSearchUrl includes selected experience levels and posted period", () => {
  const url = new URL(
    buildLinkedInSearchUrl(
      "software engineer",
      "San Francisco Bay Area",
      ["Entry level", "Mid-Senior level"],
      "past-week",
    ),
  );

  assert.equal(url.searchParams.get("keywords"), "software engineer");
  assert.equal(url.searchParams.get("location"), "San Francisco Bay Area");
  assert.equal(url.searchParams.get("f_E"), "2,4");
  assert.equal(url.searchParams.get("f_TPR"), "r604800");
});

test("buildLinkedInSearchUrl omits posted-period filter for any-time", () => {
  const url = new URL(buildLinkedInSearchUrl("ml engineer", undefined, [], "any-time"));
  assert.equal(url.searchParams.get("f_TPR"), null);
});

