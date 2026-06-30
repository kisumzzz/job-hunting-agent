// One-time (or occasional) manual login bootstrap. Opens the same persistent
// browser profile the agent will reuse later. Log in by hand in the window
// that opens, then come back to this terminal and press Enter to close it —
// the session is saved to disk automatically because it's a persistent context.
import { getBrowserContext, closeBrowserContext } from "../src/browser/context.js";

const context = await getBrowserContext();
const page = await context.newPage();
await page.goto("https://www.linkedin.com/login");

console.log("浏览器窗口已打开。请手动登录 LinkedIn。完成后回到这里按 Enter 关闭浏览器。");
await new Promise<void>((resolve) => {
  process.stdin.once("data", () => resolve());
});

await closeBrowserContext();
console.log("已保存登录态，浏览器已关闭。");
process.exit(0);
