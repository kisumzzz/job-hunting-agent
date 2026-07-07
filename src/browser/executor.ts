import type { Page, Locator } from "playwright";
import { locatorForAgentId } from "./snapshot.js";
import { classifySubmitButton } from "./submitClassifier.js";

export type AgentAction =
  | { type: "click"; agentId: string }
  | { type: "type_text"; agentId: string; text: string }
  | { type: "select_option"; agentId: string; value: string }
  | { type: "upload_file"; agentId: string; filePath: string }
  | { type: "check_radio"; agentId: string; checked: boolean }
  | { type: "check_checkbox"; agentId: string; checked: boolean }
  | { type: "scroll"; agentId?: string; direction?: "up" | "down" }
  | { type: "screenshot" }
  | { type: "report_blocker"; reason: string; details: string }
  | { type: "done"; summary: string };

export interface ExecutionResult {
  ok: boolean;
  blocked: boolean;
  message: string;
  screenshotPath?: string;
}

export async function executeAction(page: Page, action: AgentAction): Promise<ExecutionResult> {
  switch (action.type) {
    case "click": {
      const locator = await locatorForAgentId(page, action.agentId);
      const text = await locator.first().textContent().catch(() => null);
      const ariaLabel = await locator.first().getAttribute("aria-label").catch(() => null);
      const classification = classifySubmitButton({ text, ariaLabel });
      if (classification.blocked) {
        return {
          ok: false,
          blocked: true,
          message: `Click blocked by submit classifier: ${classification.reason}`,
        };
      }
      await locator.first().click({ timeout: 10000 });
      return { ok: true, blocked: false, message: `Clicked element ${action.agentId}` };
    }

    case "type_text": {
      const locator = await locatorForAgentId(page, action.agentId);
      const role = await locator.first().getAttribute("role").catch(() => null);
      if (role === "combobox") {
        // type_text's .fill() doesn't commit a value on these widgets, and
        // leaves residual text sitting in the field that corrupts a later
        // select_option attempt's own typing. Reject immediately rather
        // than letting the model discover this the hard way.
        return {
          ok: false,
          blocked: false,
          message: `${action.agentId} is a dropdown widget (isCombobox: true) — use select_option with the desired option's visible text instead of type_text`,
        };
      }
      await locator.first().fill(action.text, { timeout: 10000 });
      return { ok: true, blocked: false, message: `Typed into ${action.agentId}` };
    }

    case "select_option": {
      const locator = await locatorForAgentId(page, action.agentId);
      const kind = await locator.first().getAttribute("data-agent-kind").catch(() => null);
      if (kind === "yesno") {
        return selectYesNoOption(action.agentId, locator.first(), action.value);
      }
      const role = await locator.first().getAttribute("role").catch(() => null);
      if (role !== "combobox") {
        await locator.first().selectOption(action.value, { timeout: 10000 });
        return { ok: true, blocked: false, message: `Selected option on ${action.agentId}` };
      }
      return selectComboboxOption(page, action.agentId, locator.first(), action.value);
    }

    case "upload_file": {
      const locator = await locatorForAgentId(page, action.agentId);
      await locator.first().setInputFiles(action.filePath, { timeout: 10000 });
      return { ok: true, blocked: false, message: `Uploaded file to ${action.agentId}` };
    }

    case "check_radio":
    case "check_checkbox": {
      const locator = await locatorForAgentId(page, action.agentId);
      await locator.first().setChecked(action.checked, { timeout: 10000 });
      return { ok: true, blocked: false, message: `Set checked=${action.checked} on ${action.agentId}` };
    }

    case "scroll": {
      if (action.agentId) {
        const locator = await locatorForAgentId(page, action.agentId);
        await locator.first().scrollIntoViewIfNeeded({ timeout: 10000 });
      } else {
        const dy = action.direction === "up" ? -600 : 600;
        await page.mouse.wheel(0, dy);
      }
      return { ok: true, blocked: false, message: "Scrolled" };
    }

    case "screenshot": {
      const path = `data/screenshots/${Date.now()}.png`;
      await page.screenshot({ path, fullPage: false });
      return { ok: true, blocked: false, message: "Screenshot captured", screenshotPath: path };
    }

    case "report_blocker": {
      return {
        ok: true,
        blocked: false,
        message: `Agent reported blocker (${action.reason}): ${action.details}`,
      };
    }

    case "done": {
      return { ok: true, blocked: false, message: `Agent reported done: ${action.summary}` };
    }
  }
}

// Placeholder text a combobox's own value-container can show while nothing
// is selected (see snapshot.ts) — a model that misreads that display text
// as if it were a real, pickable option will otherwise loop forever trying
// to "select" it.
export const PLACEHOLDER_LIKE_VALUES = /^(select\.{0,3}|choose\.{0,3}|please select|--)$/i;

// Materials often store screening answers as full sentences ("Yes — built
// and deployed a production ReAct-based agentic AI system..."), but the
// underlying combobox is frequently a plain Yes/No dropdown. Typing the
// whole sentence into the widget's own filter matches neither "Yes" nor
// "No", so it silently narrows to zero options — extracting a short leading
// segment recovers from this without depending on the model reliably
// shortening the answer itself.
export function extractShortSelectValue(value: string): string {
  const firstSegment = value.split(/\s[—-]\s|[.,]/)[0].trim();
  if (firstSegment.length <= 40) return firstSegment;
  return firstSegment.split(/\s+/)[0];
}

// Handles Ashby-style Yes/No question toggles (see snapshot.ts's
// data-agent-kind="yesno" grouping) — clicking the matching button directly
// is safe without going through the submit classifier because the pair's
// *structure* (two sibling buttons forming a labeled boolean question,
// detected at snapshot time) already proves this isn't a submission
// control, the same trust boundary selectComboboxOption below relies on
// for react-select's role="option" children.
async function selectYesNoOption(agentId: string, container: Locator, value: string): Promise<ExecutionResult> {
  const normalized = value.trim().toLowerCase();
  const wantsYes = normalized === "yes" || normalized.startsWith("yes");
  const wantsNo = normalized === "no" || normalized.startsWith("no");
  if (!wantsYes && !wantsNo) {
    return {
      ok: false,
      blocked: false,
      message: `"${value}" isn't "Yes" or "No" — ${agentId} is a Yes/No toggle, pass exactly one of those.`,
    };
  }

  const targetText = wantsYes ? "Yes" : "No";
  const button = container.locator("button").filter({ hasText: new RegExp(`^${targetText}$`, "i") }).first();
  if ((await button.count()) === 0) {
    return { ok: false, blocked: false, message: `Could not find a "${targetText}" button inside ${agentId}` };
  }

  await button.click({ timeout: 10000 });
  return { ok: true, blocked: false, message: `Clicked "${targetText}" on Yes/No toggle ${agentId}` };
}

// Handles react-select-style custom dropdowns (role="combobox"), confirmed
// against real Greenhouse postings (job-boards.greenhouse.io) — clicking
// the input opens a role="listbox" containing role="option" children,
// rendered via a React portal (so we search the whole frame, not just near
// the input's own DOM position).
async function selectComboboxOption(
  page: Page,
  agentId: string,
  locator: Locator,
  value: string,
): Promise<ExecutionResult> {
  if (PLACEHOLDER_LIKE_VALUES.test(value.trim())) {
    return {
      ok: false,
      blocked: false,
      message: `"${value}" looks like unselected placeholder text, not a real option — pass the actual answer you want (e.g. "Yes", "United States") for ${agentId}`,
    };
  }

  const originalValue = value;
  value = extractShortSelectValue(value);

  const match = /^fr(\d+)-/.exec(agentId);
  const frameIndex = match ? Number(match[1]) : 0;
  const frame = page.frames()[frameIndex] ?? page.mainFrame();

  // This same field, with this same code, reliably works on a fresh page
  // but can intermittently fail deep into a long session with many prior
  // interactions (a stray still-open menu from an earlier field, or
  // lingering focus state). Pressing Escape and retrying once is a
  // pragmatic backstop: costs nothing when the first attempt succeeds, and
  // recovers a real fraction of the otherwise-intermittent failures.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) {
      await page.keyboard.press("Escape").catch(() => {});
      await page.waitForTimeout(300);
    }

    // Triple-click selects the field's entire existing text (if any),
    // rather than just placing a cursor — necessary because an earlier
    // type_text attempt against this same combobox can leave residual
    // text sitting in the input. Without clearing it first, the next
    // line's pressSequentially would APPEND to that leftover text rather
    // than replacing it, producing a search string that matches nothing.
    await locator.click({ clickCount: 3, timeout: 10000 });
    await page.waitForTimeout(300);
    // Typing narrows long lists (e.g. Country's 200+ entries) down to a
    // manageable set; harmless no-op for widgets that don't filter on input.
    await locator.pressSequentially(value, { delay: 20 }).catch(() => {});

    // A fixed wait here isn't reliable: fields backed by a static option
    // list (Country, Degree, Yes/No questions) render near-instantly, but
    // a real School/employer-name typeahead more likely fires a network
    // search-as-you-type request. Poll instead of assuming a single
    // duration fits both cases.
    for (let waited = 0; waited < 2000; waited += 200) {
      if ((await frame.locator('[role="option"]:visible').count()) > 0) break;
      await page.waitForTimeout(200);
    }

    const optionCount = await frame.locator('[role="option"]:visible').count();
    if (optionCount > 0) break;
  }

  const shortenedNote = value !== originalValue ? ` (shortened from "${originalValue.slice(0, 60)}...")` : "";

  const options = frame.locator('[role="option"]:visible');
  const count = await options.count();
  if (count === 0) {
    return {
      ok: false,
      blocked: false,
      message: `No dropdown options appeared after opening combobox ${agentId} (tried twice)${shortenedNote}`,
    };
  }

  let matchIndex = -1;
  let exact = false;
  const optionTexts: string[] = [];
  for (let i = 0; i < count; i++) {
    const rawText = (await options.nth(i).textContent()) ?? "";
    optionTexts.push(rawText.trim());
    const text = rawText.trim().toLowerCase();
    if (text === value.toLowerCase()) {
      matchIndex = i;
      exact = true;
      break;
    }
    if (matchIndex === -1 && text.includes(value.toLowerCase())) {
      matchIndex = i;
    }
  }

  if (matchIndex === -1) {
    // Listing what's actually on offer (not just a count) lets the model
    // self-correct next turn — confirmed against a real Ashby posting
    // where the exact requested city wasn't in the typeahead's dataset at
    // all, but a broader, genuinely selectable match (e.g. the candidate's
    // state) was sitting right there in the option list the whole time.
    return {
      ok: false,
      blocked: false,
      message: `No option matching "${value}" found for ${agentId}${shortenedNote} — the actual available options right now are: ${optionTexts.map((t) => `"${t}"`).join(", ")}. If one of these is a reasonable match, retry select_option with that exact text; otherwise this field may need a different search term.`,
    };
  }

  await options.nth(matchIndex).click({ timeout: 10000 });
  return {
    ok: true,
    blocked: false,
    message: `Selected "${value}" from dropdown ${agentId} (${exact ? "exact" : "partial"} match)${shortenedNote}`,
  };
}
