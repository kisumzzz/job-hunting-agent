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
  isYesNoToggle: boolean; // Ashby-style paired Yes/No <button>s — see executor.ts's select_option handling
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
    // Confirmed against a real Ashby posting: some question wrappers have a
    // real <label> child whose "for" points at a hidden/synthetic control's
    // id rather than the actual interactive element's own id (which often
    // has no id at all), so neither check above finds it. Climbing to the
    // nearest field-like wrapper and reading ITS label child directly
    // covers that case without depending on for/id matching up.
    var container = el.closest('[class*="field"], fieldset');
    if (container) {
      var containerLabel = container.querySelector("label");
      if (containerLabel && containerLabel.textContent) return containerLabel.textContent.trim();
    }
    return null;
  }

  var candidates = Array.from(
    document.querySelectorAll('input, textarea, select, button, [role="button"], input[type="submit"], input[type="button"]'),
  );

  // Confirmed against a real Ashby posting (FluidStack): boolean questions
  // render as two sibling <button>s reading exactly "Yes"/"No" with no
  // radio/checkbox semantics of their own — not associated with any label
  // via id/for, and not reachable through any tool except a raw click,
  // which the submit classifier then blocks by default (bare "yes"/"no"
  // isn't distinguishable there from a real confirm-to-submit dialog).
  // Detected up front and exposed as ONE select_option-able field per pair,
  // the same way react-select comboboxes are — see executor.ts.
  var allButtons = Array.from(document.querySelectorAll("button"));
  var yesNoEntriesByContainer = new Map();
  for (var bIdx = 0; bIdx < allButtons.length; bIdx++) {
    var btn = allButtons[bIdx];
    var btnText = (btn.textContent || "").trim().toLowerCase();
    if (btnText !== "yes" && btnText !== "no") continue;
    var btnContainer = btn.parentElement;
    if (!btnContainer) continue;
    var btnEntry = yesNoEntriesByContainer.get(btnContainer) || {};
    if (btnText === "yes") btnEntry.yesBtn = btn;
    else btnEntry.noBtn = btn;
    yesNoEntriesByContainer.set(btnContainer, btnEntry);
  }
  var yesNoButtonToContainer = new Map();
  yesNoEntriesByContainer.forEach(function (entry, container) {
    // Only treat it as a toggle pair when BOTH buttons are direct siblings
    // under the same parent — a lone "Yes" or "No" button elsewhere isn't
    // structurally guaranteed to mean the same thing.
    if (entry.yesBtn && entry.noBtn) {
      yesNoButtonToContainer.set(entry.yesBtn, container);
      yesNoButtonToContainer.set(entry.noBtn, container);
    }
  });
  var emittedYesNoContainers = new Set();

  var fields = [];
  var i = 0;
  for (var idx = 0; idx < candidates.length; idx++) {
    var el = candidates[idx];
    if (!isVisible(el) || el.disabled) continue;
    // Confirmed against a real Ashby posting (Mapbox): a combobox's own
    // open/close icon button can be aria-hidden="true" with no text or
    // aria-label at all — invisible to the accessibility tree, so it's
    // structurally impossible for it to be a real submit control a
    // screen-reader user could ever reach. A real terminal submit button
    // would never ship aria-hidden (that'd make the actual apply button
    // unreachable for those users), so skipping these is a safe, general
    // signal rather than a one-off name/class match.
    if (el.getAttribute("aria-hidden") === "true") continue;

    var yesNoContainer = yesNoButtonToContainer.get(el);
    if (yesNoContainer) {
      if (emittedYesNoContainers.has(yesNoContainer)) continue;
      emittedYesNoContainers.add(yesNoContainer);

      var groupAgentId = framePrefix + "-f-" + i;
      yesNoContainer.setAttribute("data-agent-id", groupAgentId);
      yesNoContainer.setAttribute("data-agent-kind", "yesno");
      i++;

      fields.push({
        agentId: groupAgentId,
        tag: "yesno",
        type: null,
        name: null,
        id: null,
        label: labelFor(yesNoContainer),
        placeholder: null,
        value: null,
        checked: null,
        required: false,
        options: [
          { value: "Yes", label: "Yes" },
          { value: "No", label: "No" },
        ],
        text: null,
        isCombobox: false,
        isYesNoToggle: true,
      });
      continue;
    }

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
      if (valueContainer) {
        var hasValue = valueContainer.className.indexOf("has-value") !== -1;
        value = hasValue && valueContainer.textContent ? valueContainer.textContent.trim() : "";
      } else {
        // Ashby's own combobox implementation (confirmed against a real
        // posting) is the opposite of react-select's: no value-container
        // wrapper at all, and selecting an option DOES set the input's own
        // .value directly. Without this fallback, a successful selection
        // still snapshotted as empty, and the agent — thinking its own
        // action silently failed — would retry the identical select_option
        // call and trip the stuck-loop halt.
        value = el.value || "";
      }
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
      isYesNoToggle: false,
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
