import type { FieldSnapshot } from "../browser/snapshot.js";
import type { Profile } from "../types.js";

interface KnownAnswer {
  value: string;
  source: string;
}

export interface FieldAnswerHint {
  agentId: string;
  value: string;
  source: string;
  reason: string;
}

function normalize(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/https?:\/\//g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function compact(value: string | null | undefined): string {
  return (value ?? "").trim();
}

function collectKnownAnswers(profile: Profile): Record<string, KnownAnswer> {
  const answers: Record<string, KnownAnswer> = {
    name: { value: profile.fullName, source: "profile.fullName" },
    email: { value: profile.email, source: "profile.email" },
    phone: { value: profile.phone, source: "profile.phone" },
    location: { value: profile.location, source: "profile.location" },
  };

  for (const [rawKey, rawValue] of Object.entries(profile.defaultAnswers ?? {})) {
    const value = compact(rawValue);
    if (!value) continue;
    const key = normalize(rawKey);

    if (key.includes("candidate website") || key === "website" || key.includes("portfolio")) {
      answers.website ??= { value, source: `defaultAnswers.${rawKey}` };
    }
    if (key.includes("candidate linkedin") || key === "linkedin" || key.includes("linkedin url")) {
      answers.linkedin ??= { value, source: `defaultAnswers.${rawKey}` };
    }
    if (key.includes("candidate github") || key === "github" || key.includes("github url")) {
      answers.github ??= { value, source: `defaultAnswers.${rawKey}` };
    }
    if (
      key.includes("work authorization") ||
      key.includes("authorized to work") ||
      key.includes("legally authorized")
    ) {
      answers.workAuthorization ??= { value, source: `defaultAnswers.${rawKey}` };
    }
    if (key.includes("sponsorship") || key.includes("visa")) {
      answers.sponsorship ??= { value, source: `defaultAnswers.${rawKey}` };
    }
    if (key.includes("pronouns")) {
      answers.pronouns ??= { value, source: `defaultAnswers.${rawKey}` };
    }
  }

  return answers;
}

function fieldSearchText(field: FieldSnapshot): string {
  return normalize([field.label, field.name, field.id, field.placeholder, field.text].filter(Boolean).join(" "));
}

function looksLikeUrlField(field: FieldSnapshot): boolean {
  return field.type === "url" || /url|website|portfolio|linkedin|github/.test(fieldSearchText(field));
}

function chooseCategory(field: FieldSnapshot): { category: keyof ReturnType<typeof collectKnownAnswers>; reason: string } | null {
  const text = fieldSearchText(field);

  if (/github/.test(text)) return { category: "github", reason: "field mentions GitHub" };
  if (/linkedin/.test(text)) return { category: "linkedin", reason: "field mentions LinkedIn" };
  if (/\b(website|portfolio|personal site|homepage)\b/.test(text) && looksLikeUrlField(field)) {
    return { category: "website", reason: "field looks like a website/portfolio URL" };
  }
  if (
    /\b(work authorization|authorized to work|legally authorized|eligible to work|work permit)\b/.test(text)
  ) {
    return { category: "workAuthorization", reason: "field asks about work authorization" };
  }
  if (/\b(sponsorship|visa|immigration support)\b/.test(text)) {
    return { category: "sponsorship", reason: "field asks about sponsorship or visa needs" };
  }
  if (/\bpronouns?\b/.test(text)) return { category: "pronouns", reason: "field asks about pronouns" };
  if (/\bemail|e mail\b/.test(text)) return { category: "email", reason: "field asks for email" };
  if (/\bphone|mobile|cell\b/.test(text)) return { category: "phone", reason: "field asks for phone" };
  if (/\b(full name|legal name|name)\b/.test(text)) return { category: "name", reason: "field asks for name" };
  if (/\b(location|city|current city|where are you based)\b/.test(text)) {
    return { category: "location", reason: "field asks for location" };
  }

  return null;
}

export function buildFieldAnswerHints(fields: FieldSnapshot[], profile: Profile): FieldAnswerHint[] {
  const answers = collectKnownAnswers(profile);

  return fields
    .map((field) => {
      const match = chooseCategory(field);
      if (!match) return null;
      const answer = answers[match.category];
      if (!answer) return null;
      return {
        agentId: field.agentId,
        value: answer.value,
        source: answer.source,
        reason: match.reason,
      } satisfies FieldAnswerHint;
    })
    .filter((hint): hint is FieldAnswerHint => hint !== null);
}

