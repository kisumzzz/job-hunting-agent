# Job Apply

A local, single-user job application co-pilot. It drives a real, visible browser to fill out job application forms on Greenhouse, Lever, Ashby, Workday, and LinkedIn Easy Apply — using your own LLM API key — but **it never submits anything**. The human always clicks the real submit button.

## Core safety principles (non-negotiable)

These are architectural, not configuration:

- **No "submit" action exists.** The agent's tool schema (`src/browser/executor.ts`) has no submit action at all — it's not possible for the agent to submit a form even if it tried.
- **Default-deny click classifier.** Every `click` the agent attempts is checked by `src/browser/submitClassifier.ts` before it runs. Only known-safe navigation phrases ("Next", "Continue", "Back", ...) are allowed through; anything unrecognized is blocked, including ambiguous cases. A false positive just means a run pauses one step early for human review — the one outcome this exists to prevent is a false negative (a real submit click slipping through).
- **The browser is always visible.** Never headless. You're meant to be watching.
- **A human is the only thing that can mark a job "submitted."** The tool records the state you tell it, via a click you make yourself in Settings/the job page — it never infers this on its own.
- **Rate limits are enforced server-side**, not just hidden in the UI (`src/lib/rateLimiter.ts`).
- **No anti-detection engineering.** No browser fingerprint spoofing, no mouse-trajectory faking, no IP rotation. LinkedIn automation carries residual account-risk that this tool does not try to eliminate — it only keeps request volume/pacing conservative.

## How it works

```
Browser (localhost UI, vanilla HTML/JS)
        │ REST/JSON
Fastify server (Node/TS)
  ├─ Profile store (resume data, default answers)
  ├─ Job intake (paste a URL, or LinkedIn keyword search)
  ├─ Material generator (tailored resume bullets / cover letter / screening answers)
  ├─ Form-filling agent loop (LLM tool-use + Playwright executor)
  └─ Status tracking / audit log / rate limiter
        │
SQLite (data/app.db) + local files (resume PDF, screenshots)
```

Jobs move through a state machine: `queued_for_approval → queued → materials_drafted → materials_approved → form_filling → ready_for_review → submitted / skipped / error` (see `src/lib/statusMachine.ts`). Every agent action (click/type/select/etc.) is written to an audit log you can review per job.

LinkedIn search and job-page scraping go through a **Chrome Extension** that opens tabs in your own, already-logged-in Chrome window (see [Chrome Extension setup](#chrome-extension-setup)) — not a separate automation browser — since a separate profile's LinkedIn session tends to silently drift out of being logged in. Other ATSs (Greenhouse/Lever/Ashby/Workday) and the actual form-filling agent run through a Playwright-controlled Chrome instance instead.

## Setup

Requires Node.js and npm.

```bash
npm install
cp .env.example .env
# edit .env: set LLM_API_KEY and LLM_BASE_URL to any OpenAI-compatible endpoint
# (DeepSeek, DashScope/Qwen, etc.)
npm run migrate
npm run dev
```

The server listens on `http://127.0.0.1:3000` (override with `PORT` in `.env`).

### Database

The SQLite database lives at `data/app.db`, created automatically on first run — `data/` is gitignored, so a fresh clone/machine always starts with an empty DB. Migrations (`src/db/schema.sql` plus a few idempotent `ALTER TABLE` checks in `src/db/index.ts`) run automatically every time the server starts (`src/server.ts`), so in normal use you don't need to think about this at all.

`npm run migrate` runs the same migration standalone, without starting the server — useful right after cloning if you want to inspect/seed the DB before running `npm run dev` for the first time, or in a script/CI context. It's safe to run repeatedly (including after pulling code that adds new columns) since every step checks whether it's already applied before doing anything.

Key `.env` values (see `.env.example` for the full list):

- `LLM_API_KEY` / `LLM_BASE_URL` — your own API key and an OpenAI-compatible base URL
- `MATERIAL_GENERATOR_MODEL` / `FORM_FILL_AGENT_MODEL` — model overrides (material generation is a single structured call; form-filling is a longer agent loop, so you may want a stronger model there)
- `DAILY_APPLY_CAP` (default 15), `DAILY_LINKEDIN_SEARCH_RUN_CAP` (default 3), `LINKEDIN_SEARCH_RESULTS_PER_RUN_CAP` (default 25) — server-enforced daily limits; set to `0` for unlimited
- `PROFILE_FULL_NAME` / `PROFILE_EMAIL` / `PROFILE_PHONE` / `PROFILE_LOCATION` — optional fallbacks used if the profile in Settings is incomplete

Fill in your profile at `/settings.html`: name/contact info, resume data (work history/skills/education, as JSON for now), a resume PDF (by local file path — it gets copied into `data/resumes/`), and default answers for recurring screening questions (work authorization, sponsorship, GitHub/LinkedIn URLs, etc.).

## Chrome Extension setup

Required for any LinkedIn search or job-page scraping.

1. Open `chrome://extensions`, enable Developer mode, click "Load unpacked", select the `chrome-extension/` folder.
2. Make sure the local app (`npm run dev`) is running.
3. In Settings (`/settings.html`) → "Chrome Extension" panel, click "刷新 extension windows", then pick which of your open Chrome windows LinkedIn actions should use.
4. Make sure you're logged into LinkedIn in that window's browser profile (log in normally, the way you always do).

Every LinkedIn search/scrape opens a new tab in that window and closes it when done. If you ever see errors mentioning a login wall or timeouts waiting on the extension, reload the extension in `chrome://extensions` (it doesn't hot-reload on code changes) and confirm a window is selected.

For non-LinkedIn ATSs (Greenhouse/Lever/Ashby/Workday), run `npm run login` once to open a persistent Playwright-controlled Chrome window and log into anything that needs it — that session is reused automatically afterward.

## Using it

1. **Add jobs**: paste a job URL directly on the overview page, or run a LinkedIn keyword search (results land in "待批准" for you to approve one by one — nothing gets scraped or processed further until you do).
2. **Generate materials**: on a job's detail page, generate a tailored resume summary/bullets, cover letter, and draft screening answers — then edit and approve them.
3. **Run the agent**: click "启动 Agent 填表" (on the job page, or from a list view). A visible browser window opens and fills out the form field by field, using your profile/default answers and the approved materials, stopping automatically before anything that looks like a final submit.
4. **Review and submit yourself**: check the filled form in the real browser window, click submit yourself, then come back and click "我已在浏览器里手动提交" to record it.
5. **Batch processing**: on "持续自动处理", "一键连续处理全部" runs the agent on every eligible job in the list sequentially (never concurrently), stopping early if the daily cap is hit.

Any job can be skipped at any point in its lifecycle via the "跳过" button.

## Project structure

```
src/
  server.ts              # Fastify app entry
  db/                     # schema.sql, migration
  routes/                 # profile, jobs, search, materials, run, extension
  browser/                # Playwright context, DOM snapshotting, action executor,
                          # submit classifier, per-ATS scraping
  agent/                  # form-filling agent loop, tool schema, system prompt,
                          # material generator
  lib/                    # rate limiter, status machine, job dedup, job-match
                          # scoring, extension command bridge
chrome-extension/         # browser extension used for LinkedIn interactions
public/                   # vanilla HTML/JS/CSS frontend
scripts/login.ts          # one-time manual login bootstrap for non-LinkedIn ATSs
```

`data/` (SQLite DB, resume files, browser profile, screenshots) and `.env` are gitignored — nothing under them is meant to leave your machine.

## Testing

```bash
npm run typecheck
npm test
```
