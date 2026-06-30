import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import type { Profile } from "../types.js";

interface ProfileRow {
  id: 1;
  full_name: string;
  email: string;
  phone: string;
  resume_data_json: string;
  resume_pdf_path: string | null;
  cover_letter_template: string;
  default_answers_json: string;
  updated_at: string;
}

function rowToProfile(row: ProfileRow): Profile {
  return {
    id: 1,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    resumeData: JSON.parse(row.resume_data_json),
    resumePdfPath: row.resume_pdf_path,
    coverLetterTemplate: row.cover_letter_template,
    defaultAnswers: JSON.parse(row.default_answers_json),
    updatedAt: row.updated_at,
  };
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

  app.put<{
    Body: {
      fullName: string;
      email: string;
      phone: string;
      resumeData: Profile["resumeData"];
      coverLetterTemplate: string;
      defaultAnswers: Record<string, string>;
    };
  }>("/api/profile", async (request) => {
    ensureProfileRow();
    const { fullName, email, phone, resumeData, coverLetterTemplate, defaultAnswers } =
      request.body;
    db.prepare(
      `UPDATE profile SET
        full_name = ?, email = ?, phone = ?,
        resume_data_json = ?, cover_letter_template = ?, default_answers_json = ?,
        updated_at = datetime('now')
       WHERE id = 1`,
    ).run(
      fullName,
      email,
      phone,
      JSON.stringify(resumeData),
      coverLetterTemplate,
      JSON.stringify(defaultAnswers),
    );
    const row = db.prepare("SELECT * FROM profile WHERE id = 1").get() as ProfileRow;
    return rowToProfile(row);
  });
}
