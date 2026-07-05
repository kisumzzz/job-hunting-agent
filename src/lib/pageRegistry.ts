import type { Page } from "playwright";

// Maps a job to the actual open browser tab the agent filled it out in, so
// that later requests (diagnostics, screenshots, a future submitted-state
// check) can reach back into that exact tab instead of needing to open a
// second one — which the persistent browser context's single-instance lock
// wouldn't allow anyway, and which wouldn't be "the page the human is
// looking at" even if it did.
const openPages = new Map<number, Page>();

export function registerJobPage(jobId: number, page: Page): void {
  openPages.set(jobId, page);
  page.on("close", () => {
    if (openPages.get(jobId) === page) openPages.delete(jobId);
  });
}

export function getJobPage(jobId: number): Page | undefined {
  return openPages.get(jobId);
}

export function listTrackedJobPages(): Array<{ jobId: number; page: Page }> {
  return Array.from(openPages.entries()).map(([jobId, page]) => ({ jobId, page }));
}
