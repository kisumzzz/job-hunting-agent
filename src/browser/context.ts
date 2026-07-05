import { chromium, type Browser, type BrowserContext } from "playwright";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROFILE_DIR = join(__dirname, "..", "..", "data", "browser-profile");
const REMOTE_DEBUGGING_PORT = 9222;
const CHROME_CANDIDATE_PATHS = [
  process.env.GOOGLE_CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean) as string[];

let sharedContext: BrowserContext | null = null;
let sharedBrowser: Browser | null = null;
let sharedContextMode: "launched" | "attached" | null = null;

export class BrowserProfileInUseError extends Error {}
export class ExistingBrowserSessionRequiredError extends Error {}

export function getBrowserContextState(): {
  mode: "launched" | "attached" | null;
  remoteDebuggingPort: number;
  chromeExecutablePath?: string;
} {
  return {
    mode: sharedContextMode,
    remoteDebuggingPort: REMOTE_DEBUGGING_PORT,
    chromeExecutablePath: getPreferredChromeExecutablePath(),
  };
}

function getPreferredChromeExecutablePath(): string | undefined {
  return CHROME_CANDIDATE_PATHS.find((candidate) => existsSync(candidate));
}

async function attachToExistingBrowser(): Promise<BrowserContext | null> {
  try {
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${REMOTE_DEBUGGING_PORT}`);
    const context = browser.contexts()[0] ?? null;
    if (!context) {
      await browser.close().catch(() => {});
      return null;
    }

    sharedBrowser = browser;
    sharedContext = context;
    sharedContextMode = "attached";

    browser.on("disconnected", () => {
      if (sharedBrowser === browser) {
        sharedBrowser = null;
        sharedContext = null;
        sharedContextMode = null;
      }
    });

    context.on("close", () => {
      if (sharedContext === context) {
        sharedContext = null;
        sharedContextMode = null;
      }
    });

    return context;
  } catch {
    return null;
  }
}

function canReuseContext(context: BrowserContext | null): boolean {
  if (!context) return false;
  try {
    context.pages();
    const browser = context.browser();
    if (browser && !browser.isConnected()) return false;
    return true;
  } catch {
    return false;
  }
}

// Always headful: the user must see and supervise everything the agent does,
// and a visible window is also the only thing standing between "the agent
// looks like a human browsing" and "the agent looks like a headless bot."
export async function getBrowserContext(options: { allowLaunch?: boolean } = {}): Promise<BrowserContext> {
  const { allowLaunch = true } = options;
  if (canReuseContext(sharedContext)) return sharedContext as BrowserContext;

  sharedContext = null;
  sharedBrowser = null;
  sharedContextMode = null;

  const attachedContext = await attachToExistingBrowser();
  if (attachedContext) return attachedContext;
  if (!allowLaunch) {
    throw new ExistingBrowserSessionRequiredError(
      "No existing controlled browser window was found to reuse. Open one first with this app, then retry.",
    );
  }

  try {
    const executablePath = getPreferredChromeExecutablePath();
    sharedContext = await chromium.launchPersistentContext(PROFILE_DIR, {
      executablePath,
      headless: false,
      viewport: { width: 1280, height: 900 },
      ignoreDefaultArgs: ["--no-sandbox"],
      args: [`--remote-debugging-port=${REMOTE_DEBUGGING_PORT}`],
    });
    sharedContextMode = "launched";
    sharedContext.on("close", () => {
      if (sharedContextMode === "launched") {
        sharedContext = null;
        sharedContextMode = null;
        sharedBrowser = null;
      }
    });
  } catch (error) {
    const message = (error as Error).message ?? "";
    if (/Opening in existing browser session/i.test(message) || /profile is already in use/i.test(message)) {
      const attachedRetryContext = await attachToExistingBrowser();
      if (attachedRetryContext) return attachedRetryContext;
      throw new BrowserProfileInUseError(
        "The local browser profile is already in use by another Chromium window, and the app could not re-attach to it. Close the existing Job Apply browser window, or restart it with this app so the session can be reused.",
      );
    }
    throw error;
  }

  return sharedContext;
}

export async function closeBrowserContext(): Promise<void> {
  if (sharedContext) {
    if (sharedContextMode === "attached") {
      sharedContext = null;
      sharedBrowser = null;
      sharedContextMode = null;
      return;
    } else {
      await sharedContext.close();
    }
    sharedContext = null;
    sharedBrowser = null;
    sharedContextMode = null;
  }
}
