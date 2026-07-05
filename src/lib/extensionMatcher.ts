import { db } from "../db/index.js";
import { getProfile } from "./repo.js";
import { detectAtsType } from "../browser/scrape.js";
import type { ExtensionWindowSnapshot, Job } from "../types.js";
import { extractLinkedInJobId } from "./linkedinJobId.js";

export interface MatchedExternalApplyTab {
  tabId: number;
  url: string;
  title: string | null;
  active: boolean;
  atsType: Exclude<ReturnType<typeof detectAtsType>, "linkedin" | null>;
  titleScore: number;
}

export interface SelectedExtensionWindowContext {
  preferredExtensionWindowId: number | null;
  selectedWindow: ExtensionWindowSnapshot | null;
  activeTab: ExtensionWindowSnapshot["tabs"][number] | null;
  linkedinJobTabs: ExtensionWindowSnapshot["tabs"];
  atsTabs: Array<ExtensionWindowSnapshot["tabs"][number] & { atsType: ReturnType<typeof detectAtsType> }>;
  matchedExternalApplyTab: MatchedExternalApplyTab | null;
}

function normalizeCompanyHint(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/\|\s*linkedin$/i, "")
    .replace(/\b(inc|llc|corp|corporation|company|co|ltd|limited|gmbh|technologies|technology|systems|labs|lab|ai)\b/gi, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractCompanyHintFromLinkedInTitle(title: string | null | undefined): string | null {
  const raw = String(title ?? "").split("|").map((part) => part.trim()).filter(Boolean);
  if (raw.length < 2) return null;
  const companyPart = raw[1] ?? null;
  const normalized = normalizeCompanyHint(companyPart);
  return normalized || null;
}

export function companyMatchScore(
  companyHint: string | null | undefined,
  candidateUrl: string | null | undefined,
  candidateTitle: string | null | undefined,
): number {
  const normalizedCompany = normalizeCompanyHint(companyHint);
  if (!normalizedCompany) return 0;

  const haystack = normalizeCompanyHint(`${candidateUrl ?? ""} ${candidateTitle ?? ""}`);
  if (!haystack) return 0;

  const companyTokens = normalizedCompany.split(" ").filter(Boolean);
  if (companyTokens.length === 0) return 0;

  let hits = 0;
  for (const token of companyTokens) {
    if (haystack.includes(token)) hits += 1;
  }
  return hits / companyTokens.length;
}

function toMatchedExternalApplyTab(
  candidate: (ExtensionWindowSnapshot["tabs"][number] & { atsType: ReturnType<typeof detectAtsType> }) | null,
  titleScore = 0,
): MatchedExternalApplyTab | null {
  if (!candidate?.url || !candidate.atsType || candidate.atsType === "linkedin") return null;
  return {
    ...candidate,
    url: candidate.url,
    atsType: candidate.atsType,
    titleScore,
  };
}

function normalizeTitle(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/\|\s*linkedin$/i, "")
    .replace(/^job application for\s*/i, "")
    .replace(/\s+at\s+.+$/i, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleOverlapScore(a: string | null | undefined, b: string | null | undefined): number {
  const left = new Set(normalizeTitle(a).split(" ").filter(Boolean));
  const right = new Set(normalizeTitle(b).split(" ").filter(Boolean));
  if (left.size === 0 || right.size === 0) return 0;

  let overlap = 0;
  for (const token of left) {
    if (right.has(token)) overlap += 1;
  }
  return overlap / Math.max(left.size, right.size);
}

export function listExtensionWindows(): ExtensionWindowSnapshot[] {
  const windowRows = db.prepare("SELECT * FROM extension_windows ORDER BY focused DESC, last_seen_at DESC").all() as Array<{
    window_id: number;
    focused: number;
    window_type: string | null;
    last_seen_at: string;
  }>;

  const tabRows = db.prepare("SELECT * FROM extension_tabs ORDER BY window_id ASC, active DESC, tab_id ASC").all() as Array<{
    tab_id: number;
    window_id: number;
    url: string | null;
    title: string | null;
    active: number;
  }>;

  const tabsByWindowId = new Map<number, ExtensionWindowSnapshot["tabs"]>();
  for (const row of tabRows) {
    const tabs = tabsByWindowId.get(row.window_id) ?? [];
    tabs.push({
      tabId: row.tab_id,
      url: row.url,
      title: row.title,
      active: Boolean(row.active),
    });
    tabsByWindowId.set(row.window_id, tabs);
  }

  return windowRows.map((row) => ({
    windowId: row.window_id,
    focused: Boolean(row.focused),
    windowType: row.window_type,
    tabs: tabsByWindowId.get(row.window_id) ?? [],
    lastSeenAt: row.last_seen_at,
  }));
}

function getSelectedExtensionWindow(): ExtensionWindowSnapshot | null {
  const preferredWindowId = getProfile()?.preferredExtensionWindowId ?? null;
  if (preferredWindowId === null) return null;
  return listExtensionWindows().find((windowInfo) => windowInfo.windowId === preferredWindowId) ?? null;
}

export function buildSelectedExtensionWindowContext(): SelectedExtensionWindowContext {
  const selectedWindow = getSelectedExtensionWindow();
  const preferredExtensionWindowId = getProfile()?.preferredExtensionWindowId ?? null;
  if (!selectedWindow) {
    return {
      preferredExtensionWindowId,
      selectedWindow: null,
      activeTab: null,
      linkedinJobTabs: [],
      atsTabs: [],
      matchedExternalApplyTab: null,
    };
  }

  const activeTab = selectedWindow.tabs.find((tab) => tab.active) ?? null;
  const linkedinJobTabs = selectedWindow.tabs.filter((tab) => {
    if (!tab.url) return false;
    return detectAtsType(tab.url) === "linkedin" && /linkedin\.com\/jobs\/view\//i.test(tab.url);
  });
  const atsTabs = selectedWindow.tabs
    .filter((tab) => {
      if (!tab.url) return false;
      const atsType = detectAtsType(tab.url);
      return atsType !== null && atsType !== "linkedin";
    })
    .map((tab) => ({
      ...tab,
      atsType: tab.url ? detectAtsType(tab.url) : null,
    }));

  let matchedExternalApplyTab: MatchedExternalApplyTab | null = null;
  const anchorTab = activeTab && linkedinJobTabs.some((tab) => tab.tabId === activeTab.tabId)
    ? activeTab
    : linkedinJobTabs[linkedinJobTabs.length - 1] ?? null;
  const companyHint = extractCompanyHintFromLinkedInTitle(anchorTab?.title);

  if (anchorTab) {
    let bestScore = 0;
    for (const candidate of atsTabs) {
      const companyScore = companyMatchScore(companyHint, candidate.url, candidate.title);
      const score = companyScore > 0 ? companyScore + titleOverlapScore(anchorTab.title, candidate.title) : 0;
      if (score > bestScore && candidate.atsType && candidate.atsType !== "linkedin") {
        bestScore = score;
        matchedExternalApplyTab = toMatchedExternalApplyTab(candidate, score);
      }
    }
  }

  return {
    preferredExtensionWindowId,
    selectedWindow,
    activeTab,
    linkedinJobTabs,
    atsTabs,
    matchedExternalApplyTab,
  };
}

export function resolveMatchedExternalApplyForJob(job: Pick<Job, "url" | "title">): MatchedExternalApplyTab | null {
  const base = buildSelectedExtensionWindowContext();
  if (!base.selectedWindow) return null;

  const targetLinkedInJobId = extractLinkedInJobId(job.url);
  const exactLinkedInTabs = base.linkedinJobTabs.filter((tab) => {
      if (tab.url === job.url) return true;
      if (!targetLinkedInJobId) return false;
      return extractLinkedInJobId(tab.url) === targetLinkedInJobId;
  });
  let anchorLinkedInTab = exactLinkedInTabs[exactLinkedInTabs.length - 1] ?? null;

  if (!anchorLinkedInTab) return null;
  const companyHint = extractCompanyHintFromLinkedInTitle(anchorLinkedInTab.title);

  let matchedExternalApplyTab: MatchedExternalApplyTab | null = null;
  let bestScore = 0;
  for (const candidate of base.atsTabs) {
    const companyScore = companyMatchScore(companyHint, candidate.url, candidate.title);
    const score = companyScore > 0 ? companyScore + titleOverlapScore(anchorLinkedInTab.title, candidate.title) : 0;
    if (score > bestScore && candidate.atsType && candidate.atsType !== "linkedin") {
      bestScore = score;
      matchedExternalApplyTab = toMatchedExternalApplyTab(candidate, score);
    }
  }

  return matchedExternalApplyTab;
}

export function resolveAnyExternalApplyInSelectedWindow(job?: Pick<Job, "url" | "title">): MatchedExternalApplyTab | null {
  const base = buildSelectedExtensionWindowContext();
  if (!base.selectedWindow || base.atsTabs.length === 0) return null;

  let companyHint: string | null = null;
  if (job?.url) {
    const targetLinkedInJobId = extractLinkedInJobId(job.url);
    const matchingLinkedInTab = base.linkedinJobTabs.find((tab) => {
      if (tab.url === job.url) return true;
      if (!targetLinkedInJobId) return false;
      return extractLinkedInJobId(tab.url) === targetLinkedInJobId;
    });
    companyHint = extractCompanyHintFromLinkedInTitle(matchingLinkedInTab?.title ?? job.title ?? null);
  }

  if (companyHint) {
    let bestCandidate: MatchedExternalApplyTab | null = null;
    let bestScore = 0;
    for (const candidate of base.atsTabs) {
      const score = companyMatchScore(companyHint, candidate.url, candidate.title);
      if (score > bestScore) {
        bestScore = score;
        bestCandidate = toMatchedExternalApplyTab(candidate, score);
      }
    }
    if (bestCandidate && bestScore > 0) return bestCandidate;
  }

  const activeAtsTab = base.activeTab?.url
    ? base.atsTabs.find((candidate) => candidate.tabId === base.activeTab?.tabId) ?? null
    : null;
  if (activeAtsTab) return toMatchedExternalApplyTab(activeAtsTab, 0);

  if (base.matchedExternalApplyTab) return base.matchedExternalApplyTab;

  const mostRecentVisibleAtsTab = base.atsTabs[0] ?? null;
  return toMatchedExternalApplyTab(mostRecentVisibleAtsTab, 0);
}
