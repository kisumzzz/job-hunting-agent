import { chromium, type BrowserContext } from "playwright";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROFILE_DIR = join(__dirname, "..", "..", "data", "browser-profile");

let sharedContext: BrowserContext | null = null;

// Always headful: the user must see and supervise everything the agent does,
// and a visible window is also the only thing standing between "the agent
// looks like a human browsing" and "the agent looks like a headless bot."
export async function getBrowserContext(): Promise<BrowserContext> {
  if (sharedContext) return sharedContext;

  sharedContext = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false,
    viewport: { width: 1280, height: 900 },
  });

  return sharedContext;
}

export async function closeBrowserContext(): Promise<void> {
  if (sharedContext) {
    await sharedContext.close();
    sharedContext = null;
  }
}
