import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DB_PATH = join(__dirname, "..", "..", "data", "app.db");

export const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

function ensureColumn(tableName: string, columnName: string, columnSql: string): void {
  const columns = db
    .prepare(`PRAGMA table_info(${tableName})`)
    .all() as Array<{ name: string }>;
  const hasColumn = columns.some((column) => column.name === columnName);
  if (!hasColumn) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnSql}`);
  }
}

export function migrate(): void {
  const schema = readFileSync(join(__dirname, "schema.sql"), "utf-8");
  db.exec(schema);

  ensureColumn("jobs", "location", "location TEXT");
  ensureColumn("jobs", "match_score", "match_score INTEGER");
  ensureColumn("jobs", "match_bucket", "match_bucket TEXT");
  ensureColumn("jobs", "match_reasons", "match_reasons TEXT");
  ensureColumn("jobs", "posted_label", "posted_label TEXT");
  ensureColumn("jobs", "posted_date", "posted_date TEXT");
  ensureColumn("jobs", "reposted", "reposted INTEGER NOT NULL DEFAULT 0");
  ensureColumn("jobs", "submitted_at", "submitted_at TEXT");
  ensureColumn("profile", "preferred_window_id", "preferred_window_id INTEGER");
  ensureColumn("profile", "preferred_extension_window_id", "preferred_extension_window_id INTEGER");
  ensureColumn("profile", "location", "location TEXT");

  db.exec(`
    UPDATE jobs
       SET submitted_at = (
         SELECT MAX(created_at)
           FROM status_history
          WHERE status_history.job_id = jobs.id
            AND status_history.to_status = 'submitted'
       )
     WHERE status = 'submitted'
       AND submitted_at IS NULL
  `);
}
