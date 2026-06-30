import type { Page } from "playwright";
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
      await locator.first().fill(action.text, { timeout: 10000 });
      return { ok: true, blocked: false, message: `Typed into ${action.agentId}` };
    }

    case "select_option": {
      const locator = await locatorForAgentId(page, action.agentId);
      await locator.first().selectOption(action.value, { timeout: 10000 });
      return { ok: true, blocked: false, message: `Selected option on ${action.agentId}` };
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
