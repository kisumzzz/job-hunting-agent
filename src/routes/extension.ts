import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { logAuditEntry } from "../lib/auditLog.js";
import { getJob, getProfile } from "../lib/repo.js";
import {
  buildSelectedExtensionWindowContext,
  listExtensionWindows,
  resolveMatchedExternalApplyForJob,
} from "../lib/extensionMatcher.js";
import {
  completeExtensionCommand,
  getNextExtensionCommand,
} from "../lib/extensionCommands.js";
import { resolveVisionClickTarget } from "../llm/visionClick.js";

interface IncomingExtensionTab {
  tabId: number;
  url?: string | null;
  title?: string | null;
  active?: boolean;
}

interface IncomingExtensionWindow {
  windowId: number;
  focused?: boolean;
  windowType?: string | null;
  tabs?: IncomingExtensionTab[];
}

function applyExtensionCors(reply: { header: (name: string, value: string) => unknown }): void {
  reply.header("Access-Control-Allow-Origin", "*");
  reply.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  reply.header("Access-Control-Allow-Headers", "Content-Type");
}

export async function extensionRoutes(app: FastifyInstance): Promise<void> {
  app.options("/api/extension/vision-click", async (_request, reply) => {
    applyExtensionCors(reply);
    return reply.code(204).send();
  });

  app.options("/api/extension/commands/next", async (_request, reply) => {
    applyExtensionCors(reply);
    return reply.code(204).send();
  });

  app.options("/api/extension/commands/:id/result", async (_request, reply) => {
    applyExtensionCors(reply);
    return reply.code(204).send();
  });

  app.options("/api/extension/windows", async (_request, reply) => {
    applyExtensionCors(reply);
    return reply.code(204).send();
  });

  app.options("/api/extension/windows/sync", async (_request, reply) => {
    applyExtensionCors(reply);
    return reply.code(204).send();
  });

  app.get("/api/extension/windows", async (_request, reply) => {
    applyExtensionCors(reply);
    return {
      preferredExtensionWindowId: getProfile()?.preferredExtensionWindowId ?? null,
      windows: listExtensionWindows(),
    };
  });

  app.get("/api/extension/selected-window-context", async (_request, reply) => {
    applyExtensionCors(reply);
    return buildSelectedExtensionWindowContext();
  });

  app.post<{ Body: { screenshotDataUrl?: string; companyHint?: string | null; linkedinTitle?: string | null } }>(
    "/api/extension/vision-click",
    async (request, reply) => {
      applyExtensionCors(reply);
      const screenshotDataUrl = request.body?.screenshotDataUrl;
      if (!screenshotDataUrl || !/^data:image\//.test(screenshotDataUrl)) {
        return reply.code(400).send({ error: "screenshotDataUrl is required" });
      }

      try {
        const result = await resolveVisionClickTarget({
          screenshotDataUrl,
          companyHint: request.body?.companyHint ?? null,
          linkedinTitle: request.body?.linkedinTitle ?? null,
        });
        return { ok: true, result };
      } catch (error) {
        return reply.code(502).send({ error: `Vision click failed: ${(error as Error).message}` });
      }
    },
  );

  app.get("/api/extension/commands/next", async (_request, reply) => {
    applyExtensionCors(reply);
    return {
      command: getNextExtensionCommand(),
    };
  });

  app.post<{
    Body: {
      ok?: boolean;
      externalUrl?: string | null;
      title?: string | null;
      company?: string | null;
      description?: string | null;
      results?: Array<{
        href: string;
        text: string;
        company: string | null;
        location: string | null;
        previewText: string | null;
        postedLabel: string | null;
        reposted: boolean;
      }>;
      message?: string | null;
      diagnostic?: string | null;
    };
  }>("/api/extension/commands/:id/result", async (request, reply) => {
    applyExtensionCors(reply);
    const commandId = (request.params as { id: string }).id;
    const completed = completeExtensionCommand(commandId, {
      ok: Boolean(request.body?.ok),
      externalUrl: request.body?.externalUrl ?? null,
      title: request.body?.title ?? null,
      company: request.body?.company ?? null,
      description: request.body?.description ?? null,
      results: request.body?.results,
      message: request.body?.message ?? null,
      diagnostic: request.body?.diagnostic ?? null,
    });
    if (!completed) {
      return reply.code(404).send({ error: "Command not found" });
    }
    return { ok: true };
  });

  app.post("/api/jobs/:id/use-matched-external-apply", async (request, reply) => {
    const jobId = Number((request.params as { id: string }).id);
    const job = getJob(jobId);
    if (!job) return reply.code(404).send({ error: "Job not found" });

    const matched = resolveMatchedExternalApplyForJob(job);
    if (!matched?.url || !matched.atsType) {
      return reply.code(422).send({ error: "No matched external apply link was found for this job in the selected extension window" });
    }

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE jobs
            SET url = ?,
                ats_type = ?,
                title = COALESCE(NULLIF(title, 'Sign Up | LinkedIn'), ?),
                updated_at = datetime('now')
          WHERE id = ?`,
      ).run(matched.url, matched.atsType, matched.title ?? job.title, jobId);
    });
    tx();

    logAuditEntry(
      jobId,
      "human",
      "use_matched_external_apply",
      matched.url,
      `Matched ${matched.atsType} external apply from extension window ${getProfile()?.preferredExtensionWindowId ?? "unknown"}`,
      "ok",
    );

    return {
      ok: true,
      matchedExternalApplyTab: matched,
      job: getJob(jobId),
    };
  });

  app.post<{ Body: { windows?: IncomingExtensionWindow[] } }>("/api/extension/windows/sync", async (request, reply) => {
    applyExtensionCors(reply);
    const windows = request.body?.windows;
    if (!Array.isArray(windows)) {
      return reply.code(400).send({ error: "windows array is required" });
    }

    const insertWindow = db.prepare(`
      INSERT INTO extension_windows (window_id, focused, window_type, raw_json, last_seen_at)
      VALUES (?, ?, ?, ?, datetime('now'))
    `);
    const clearTabs = db.prepare("DELETE FROM extension_tabs");
    const clearWindows = db.prepare("DELETE FROM extension_windows");
    const insertTab = db.prepare(`
      INSERT INTO extension_tabs (tab_id, window_id, url, title, active, raw_json, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
    `);

    const syncTransaction = db.transaction((items: IncomingExtensionWindow[]) => {
      clearTabs.run();
      clearWindows.run();
      for (const windowInfo of items) {
        if (!Number.isInteger(windowInfo.windowId)) continue;
        insertWindow.run(
          windowInfo.windowId,
          windowInfo.focused ? 1 : 0,
          windowInfo.windowType ?? null,
          JSON.stringify(windowInfo),
        );
        for (const tab of windowInfo.tabs ?? []) {
          if (!Number.isInteger(tab.tabId)) continue;
          insertTab.run(
            tab.tabId,
            windowInfo.windowId,
            tab.url ?? null,
            tab.title ?? null,
            tab.active ? 1 : 0,
            JSON.stringify(tab),
          );
        }
      }
    });

    syncTransaction(windows);

    return {
      ok: true,
      preferredExtensionWindowId: getProfile()?.preferredExtensionWindowId ?? null,
      windows: listExtensionWindows(),
    };
  });
}
