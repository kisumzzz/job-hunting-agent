import type { Profile, ResumeData } from "../types.js";

const MANAGED_DEFAULT_ANSWER_KEYS = [
  "candidate_name",
  "candidate_email",
  "candidate_phone",
  "candidate_location",
  "candidate_resume",
  "candidate_work_history",
  "candidate_education",
  "candidate_skills",
] as const;

function compact(value: string | null | undefined): string {
  return (value ?? "").trim();
}

function formatWorkHistory(resumeData: ResumeData): string {
  return resumeData.workHistory
    .map((item) => {
      const company = compact(item.company) || "(unknown company)";
      const title = compact(item.title) || "(unknown title)";
      const start = compact(item.startDate) || "?";
      const end = compact(item.endDate) || "Present";
      const bullets = (item.bullets ?? [])
        .map((bullet) => compact(bullet))
        .filter(Boolean)
        .map((bullet) => `- ${bullet}`)
        .join("\n");
      return `${title} @ ${company} (${start} - ${end})${bullets ? `\n${bullets}` : ""}`;
    })
    .filter(Boolean)
    .join("\n\n");
}

function formatEducation(resumeData: ResumeData): string {
  return resumeData.education
    .map((item) => {
      const school = compact(item.school) || "(unknown school)";
      const degree = compact(item.degree);
      const field = compact(item.field);
      const year = compact(item.year);
      return [school, degree, field, year].filter(Boolean).join(" | ");
    })
    .filter(Boolean)
    .join("\n");
}

function formatResume(profile: Pick<Profile, "resumeData">): string {
  const sections: string[] = [];

  const workHistory = formatWorkHistory(profile.resumeData);
  if (workHistory) sections.push(`Work history:\n${workHistory}`);

  const education = formatEducation(profile.resumeData);
  if (education) sections.push(`Education:\n${education}`);

  const skills = (profile.resumeData.skills ?? []).map((skill) => compact(skill)).filter(Boolean);
  if (skills.length > 0) sections.push(`Skills:\n${skills.join(", ")}`);

  return sections.join("\n\n");
}

export function mergeManagedProfileDefaultAnswers(
  profile: Pick<Profile, "fullName" | "email" | "phone" | "location" | "resumeData">,
  defaultAnswers: Record<string, string>,
): Record<string, string> {
  const preservedEntries = Object.entries(defaultAnswers ?? {}).filter(
    ([key]) => !MANAGED_DEFAULT_ANSWER_KEYS.includes(key as (typeof MANAGED_DEFAULT_ANSWER_KEYS)[number]),
  );

  return {
    ...Object.fromEntries(preservedEntries),
    candidate_name: compact(profile.fullName),
    candidate_email: compact(profile.email),
    candidate_phone: compact(profile.phone),
    candidate_location: compact(profile.location),
    candidate_resume: formatResume(profile),
    candidate_work_history: formatWorkHistory(profile.resumeData),
    candidate_education: formatEducation(profile.resumeData),
    candidate_skills: (profile.resumeData.skills ?? []).map((skill) => compact(skill)).filter(Boolean).join(", "),
  };
}
