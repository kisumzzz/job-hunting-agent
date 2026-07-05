import test from "node:test";
import assert from "node:assert/strict";
import { extractLinkedInJobId } from "./linkedinJobId.js";

test("extractLinkedInJobId reads canonical LinkedIn job ids", () => {
  assert.equal(extractLinkedInJobId("https://www.linkedin.com/jobs/view/4406090338/"), "4406090338");
  assert.equal(
    extractLinkedInJobId("https://www.linkedin.com/jobs/view/4436412761/?currentJobId=4436412761"),
    "4436412761",
  );
});

test("extractLinkedInJobId ignores non-LinkedIn urls and malformed inputs", () => {
  assert.equal(extractLinkedInJobId("https://job-boards.greenhouse.io/company/jobs/123"), null);
  assert.equal(extractLinkedInJobId("not a real url"), null);
  assert.equal(extractLinkedInJobId(null), null);
});
