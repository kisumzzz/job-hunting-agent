const API_CANDIDATES = ["http://127.0.0.1:3000", "http://localhost:3000"];
let syncTimer = null;
const COMMAND_ALARM = "job-apply-command-poll";

chrome.alarms.create(COMMAND_ALARM, { periodInMinutes: 0.5 });

function extractLinkedInJobId(url) {
  const match = String(url ?? "").match(/linkedin\.com\/jobs\/view\/(\d+)/i);
  return match?.[1] ?? null;
}

function detectAtsType(url) {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    if (hostname.includes("ashbyhq.com")) return "ashby";
    if (hostname.includes("greenhouse.io")) return "greenhouse";
    if (hostname.includes("lever.co")) return "lever";
    if (hostname.includes("gem.com")) return "gem";
    if (hostname.includes("myworkdayjobs.com")) return "workday";
    return null;
  } catch {
    return null;
  }
}

function normalizeCompanyHint(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/\|\s*linkedin$/i, "")
    .replace(/\b(inc|llc|corp|corporation|company|co|ltd|limited|gmbh|technologies|technology|systems|labs|lab|ai)\b/gi, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractCompanyHintFromLinkedInTitle(title) {
  const raw = String(title ?? "").split("|").map((part) => part.trim()).filter(Boolean);
  if (raw.length < 2) return null;
  return normalizeCompanyHint(raw[1]) || null;
}

async function collectWindows() {
  const windows = await chrome.windows.getAll({ populate: true });
  return windows.map((windowInfo) => ({
    windowId: windowInfo.id,
    focused: Boolean(windowInfo.focused),
    windowType: windowInfo.type ?? null,
    tabs: (windowInfo.tabs ?? []).map((tab) => ({
      tabId: tab.id,
      url: tab.url ?? null,
      title: tab.title ?? null,
      active: Boolean(tab.active),
    })),
  }));
}

async function syncWindows() {
  const windows = await collectWindows();
  let lastError = null;

  for (const baseUrl of API_CANDIDATES) {
    try {
      const response = await fetch(`${baseUrl}/api/extension/windows/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ windows }),
      });
      if (!response.ok) {
        throw new Error(`Sync failed with status ${response.status}`);
      }
      pollForCommand().catch(() => {});
      return await response.json();
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError ?? new Error("Unable to reach local Job Apply app");
}

async function fetchFromLocalApp(path, options) {
  let lastError = null;
  for (const baseUrl of API_CANDIDATES) {
    try {
      return await fetch(`${baseUrl}${path}`, options);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error("Unable to reach local Job Apply app");
}

async function waitForTabComplete(tabId, timeoutMs = 15000) {
  const existing = await chrome.tabs.get(tabId);
  if (existing.status === "complete") return existing;

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("Timed out waiting for LinkedIn tab to finish loading"));
    }, timeoutMs);

    function onUpdated(updatedTabId, changeInfo, tab) {
      if (updatedTabId !== tabId) return;
      if (changeInfo.status !== "complete") return;
      clearTimeout(timeout);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve(tab);
    }

    chrome.tabs.onUpdated.addListener(onUpdated);
  });

  return chrome.tabs.get(tabId);
}

async function findOrOpenLinkedInTab(command) {
  const { linkedinUrl, preferredWindowId } = command.payload;
  const targetJobId = extractLinkedInJobId(linkedinUrl);
  const tabs = await chrome.tabs.query({ windowId: preferredWindowId });
  const existingTab =
    tabs.find((tab) => tab.url === linkedinUrl) ??
    tabs.find((tab) => targetJobId && extractLinkedInJobId(tab.url) === targetJobId) ??
    null;

  if (existingTab?.id) {
    await chrome.tabs.update(existingTab.id, { active: true, url: linkedinUrl });
    return await waitForTabComplete(existingTab.id);
  }

  const created = await chrome.tabs.create({
    windowId: preferredWindowId,
    url: linkedinUrl,
    active: true,
  });
  if (!created.id) {
    throw new Error("Chrome created a tab without an id");
  }
  return await waitForTabComplete(created.id);
}

async function activateTabForInteraction(tab) {
  if (!tab?.id) {
    throw new Error("Cannot activate a tab without an id");
  }
  if (typeof tab.windowId === "number") {
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  }
  await chrome.tabs.update(tab.id, { active: true });
  await new Promise((resolve) => setTimeout(resolve, 700));
  return chrome.tabs.get(tab.id);
}

async function extractExternalApply(tabId) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const selectors = [
        "a.jobs-apply-button",
        "a[data-live-test-job-apply-button]",
        "a[href][aria-label*='Apply' i]",
        "a[href][data-control-name*='jobdetails_topcard' i]",
      ];

      const normalizeHref = (href) => {
        if (!href) return null;
        try {
          return new URL(href, window.location.href).toString();
        } catch {
          return null;
        }
      };

      const candidates = [];

      for (const selector of selectors) {
        const anchor = document.querySelector(selector);
        if (anchor) {
          candidates.push({
            selector,
            tag: anchor.tagName,
            text: (anchor.textContent ?? "").trim().slice(0, 80),
            href: anchor.getAttribute("href"),
            ariaLabel: anchor.getAttribute("aria-label"),
          });
        }
        const href = normalizeHref(anchor?.getAttribute("href"));
        if (href && !/linkedin\.com/i.test(new URL(href).hostname)) {
          return {
            externalUrl: href,
            title: document.title ?? null,
            message: "Resolved external apply from primary LinkedIn apply anchor",
            diagnostic: JSON.stringify({ strategy: "primary-anchor", candidates }),
          };
        }
      }

      const anchors = Array.from(document.querySelectorAll("a[href]"));
      for (const anchor of anchors) {
        const text = (anchor.textContent ?? "").trim();
        if (!/apply/i.test(text)) continue;
        const href = normalizeHref(anchor.getAttribute("href"));
        if (!href) continue;
        const hostname = new URL(href).hostname;
        if (/linkedin\.com/i.test(hostname)) continue;
        return {
          externalUrl: href,
          title: document.title ?? null,
          message: `Resolved external apply from fallback apply anchor: ${text}`,
          diagnostic: JSON.stringify({ strategy: "fallback-anchor", text, href }),
        };
      }

      const buttons = Array.from(document.querySelectorAll("button, a[role='button'], div[role='button']"))
        .map((node) => ({
          tag: node.tagName,
          text: (node.textContent ?? "").trim().slice(0, 80),
          ariaLabel: node.getAttribute("aria-label"),
          className: node.getAttribute("class"),
          id: node.getAttribute("id"),
        }))
        .filter((item) => /apply/i.test(`${item.text} ${item.ariaLabel ?? ""}`))
        .slice(0, 8);

      return {
        externalUrl: null,
        title: document.title ?? null,
        message: "No external apply anchor was found on the LinkedIn job page",
        diagnostic: JSON.stringify({ strategy: "no-anchor", candidates, buttons }),
      };
    },
  });
  return result;
}

async function clickApplyAndCaptureExternal(command, tabId) {
  const beforeTabs = await chrome.tabs.query({ windowId: command.payload.preferredWindowId });
  const beforeTabIds = new Set(beforeTabs.map((tab) => tab.id).filter(Boolean));
  const originalTab = await chrome.tabs.get(tabId);

  const [{ result: clickResult }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const candidates = Array.from(document.querySelectorAll("button, a, div[role='button'], a[role='button']"));
      const target = candidates.find((node) => {
        const text = (node.textContent ?? "").trim();
        const ariaLabel = node.getAttribute("aria-label") ?? "";
        const href = node.getAttribute("href") ?? "";
        return /apply/i.test(`${text} ${ariaLabel} ${href}`);
      });

      if (!target) {
        return { clicked: false, reason: "No clickable apply control found" };
      }

      target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
      return {
        clicked: true,
        reason: "Clicked best-effort apply control",
        text: (target.textContent ?? "").trim().slice(0, 80),
        tag: target.tagName,
        href: target.getAttribute("href"),
      };
    },
  });

  if (!clickResult?.clicked) {
    return {
      ok: false,
      externalUrl: null,
      title: originalTab.title ?? null,
      message: clickResult?.reason ?? "No clickable apply control found",
      diagnostic: JSON.stringify({ strategy: "click-fallback", clickResult }),
    };
  }

  await new Promise((resolve) => setTimeout(resolve, 2500));

  const afterTabs = await chrome.tabs.query({ windowId: command.payload.preferredWindowId });
  const newExternalTab =
    afterTabs.find((tab) => !beforeTabIds.has(tab.id) && tab.url && !/linkedin\.com/i.test(new URL(tab.url).hostname)) ?? null;
  if (newExternalTab?.url) {
    return {
      ok: true,
      externalUrl: newExternalTab.url,
      title: newExternalTab.title ?? originalTab.title ?? null,
      message: "Resolved external apply by clicking the Apply control and capturing a new tab",
      diagnostic: JSON.stringify({ strategy: "click-new-tab", clickResult, tabId: newExternalTab.id }),
    };
  }

  const updatedOriginal = await chrome.tabs.get(tabId);
  if (updatedOriginal.url && updatedOriginal.url !== originalTab.url && !/linkedin\.com/i.test(new URL(updatedOriginal.url).hostname)) {
    return {
      ok: true,
      externalUrl: updatedOriginal.url,
      title: updatedOriginal.title ?? originalTab.title ?? null,
      message: "Resolved external apply by clicking the Apply control and following the current tab redirect",
      diagnostic: JSON.stringify({ strategy: "click-same-tab", clickResult }),
    };
  }

  return {
    ok: false,
    externalUrl: null,
    title: updatedOriginal.title ?? originalTab.title ?? null,
    message: "Clicked the Apply control, but no external ATS URL appeared",
    diagnostic: JSON.stringify({
      strategy: "click-fallback",
      clickResult,
      currentUrl: updatedOriginal.url,
      tabCountBefore: beforeTabs.length,
      tabCountAfter: afterTabs.length,
    }),
  };
}

async function requestVisionClick(tab) {
  if (!tab.windowId) {
    return { ok: false, error: "Tab windowId is missing" };
  }

  const activeTab = await activateTabForInteraction(tab);
  await new Promise((resolve) => setTimeout(resolve, 400));

  const screenshotDataUrl = await chrome.tabs.captureVisibleTab(activeTab.windowId, { format: "png" });
  const response = await fetchFromLocalApp("/api/extension/vision-click", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      screenshotDataUrl,
      companyHint: extractCompanyHintFromLinkedInTitle(activeTab.title),
      linkedinTitle: activeTab.title ?? null,
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    return { ok: false, error: data.error ?? "Vision click request failed" };
  }
  return { ok: true, result: data.result };
}

async function performCoordinateClick(tabId, point) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [point],
    func: ({ x, y }) => {
      window.scrollTo({ top: 0, behavior: "instant" });
      const target = document.elementFromPoint(x, y);
      if (!target) {
        return { clicked: false, reason: "No element at target coordinates" };
      }

      const clickable = target.closest("button, a, [role='button'], div[role='button']") ?? target;
      const rect = clickable.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const eventInit = {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: centerX,
        clientY: centerY,
        view: window,
      };

      clickable.dispatchEvent(new MouseEvent("mousemove", eventInit));
      clickable.dispatchEvent(new MouseEvent("mousedown", eventInit));
      clickable.dispatchEvent(new MouseEvent("mouseup", eventInit));
      clickable.dispatchEvent(new MouseEvent("click", eventInit));

      if (clickable instanceof HTMLElement) clickable.click();

      return {
        clicked: true,
        tag: clickable.tagName,
        text: (clickable.textContent ?? "").trim().slice(0, 80),
      };
    },
  });
  return result;
}

async function clickTopCardApplyHeuristic(tabId) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      window.scrollTo({ top: 0, behavior: "instant" });

      const containers = [
        document.querySelector(".jobs-details-top-card"),
        document.querySelector(".job-details-jobs-unified-top-card__container--two-pane"),
        document.querySelector(".jobs-unified-top-card"),
        document.querySelector(".job-view-layout"),
        document.body,
      ].filter(Boolean);

      const clickableCandidates = containers.flatMap((container) =>
        Array.from(container.querySelectorAll("button, a, [role='button'], div[role='button']")),
      );

      const scored = clickableCandidates
        .map((node) => {
          const rect = node.getBoundingClientRect();
          const text = (node.textContent ?? "").trim();
          const ariaLabel = node.getAttribute("aria-label") ?? "";
          const href = node.getAttribute("href") ?? "";
          const className = node.getAttribute("class") ?? "";
          const visible =
            rect.width > 24 &&
            rect.height > 20 &&
            rect.bottom > 0 &&
            rect.right > 0 &&
            rect.top < window.innerHeight &&
            rect.left < window.innerWidth;
          if (!visible) return null;

          let score = 0;
          if (/apply/i.test(`${text} ${ariaLabel}`)) score += 8;
          if (/jobs-apply-button|jobs-s-apply|top-card/i.test(className)) score += 5;
          if (/href/i.test(node.tagName) && href) score += 1;
          if (rect.top < 420) score += 3;
          if (rect.left < window.innerWidth * 0.75) score += 1;

          return {
            score,
            text: text.slice(0, 80),
            ariaLabel: ariaLabel.slice(0, 80),
            className: className.slice(0, 120),
            href,
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
            centerX: rect.left + rect.width / 2,
            centerY: rect.top + rect.height / 2,
            tag: node.tagName,
            node,
          };
        })
        .filter(Boolean)
        .sort((a, b) => b.score - a.score);

      const best = scored[0] ?? null;
      if (!best || best.score < 5) {
        return {
          clicked: false,
          reason: "No sufficiently likely top-card apply control found",
          inspected: scored.slice(0, 6).map(({ score, text, ariaLabel, className, href, top, left }) => ({
            score,
            text,
            ariaLabel,
            className,
            href,
            top,
            left,
          })),
        };
      }

      const clickable = best.node;
      const eventInit = {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: best.centerX,
        clientY: best.centerY,
        view: window,
      };

      clickable.dispatchEvent(new MouseEvent("mousemove", eventInit));
      clickable.dispatchEvent(new MouseEvent("mousedown", eventInit));
      clickable.dispatchEvent(new MouseEvent("mouseup", eventInit));
      clickable.dispatchEvent(new MouseEvent("click", eventInit));

      if (clickable instanceof HTMLElement) clickable.click();

      return {
        clicked: true,
        reason: "Clicked heuristic top-card apply control",
        picked: {
          score: best.score,
          text: best.text,
          ariaLabel: best.ariaLabel,
          className: best.className,
          href: best.href,
          top: best.top,
          left: best.left,
        },
      };
    },
  });
  return result;
}

async function clickHeuristicTargetAndCaptureExternal(command, tabId) {
  const tab = await activateTabForInteraction(await chrome.tabs.get(tabId));
  const beforeTabs = await chrome.tabs.query({ windowId: command.payload.preferredWindowId });
  const beforeTabIds = new Set(beforeTabs.map((item) => item.id).filter(Boolean));
  const clickResult = await clickTopCardApplyHeuristic(tabId);

  if (!clickResult?.clicked) {
    return {
      ok: false,
      externalUrl: null,
      title: tab.title ?? null,
      message: clickResult?.reason ?? "Heuristic top-card click did not find a target",
      diagnostic: JSON.stringify({ strategy: "heuristic-fallback", clickResult }),
    };
  }

  await new Promise((resolve) => setTimeout(resolve, 2500));
  const afterTabs = await chrome.tabs.query({ windowId: command.payload.preferredWindowId });
  const newExternalTab =
    afterTabs.find((item) => !beforeTabIds.has(item.id) && item.url && !/linkedin\.com/i.test(new URL(item.url).hostname)) ?? null;

  if (newExternalTab?.url) {
    return {
      ok: true,
      externalUrl: newExternalTab.url,
      title: newExternalTab.title ?? tab.title ?? null,
      message: "Resolved external apply via heuristic top-card click",
      diagnostic: JSON.stringify({ strategy: "heuristic-new-tab", clickResult, tabId: newExternalTab.id }),
    };
  }

  const updatedTab = await chrome.tabs.get(tabId);
  if (updatedTab.url && updatedTab.url !== tab.url && !/linkedin\.com/i.test(new URL(updatedTab.url).hostname)) {
    return {
      ok: true,
      externalUrl: updatedTab.url,
      title: updatedTab.title ?? tab.title ?? null,
      message: "Resolved external apply via heuristic same-tab redirect",
      diagnostic: JSON.stringify({ strategy: "heuristic-same-tab", clickResult }),
    };
  }

  return {
    ok: false,
    externalUrl: null,
    title: updatedTab.title ?? tab.title ?? null,
    message: "Heuristic top-card click fired, but no external ATS URL appeared",
    diagnostic: JSON.stringify({ strategy: "heuristic-fallback", clickResult, currentUrl: updatedTab.url }),
  };
}

async function clickVisionTargetAndCaptureExternal(command, tabId) {
  const tab = await activateTabForInteraction(await chrome.tabs.get(tabId));
  const beforeTabs = await chrome.tabs.query({ windowId: command.payload.preferredWindowId });
  const beforeTabIds = new Set(beforeTabs.map((item) => item.id).filter(Boolean));
  const vision = await requestVisionClick(tab);
  if (!vision.ok || !vision.result?.found) {
    return {
      ok: false,
      externalUrl: null,
      title: tab.title ?? null,
      message: vision.ok ? "Vision fallback did not find an apply button" : "Vision fallback failed",
      diagnostic: JSON.stringify({ strategy: "vision-fallback", vision }),
    };
  }

  const clickResult = await performCoordinateClick(tabId, { x: vision.result.x, y: vision.result.y });
  if (!clickResult?.clicked) {
    return {
      ok: false,
      externalUrl: null,
      title: tab.title ?? null,
      message: "Vision fallback found a point, but coordinate click failed",
      diagnostic: JSON.stringify({ strategy: "vision-fallback", vision, clickResult }),
    };
  }

  await new Promise((resolve) => setTimeout(resolve, 2500));
  const afterTabs = await chrome.tabs.query({ windowId: command.payload.preferredWindowId });
  const newExternalTab =
    afterTabs.find((item) => !beforeTabIds.has(item.id) && item.url && !/linkedin\.com/i.test(new URL(item.url).hostname)) ?? null;

  if (newExternalTab?.url) {
    return {
      ok: true,
      externalUrl: newExternalTab.url,
      title: newExternalTab.title ?? tab.title ?? null,
      message: "Resolved external apply via vision-guided coordinate click",
      diagnostic: JSON.stringify({ strategy: "vision-new-tab", vision: vision.result, clickResult, tabId: newExternalTab.id }),
    };
  }

  const updatedTab = await chrome.tabs.get(tabId);
  if (updatedTab.url && updatedTab.url !== tab.url && !/linkedin\.com/i.test(new URL(updatedTab.url).hostname)) {
    return {
      ok: true,
      externalUrl: updatedTab.url,
      title: updatedTab.title ?? tab.title ?? null,
      message: "Resolved external apply via vision-guided same-tab redirect",
      diagnostic: JSON.stringify({ strategy: "vision-same-tab", vision: vision.result, clickResult }),
    };
  }

  return {
    ok: false,
    externalUrl: null,
    title: updatedTab.title ?? tab.title ?? null,
    message: "Vision fallback clicked a target, but no external ATS URL appeared",
    diagnostic: JSON.stringify({ strategy: "vision-fallback", vision: vision.result, clickResult, currentUrl: updatedTab.url }),
  };
}

async function executeResolveLinkedInExternalApply(command) {
  const tab = await findOrOpenLinkedInTab(command);
  if (!tab.id) throw new Error("LinkedIn tab is missing its tab id");

  const extraction = await extractExternalApply(tab.id);
  if (!extraction?.externalUrl) {
    const clickFallback = await clickApplyAndCaptureExternal(command, tab.id);
    if (clickFallback.ok) {
      await chrome.tabs.create({
        windowId: command.payload.preferredWindowId,
        url: clickFallback.externalUrl,
        active: false,
      });
      scheduleSync();
      return clickFallback;
    }

    const heuristicFallback = await clickHeuristicTargetAndCaptureExternal(command, tab.id);
    if (heuristicFallback.ok) {
      await chrome.tabs.create({
        windowId: command.payload.preferredWindowId,
        url: heuristicFallback.externalUrl,
        active: false,
      });
      scheduleSync();
      return heuristicFallback;
    }

    const visionFallback = await clickVisionTargetAndCaptureExternal(command, tab.id);
    if (visionFallback.ok) {
      await chrome.tabs.create({
        windowId: command.payload.preferredWindowId,
        url: visionFallback.externalUrl,
        active: false,
      });
      scheduleSync();
      return visionFallback;
    }

    return {
      ok: false,
      externalUrl: null,
      title: extraction?.title ?? tab.title ?? null,
      message: extraction?.message ?? "No external apply link was found",
      diagnostic: [extraction?.diagnostic, clickFallback.diagnostic, heuristicFallback.diagnostic, visionFallback.diagnostic].filter(Boolean).join(" | "),
    };
  }

  const externalUrl = extraction.externalUrl;
  const atsType = detectAtsType(externalUrl);
  await chrome.tabs.create({
    windowId: command.payload.preferredWindowId,
    url: externalUrl,
    active: false,
  });
  scheduleSync();

  return {
    ok: true,
    externalUrl,
    title: extraction.title ?? tab.title ?? null,
    message: `Opened ${atsType ?? "external"} apply tab from LinkedIn`,
    diagnostic: extraction.diagnostic ?? null,
  };
}

// LinkedIn's authenticated search results list is virtualized inside its
// own independently-scrolling pane (confirmed by the currentJobId=... split
// view URL shape) — the outer document doesn't scroll at all, so a single
// extraction pass right after page load only ever sees however many cards
// happened to render into the DOM for the first screenful. Async so it can
// scroll that inner pane and re-extract in a loop, deduping by href as it
// goes, up to a bounded number of rounds/results — "as many as possible"
// still needs *some* ceiling so a broad query doesn't turn one search into
// an unbounded scroll-forever session.
async function extractLinkedInSearchResultsInPage() {
  function extractOnce() {
    const anchors = Array.from(document.querySelectorAll("a[href*='/jobs/view/']"));

    return anchors.map((anchor) => {
      const container =
        anchor.closest("li") ??
        anchor.closest("div[data-occludable-job-id]") ??
        anchor.closest(".job-search-card") ??
        anchor.parentElement;
      const lines = (container?.textContent || "")
        .split("\n")
        .map((line) => line.replace(/\s+/g, " ").trim())
        .filter(Boolean);
      const title = (anchor.textContent || "").replace(/\s+/g, " ").trim();
      const filtered = lines.filter((line) => line !== title);

      let company = null;
      let location = null;
      let previewText = null;
      let postedLabel = null;
      let reposted = false;

      for (const line of filtered) {
        if (/\breposted\b/i.test(line)) {
          reposted = true;
        }
        if (!postedLabel && /\b(\d+\s+(second|minute|hour|day|week|month|year)s?\s+ago|just now|yesterday)\b/i.test(line)) {
          postedLabel = line;
          continue;
        }
        if (!company && line.length <= 80) {
          company = line;
          continue;
        }
        if (!location && /\b(remote|hybrid|on-site|onsite|san |new york|ca|ny|united states)\b/i.test(line)) {
          location = line;
          continue;
        }
        if (!previewText && line.length >= 30) {
          previewText = line;
        }
      }

      return { href: anchor.href, text: title, company, location, previewText, postedLabel, reposted };
    });
  }

  // Climbs every scrollable ancestor (not just the nearest one) and picks
  // whichever contains the MOST job-card anchors as descendants — the
  // nearest scrollable ancestor to a single card is often a small cosmetic
  // sub-scroller (e.g. a smooth-scroll wrapper around just that one card's
  // own inner content), not the actual results list pane that holds every
  // card. Scrolling the wrong one looks like it "works" (scrollTop moves)
  // but never reveals more cards, which is exactly what a bare
  // nearest-ancestor search silently got wrong here.
  function findScrollableAncestor(el) {
    const candidates = [];
    let node = el ? el.parentElement : null;
    while (node && node !== document.body) {
      const style = window.getComputedStyle(node);
      if ((style.overflowY === "auto" || style.overflowY === "scroll") && node.scrollHeight > node.clientHeight + 10) {
        candidates.push(node);
      }
      node = node.parentElement;
    }

    if (candidates.length === 0) {
      return { container: document.scrollingElement || document.documentElement, candidates: [] };
    }

    const scored = candidates.map((candidate) => ({
      candidate,
      anchorCount: candidate.querySelectorAll("a[href*='/jobs/view/']").length,
      className: candidate.className,
      scrollHeight: candidate.scrollHeight,
      clientHeight: candidate.clientHeight,
    }));
    scored.sort((a, b) => b.anchorCount - a.anchorCount);

    return { container: scored[0].candidate, candidates: scored };
  }

  const MAX_ROUNDS = 16;
  const MAX_RESULTS = 150;
  // LinkedIn's lazy-load trigger doesn't fire equally fast every run (real
  // network round-trip, sometimes a slow first attempt right after the tab
  // opens) — confirmed against real runs where an early round briefly
  // stalled before catching up. More stable rounds before giving up costs
  // a little time but avoids quitting on a run that just started slow.
  const STABLE_ROUNDS_BEFORE_STOP = 5;

  const seen = new Map();
  function collect(items) {
    for (const item of items) {
      if (!seen.has(item.href)) seen.set(item.href, item);
    }
  }

  const firstAnchor = document.querySelector("a[href*='/jobs/view/']");
  const { container: scrollContainer } = findScrollableAncestor(firstAnchor);
  const isWindowScroll = scrollContainer === document.scrollingElement || scrollContainer === document.documentElement;
  const roundCounts = [];

  let stableRounds = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    collect(extractOnce());
    const beforeCount = seen.size;

    if (isWindowScroll) {
      window.scrollBy(0, 900);
    } else {
      // Setting scrollTop directly does fire a native "scroll" event, but
      // some virtualized-list libraries specifically listen for wheel
      // events to decide when to fetch more — dispatching a real wheel
      // event alongside the scrollTop change covers both possibilities
      // without knowing which one this page actually uses internally.
      const rect = scrollContainer.getBoundingClientRect();
      scrollContainer.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          deltaY: scrollContainer.clientHeight * 0.9,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2,
        }),
      );
      scrollContainer.scrollTop += scrollContainer.clientHeight * 0.9;
    }
    // LinkedIn's "load more" is backed by a real network request, not just
    // a local render, and that round-trip's latency varies run to run.
    await new Promise((resolve) => setTimeout(resolve, 2200));
    collect(extractOnce());
    roundCounts.push(seen.size);

    if (seen.size === beforeCount) {
      stableRounds++;
      if (stableRounds >= STABLE_ROUNDS_BEFORE_STOP) break; // reached the end of what's loadable
    } else {
      stableRounds = 0;
    }
    if (seen.size >= MAX_RESULTS) break;
  }

  return {
    links: Array.from(seen.values()),
    debug: { roundCounts },
  };
}

function extractLinkedInPostingInPage() {
  const companySelectors = [
    ".job-details-jobs-unified-top-card__company-name",
    ".jobs-unified-top-card__company-name",
    ".topcard__org-name-link",
    ".topcard__flavor",
  ];
  let company = null;
  for (const selector of companySelectors) {
    const el = document.querySelector(selector);
    const text = el?.textContent?.replace(/\s+/g, " ").trim();
    if (text) {
      company = text;
      break;
    }
  }

  return {
    title: document.title || null,
    company,
    description: document.body.innerText || "",
  };
}

async function executeOpenLinkedInUrl(command) {
  const { windowId, url, mode } = command.payload;
  const tab = await chrome.tabs.create({ windowId, url, active: true });
  if (!tab.id) throw new Error("Chrome created a tab without an id");

  try {
    try {
      // LinkedIn's own pages are heavy SPAs that can take longer than the
      // default 15s to report "complete" — and being client-rendered, the
      // DOM is often already usable well before that fires anyway. Treat a
      // timeout here as non-fatal and proceed to extraction regardless,
      // rather than failing the whole command over a status flag that
      // doesn't reliably reflect whether the content is actually there.
      await waitForTabComplete(tab.id, 30000);
    } catch {
      // fall through to extraction below
    }
    // Give client-rendered content (job cards, top-card details) a moment
    // to finish painting in after the base document loads.
    await new Promise((resolve) => setTimeout(resolve, 1800));

    if (mode === "search") {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: extractLinkedInSearchResultsInPage,
      });
      return {
        ok: true,
        mode: "search",
        results: result?.links ?? [],
        diagnostic: JSON.stringify(result?.debug ?? null),
      };
    }

    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractLinkedInPostingInPage,
    });
    return {
      ok: true,
      mode: "posting",
      title: result?.title ?? null,
      company: result?.company ?? null,
      description: result?.description ?? "",
    };
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

async function executeCommand(command) {
  if (!command) return false;

  let result;
  try {
    if (command.type === "resolve_linkedin_external_apply") {
      result = await executeResolveLinkedInExternalApply(command);
    } else if (command.type === "open_linkedin_url") {
      result = await executeOpenLinkedInUrl(command);
    } else {
      result = { ok: false, message: `Unsupported command type: ${command.type}` };
    }
  } catch (error) {
    result = {
      ok: false,
      message: error?.message ?? String(error),
    };
  }

  await fetchFromLocalApp(`/api/extension/commands/${command.id}/result`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(result),
  });
  return true;
}

async function pollForCommand() {
  try {
    const response = await fetchFromLocalApp("/api/extension/commands/next");
    if (!response.ok) return false;
    const data = await response.json();
    return await executeCommand(data.command ?? null);
  } catch {
    return false;
  }
}

function scheduleSync() {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    syncWindows().catch(() => {});
  }, 300);
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "SYNC_WINDOWS") return false;

  syncWindows()
    .then((data) => sendResponse({ ok: true, data }))
    .catch((error) => sendResponse({ ok: false, error: error.message ?? String(error) }));

  return true;
});

chrome.runtime.onStartup.addListener(scheduleSync);
chrome.runtime.onInstalled.addListener(scheduleSync);
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(COMMAND_ALARM, { periodInMinutes: 0.5 });
});
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(COMMAND_ALARM, { periodInMinutes: 0.5 });
  pollForCommand().catch(() => {});
});
chrome.tabs.onActivated.addListener(scheduleSync);
chrome.tabs.onAttached.addListener(scheduleSync);
chrome.tabs.onCreated.addListener(scheduleSync);
chrome.tabs.onDetached.addListener(scheduleSync);
chrome.tabs.onRemoved.addListener(scheduleSync);
chrome.tabs.onUpdated.addListener(scheduleSync);
chrome.windows.onCreated.addListener(scheduleSync);
chrome.windows.onFocusChanged.addListener(scheduleSync);
chrome.windows.onRemoved.addListener(scheduleSync);
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== COMMAND_ALARM) return;
  pollForCommand().catch(() => {});
});
