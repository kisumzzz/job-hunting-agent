import type { Page, Frame } from "playwright";

export interface FieldSnapshot {
  agentId: string; // e.g. "fr0-f-3" — frame index + per-frame element index
  tag: string;
  type: string | null;
  name: string | null;
  id: string | null;
  label: string | null;
  placeholder: string | null;
  value: string | null;
  checked: boolean | null;
  required: boolean;
  options: Array<{ value: string; label: string }> | null; // <select> only
  text: string | null; // visible text content, for buttons/links
  isCombobox: boolean; // react-select-style custom dropdown (role="combobox") — see executor.ts's select_option handling
}

// Injected into the page once per snapshot to tag every currently-visible
// interactive element with a stable data-agent-id and pull out the metadata
// the LLM needs to decide what to do with it. Re-run before every agent
// turn — fields tagged here only need to stay valid for the one action that
// immediately follows, since the loop always re-snapshots afterward anyway.
//
// Written as a plain JS source string, NOT a TypeScript function passed
// directly to frame.evaluate(). esbuild/tsx's "keep names" transform wraps
// nested named functions/consts in a `__name(fn, "fn")` helper call that
// only exists in the Node-side module scope — when Playwright serializes a
// compiled function via .toString() and re-evaluates it inside the page,
// that helper is undefined and the whole call throws ReferenceError,
// silently swallowed by the try/catch below (which previously made every
// snapshot come back empty). A hand-written string sidesteps the
// transform entirely.
const EXTRACT_FIELDS_SOURCE = `
(function (framePrefix) {
  function isVisible(el) {
    var rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    var style = window.getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none") return false;
    return true;
  }

  function labelFor(el) {
    var id = el.getAttribute("id");
    if (id) {
      var labelEl = document.querySelector('label[for="' + CSS.escape(id) + '"]');
      if (labelEl && labelEl.textContent) return labelEl.textContent.trim();
    }
    var closestLabel = el.closest("label");
    if (closestLabel && closestLabel.textContent) return closestLabel.textContent.trim();
    var ariaLabel = el.getAttribute("aria-label");
    if (ariaLabel) return ariaLabel.trim();
    var ariaLabelledBy = el.getAttribute("aria-labelledby");
    if (ariaLabelledBy) {
      var labelledEl = document.getElementById(ariaLabelledBy);
      if (labelledEl && labelledEl.textContent) return labelledEl.textContent.trim();
    }
    return null;
  }

  var candidates = Array.from(
    document.querySelectorAll('input, textarea, select, button, [role="button"], input[type="submit"], input[type="button"]'),
  );

  var fields = [];
  var i = 0;
  for (var idx = 0; idx < candidates.length; idx++) {
    var el = candidates[idx];
    if (!isVisible(el) || el.disabled) continue;

    var agentId = framePrefix + "-f-" + i;
    el.setAttribute("data-agent-id", agentId);
    i++;

    var tag = el.tagName.toLowerCase();
    var options = null;
    if (tag === "select") {
      options = Array.from(el.options).map(function (o) {
        return { value: o.value, label: o.label || o.text };
      });
    }

    var isCombobox = el.getAttribute("role") === "combobox";
    var value;
    if (isCombobox) {
      // react-select-style widgets (confirmed against real Greenhouse
      // postings) never populate the input's own .value on selection —
      // they render the chosen option's text in a sibling "selected value"
      // element instead, and leave a placeholder element (contributing no
      // textContent) when nothing is selected. Climbing two parent levels
      // reaches the shared container wrapping both, so its combined
      // textContent is empty exactly when nothing has been picked yet, and
      // otherwise IS the display text of whatever WAS picked — <input>
      // elements never contribute their own value to textContent, so this
      // isn't polluted by the (always-empty) raw input value.
      var valueContainer = el.closest('[class*="value-container"]');
      var hasValue = !!(valueContainer && valueContainer.className.indexOf("has-value") !== -1);
      value = hasValue && valueContainer.textContent ? valueContainer.textContent.trim() : "";
    } else {
      value = tag === "select" || tag === "input" || tag === "textarea" ? el.value : null;
    }

    fields.push({
      agentId: agentId,
      tag: tag,
      type: el.type != null ? el.type : null,
      name: el.name || null,
      id: el.id || null,
      label: labelFor(el),
      placeholder: el.placeholder || null,
      value: value,
      checked: tag === "input" && (el.type === "checkbox" || el.type === "radio") ? el.checked : null,
      required: !!el.required,
      options: options,
      text: el.textContent ? el.textContent.trim().slice(0, 200) : null,
      isCombobox: isCombobox,
    });
  }
  return fields;
})(${JSON.stringify("PLACEHOLDER")})
`;

async function extractFromFrame(frame: Frame, frameIndex: number): Promise<FieldSnapshot[]> {
  const source = EXTRACT_FIELDS_SOURCE.replace(
    JSON.stringify("PLACEHOLDER"),
    JSON.stringify(`fr${frameIndex}`),
  );
  try {
    return await frame.evaluate(source);
  } catch {
    // Cross-origin or detached frames can throw — skip them rather than
    // failing the whole snapshot.
    return [];
  }
}

export async function snapshotForm(page: Page): Promise<FieldSnapshot[]> {
  const frames = page.frames();
  const results = await Promise.all(frames.map((frame, idx) => extractFromFrame(frame, idx)));
  return results.flat();
}

// Resolves a data-agent-id back to a Playwright locator. The id's "frN-"
// prefix names which frame produced it (see extractFieldsInPage), so we
// check that frame directly rather than guessing across all of them.
export async function locatorForAgentId(page: Page, agentId: string) {
  const match = /^fr(\d+)-/.exec(agentId);
  const frameIndex = match ? Number(match[1]) : 0;
  const frames = page.frames();
  const frame = frames[frameIndex] ?? page.mainFrame();
  const locator = frame.locator(`[data-agent-id="${agentId}"]`);
  if ((await locator.count()) === 0) {
    throw new Error(`No element found for agentId "${agentId}" — the page may have changed since the last snapshot`);
  }
  return locator;
}
