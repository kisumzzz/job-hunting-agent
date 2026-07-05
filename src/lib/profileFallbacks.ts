import type { Profile } from "../types.js";

function normalizeString(value: string | null | undefined): string {
  return (value ?? "").trim();
}

function firstNonEmpty(...values: Array<string | null | undefined>): string {
  for (const value of values) {
    const normalized = normalizeString(value);
    if (normalized) return normalized;
  }
  return "";
}

export function applyProfileEnvFallbacks(profile: Profile): Profile {
  return {
    ...profile,
    fullName: firstNonEmpty(profile.fullName, process.env.PROFILE_FULL_NAME),
    email: firstNonEmpty(profile.email, process.env.PROFILE_EMAIL),
    phone: firstNonEmpty(profile.phone, process.env.PROFILE_PHONE),
    location: firstNonEmpty(profile.location, process.env.PROFILE_LOCATION),
  };
}

export function getMissingRequiredProfileFields(profile: Profile): string[] {
  const missing: string[] = [];
  if (!normalizeString(profile.fullName)) missing.push("name");
  if (!normalizeString(profile.email)) missing.push("email");
  return missing;
}
