import type { Page } from "playwright";

export interface CaptchaCheckResult {
  detected: boolean;
  reason: string | null;
}

// Pattern-matching is deliberately a backstop, not the primary mechanism —
// the agent's own report_blocker tool (see tools.ts) is the main way a
// challenge gets handled, since the model can recognize a challenge UI it
// wasn't anticipated here. This exists to catch it even if the model
// doesn't notice or tries to plow through. False positives here just mean
// an extra pause for human review; false negatives mean the agent might
// try to interact with (not solve — there's no code path that attempts
// that) a page it shouldn't be touching, so this leans inclusive too.
const CHALLENGE_TEXT_PATTERNS: RegExp[] = [
  /verify you('re| are) (a )?human/i,
  /i'm not a robot/i,
  /complete the security check/i,
  /unusual activity/i,
  /security verification/i,
  /prove you're human/i,
];

const CAPTCHA_IFRAME_HOST_PATTERNS = [
  "recaptcha.net",
  "google.com/recaptcha",
  "hcaptcha.com",
  "arkoselabs.com",
  "funcaptcha.com",
];

export async function detectCaptchaChallenge(page: Page): Promise<CaptchaCheckResult> {
  if (/\/checkpoint\//.test(page.url())) {
    return { detected: true, reason: `Page URL indicates a security checkpoint: ${page.url()}` };
  }

  for (const frame of page.frames()) {
    const url = frame.url();
    if (!CAPTCHA_IFRAME_HOST_PATTERNS.some((host) => url.includes(host))) continue;
    // Invisible reCAPTCHA (size=invisible in the URL) runs silently on a
    // huge fraction of the web at all times and is explicitly NOT a
    // challenge being shown to anyone — confirmed against a real Greenhouse
    // posting, whose invisible-reCAPTCHA anchor frame still reports a
    // non-trivial boundingBox (Google renders it off-screen, not
    // zero-sized), so bounding-box size alone is not a reliable signal.
    // The query param is the actual ground truth Google's own widget sets.
    if (/size=invisible/.test(url)) continue;

    try {
      const frameElement = await frame.frameElement();
      const box = await frameElement.boundingBox();
      const visible = await frameElement.isVisible().catch(() => false);
      if (visible && box && box.width > 50 && box.height > 50) {
        return { detected: true, reason: `Visible CAPTCHA iframe detected (${url})` };
      }
    } catch {
      continue;
    }
  }

  const bodyText = await page
    .evaluate(() => document.body.innerText.slice(0, 5000))
    .catch(() => "");
  const textReason = matchesChallengeText(bodyText);
  if (textReason) return { detected: true, reason: textReason };

  return { detected: false, reason: null };
}

export function matchesChallengeText(text: string): string | null {
  for (const pattern of CHALLENGE_TEXT_PATTERNS) {
    if (pattern.test(text)) {
      return `Page text matched challenge pattern: ${pattern}`;
    }
  }
  return null;
}
