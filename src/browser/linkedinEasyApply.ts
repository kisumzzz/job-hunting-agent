import type { Page } from "playwright";
import { snapshotForm, locatorForAgentId } from "./snapshot.js";

export interface OpenEasyApplyResult {
  opened: boolean;
  message: string;
}

// LinkedIn's "Easy Apply" button just opens a modal application wizard — it
// is not a submission action, so it deliberately does NOT go through the
// generic agent loop's `click` tool (which the submit classifier would
// reject by default, correctly, since "Easy Apply" isn't on the safe-
// navigation allowlist and shouldn't be added there just for this one
// case). Instead this is a small deterministic pre-step run before handing
// control to the agent loop, reusing the same DOM snapshot mechanism used
// everywhere else rather than hand-rolled LinkedIn-specific CSS selectors
// (which tend to break as LinkedIn's class names change).
export async function openLinkedInEasyApply(page: Page): Promise<OpenEasyApplyResult> {
  const fields = await snapshotForm(page);
  const easyApplyButton = fields.find(
    (f) => (f.tag === "button" || f.text) && f.text && /\beasy apply\b/i.test(f.text),
  );

  if (!easyApplyButton) {
    return {
      opened: false,
      message:
        "No 'Easy Apply' button found — this posting likely requires applying on an external site, which this tool does not support.",
    };
  }

  const locator = await locatorForAgentId(page, easyApplyButton.agentId);
  await locator.first().click({ timeout: 10000 });
  await page.waitForTimeout(1000); // let the modal finish mounting before the first snapshot

  return { opened: true, message: "Opened Easy Apply modal" };
}
