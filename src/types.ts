export type AtsType = "ashby" | "gem" | "greenhouse" | "lever" | "workday" | "linkedin" | null;

export interface ResumeData {
  workHistory: Array<{
    company: string;
    title: string;
    startDate: string;
    endDate: string;
    bullets: string[];
  }>;
  skills: string[];
  education: Array<{ school: string; degree: string; field: string; year: string }>;
}

export interface Profile {
  id: 1;
  fullName: string;
  email: string;
  phone: string;
  location: string;
  resumeData: ResumeData;
  resumePdfPath: string | null;
  preferredWindowId: number | null;
  preferredExtensionWindowId: number | null;
  coverLetterTemplate: string;
  defaultAnswers: Record<string, string>;
  updatedAt: string;
}

export interface ExtensionTabSnapshot {
  tabId: number;
  url: string | null;
  title: string | null;
  active: boolean;
}

export interface ExtensionWindowSnapshot {
  windowId: number;
  focused: boolean;
  windowType: string | null;
  tabs: ExtensionTabSnapshot[];
  lastSeenAt: string;
}

export type JobSource = "manual_url" | "ats_api" | "linkedin_search";
export type JobMatchBucket = "strong_match" | "consider" | "unlikely" | null;

export type JobStatus =
  | "queued_for_approval"
  | "queued"
  | "materials_drafted"
  | "materials_approved"
  | "form_filling"
  | "ready_for_review"
  | "submitted"
  | "skipped"
  | "error";

export interface Job {
  id: number;
  source: JobSource;
  url: string;
  atsType: AtsType;
  title: string | null;
  company: string | null;
  location: string | null;
  description: string | null;
  matchScore: number | null;
  matchBucket: JobMatchBucket;
  matchReasons: string[];
  postedLabel: string | null;
  postedDate: string | null;
  reposted: boolean;
  status: JobStatus;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Materials {
  id: number;
  jobId: number;
  resumeSummary: string | null;
  resumeBullets: string[];
  coverLetter: string | null;
  screeningAnswers: Array<{ question: string; answer: string }>;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
