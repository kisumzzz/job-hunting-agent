// Gates every `click` action the form-filling agent wants to perform on a
// real application form. This is the hard backstop behind "the agent never
// submits" — not a prompt instruction, an actual code path the agent cannot
// route around, because the action schema has no separate "submit" tool at
// all (see src/agent/tools.ts).
//
// Design principle (deliberate, not an oversight): default-deny. A click is
// only allowed through if its visible text matches a known-safe page
// navigation phrase (Next/Continue/Back/etc). Anything else — including
// phrasing we simply haven't seen yet from some ATS — is blocked. A false
// positive just means the agent pauses one step early for human review,
// which is a minor inconvenience; a false negative would mean the agent
// submitted a real job application without a human ever clicking it, which
// is the one failure mode this whole module exists to prevent. So when in
// doubt, block.

export interface ClickCandidate {
  text: string | null;
  ariaLabel?: string | null;
  type?: string | null; // e.g. "submit", "button"
  tag?: string | null; // e.g. "button", "input", "a"
}

export interface ClassifierResult {
  blocked: boolean;
  reason: string;
}

function normalize(s: string | null | undefined): string {
  return (s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

// Phrasing seen across Greenhouse, Lever, Workday, and LinkedIn Easy Apply
// for the final, terminal submission action.
const TERMINAL_SUBMIT_PATTERNS: RegExp[] = [
  /^submit$/,
  /submit\s+(your\s+)?application/,
  /submit\s+now/,
  /finish\s+(and\s+)?submit/,
  /complete\s+(your\s+)?application/,
  /send\s+(your\s+)?application/,
];

// Phrasing for intermediate, non-terminal page/step navigation that the
// agent legitimately needs to advance multi-page ATS forms and LinkedIn's
// multi-step Easy Apply modal.
const SAFE_NAVIGATION_PATTERNS: RegExp[] = [
  /^next$/,
  /^next step$/,
  /^continue$/,
  /^continue to next step$/,
  /^proceed$/,
  /^save (and|&) continue$/,
  /^back$/,
  /^previous$/,
  /^go back$/,
  /^review$/,
  /^review application$/,
  /^edit$/,
  /^cancel$/,
  /^close$/,
  // Confirmed against a real Greenhouse posting: react-select comboboxes
  // (see executor.ts's selectComboboxOption) render a small icon button
  // labeled "Toggle flyout" next to the input to open/close the option
  // list. It's structurally incapable of submitting anything — it's a
  // dropdown widget's own open/close control — but the agent sometimes
  // clicks it directly instead of using select_option, and the default-
  // deny policy was blocking that and ending the run early as if it had
  // hit a real submit boundary.
  /^toggle flyout$/,
];

export function classifySubmitButton(candidate: ClickCandidate): ClassifierResult {
  const text = normalize(candidate.text) || normalize(candidate.ariaLabel);

  for (const pattern of TERMINAL_SUBMIT_PATTERNS) {
    if (pattern.test(text)) {
      return { blocked: true, reason: `matched terminal submit pattern (${pattern})` };
    }
  }

  for (const pattern of SAFE_NAVIGATION_PATTERNS) {
    if (pattern.test(text)) {
      return { blocked: false, reason: `matched safe navigation pattern (${pattern})` };
    }
  }

  // Not explicitly recognized either way — block per the default-deny policy
  // above, e.g. unfamiliar ATS phrasing, icon-only buttons with no usable
  // text/aria-label, or anything else ambiguous.
  return {
    blocked: true,
    reason: `unrecognized button text "${text}" — blocking by default (ambiguous case)`,
  };
}
