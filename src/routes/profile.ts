import type { FastifyInstance } from "fastify";
import { existsSync, copyFileSync, mkdirSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "../db/index.js";
import { mergeManagedProfileDefaultAnswers } from "../lib/profileDefaultAnswers.js";
import { applyProfileEnvFallbacks } from "../lib/profileFallbacks.js";
import type { Profile } from "../types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RESUMES_DIR = join(__dirname, "..", "..", "data", "resumes");

interface ProfileRow {
  id: 1;
  full_name: string;
  email: string;
  phone: string;
  location: string | null;
  resume_data_json: string;
  resume_pdf_path: string | null;
  preferred_window_id: number | null;
  preferred_extension_window_id: number | null;
  cover_letter_template: string;
  default_answers_json: string;
  updated_at: string;
}

function rowToProfile(row: ProfileRow): Profile {
  const resumeData = JSON.parse(row.resume_data_json);
  const defaultAnswers = mergeManagedProfileDefaultAnswers(
    {
      fullName: row.full_name,
      email: row.email,
      phone: row.phone,
      location: row.location ?? "",
      resumeData,
    },
    JSON.parse(row.default_answers_json),
  );

  return applyProfileEnvFallbacks({
    id: 1,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    location: row.location ?? "",
    resumeData,
    resumePdfPath: row.resume_pdf_path,
    preferredWindowId: row.preferred_window_id,
    preferredExtensionWindowId: row.preferred_extension_window_id,
    coverLetterTemplate: row.cover_letter_template,
    defaultAnswers,
    updatedAt: row.updated_at,
  });
}

function ensureProfileRow(): void {
  db.prepare("INSERT OR IGNORE INTO profile (id) VALUES (1)").run();
}

export async function profileRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/profile", async () => {
    ensureProfileRow();
    const row = db.prepare("SELECT * FROM profile WHERE id = 1").get() as ProfileRow;
    return rowToProfile(row);
  });

  app.post<{ Body: { preferredWindowId: number | null } }>(
    "/api/profile/preferred-window",
    async (request, reply) => {
      ensureProfileRow();
      const { preferredWindowId } = request.body;
      if (preferredWindowId !== null && !Number.isInteger(preferredWindowId)) {
        return reply.code(400).send({ error: "preferredWindowId must be an integer or null" });
      }

      db.prepare(
        "UPDATE profile SET preferred_window_id = ?, updated_at = datetime('now') WHERE id = 1",
      ).run(preferredWindowId);

      const row = db.prepare("SELECT * FROM profile WHERE id = 1").get() as ProfileRow;
      return rowToProfile(row);
    },
  );

  app.post<{ Body: { preferredExtensionWindowId: number | null } }>(
    "/api/profile/preferred-extension-window",
    async (request, reply) => {
      ensureProfileRow();
      const { preferredExtensionWindowId } = request.body;
      if (preferredExtensionWindowId !== null && !Number.isInteger(preferredExtensionWindowId)) {
        return reply.code(400).send({ error: "preferredExtensionWindowId must be an integer or null" });
      }

      db.prepare(
        "UPDATE profile SET preferred_extension_window_id = ?, updated_at = datetime('now') WHERE id = 1",
      ).run(preferredExtensionWindowId);

      const row = db.prepare("SELECT * FROM profile WHERE id = 1").get() as ProfileRow;
      return rowToProfile(row);
    },
  );

  app.put<{
    Body: {
      fullName: string;
      email: string;
      phone: string;
      location: string;
      resumeData: Profile["resumeData"];
      coverLetterTemplate: string;
      defaultAnswers: Record<string, string>;
    };
  }>("/api/profile", async (request) => {
    ensureProfileRow();
    const { fullName, email, phone, location, resumeData, coverLetterTemplate, defaultAnswers } =
      request.body;
    const mergedDefaultAnswers = mergeManagedProfileDefaultAnswers(
      { fullName, email, phone, location, resumeData },
      defaultAnswers,
    );
    db.prepare(
      `UPDATE profile SET
        full_name = ?, email = ?, phone = ?, location = ?,
        resume_data_json = ?, cover_letter_template = ?, default_answers_json = ?,
        updated_at = datetime('now')
       WHERE id = 1`,
    ).run(
      fullName,
      email,
      phone,
      location,
      JSON.stringify(resumeData),
      coverLetterTemplate,
      JSON.stringify(mergedDefaultAnswers),
    );
    const row = db.prepare("SELECT * FROM profile WHERE id = 1").get() as ProfileRow;
    return rowToProfile(row);
  });

  // Points the profile at a resume PDF already sitting somewhere on this
  // machine — this is a local single-user tool, so a plain filesystem path
  // is simpler than building multipart upload handling for one person. The
  // file is copied into data/resumes/ so the stored path stays valid even
  // if the original gets moved, and so upload_file's path allowlist (see
  // agent/loop.ts) always resolves to something stable under our control.
  app.post<{ Body: { path: string } }>("/api/profile/resume-path", async (request, reply) => {
    const sourcePath = request.body.path?.trim();
    if (!sourcePath) return reply.code(400).send({ error: "path is required" });
    if (!existsSync(sourcePath)) {
      return reply.code(400).send({ error: `File not found: ${sourcePath}` });
    }
    if (extname(sourcePath).toLowerCase() !== ".pdf") {
      return reply.code(400).send({ error: "Only .pdf resumes are supported in v1" });
    }

    ensureProfileRow();
    mkdirSync(RESUMES_DIR, { recursive: true });
    const destPath = join(RESUMES_DIR, "resume.pdf");
    copyFileSync(sourcePath, destPath);

    db.prepare("UPDATE profile SET resume_pdf_path = ?, updated_at = datetime('now') WHERE id = 1").run(
      destPath,
    );
    const row = db.prepare("SELECT * FROM profile WHERE id = 1").get() as ProfileRow;
    return rowToProfile(row);
  });
}
