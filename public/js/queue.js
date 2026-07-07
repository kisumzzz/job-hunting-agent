const STATUS_LABELS = {
  queued_for_approval: "待批准（搜索结果）",
  queued: "已排队",
  materials_drafted: "材料已生成",
  materials_approved: "材料已批准",
  form_filling: "正在填表",
  ready_for_review: "待人工审核提交",
  submitted: "已提交",
  skipped: "已跳过",
  error: "出错",
};

const MATCH_BUCKET_LABELS = {
  strong_match: "强匹配",
  consider: "可以考虑",
  unlikely: "不太匹配",
};

const MATCH_BUCKET_COLORS = {
  strong_match: "#16a34a",
  consider: "#d97706",
  unlikely: "#888",
};

function renderMatchBadge(job) {
  if (job.matchBucket == null) return "";
  const color = MATCH_BUCKET_COLORS[job.matchBucket] ?? "#888";
  const label = MATCH_BUCKET_LABELS[job.matchBucket] ?? job.matchBucket;
  const reasons = (job.matchReasons ?? []).join("；");
  return `<div style="margin-top:4px;">
    <span style="color:${color};font-weight:bold;">匹配度：${label}${job.matchScore != null ? ` (${job.matchScore})` : ""}</span>
    ${reasons ? `<div style="font-size:12px;color:#666;">${reasons}</div>` : ""}
  </div>`;
}

function renderPostedBadge(job) {
  if (!job.postedLabel && !job.postedDate && !job.reposted) return "";
  const parts = [];
  const dateText = job.postedDate ? `${job.postedDate}${job.postedLabel ? `（${job.postedLabel}）` : ""}` : job.postedLabel;
  if (dateText) parts.push(`发布时间：${dateText}`);
  // Always shown as its own tag when reposted, regardless of whether a date
  // was resolved — this is the signal itself, not just extra context on it.
  if (job.reposted) {
    parts.push(
      '<span style="color:#fff;background:#dc2626;padding:1px 6px;border-radius:3px;font-weight:bold;">Reposted</span>',
    );
  }
  return `<div style="font-size:12px;color:#666;margin-top:2px;">${parts.join(" · ")}</div>`;
}

const LIST_VIEWS = {
  pending: {
    title: "职位队列",
    empty: "当前没有待处理职位。",
    filter: (job) => job.status !== "submitted" && job.status !== "skipped",
  },
  queue: {
    title: "待处理 Queue",
    empty: "当前没有待处理的 queue 职位。",
    filter: (job) => job.status === "queued",
  },
  approvals: {
    title: "待批准",
    empty: "当前没有待批准职位。",
    filter: (job) => job.status === "queued_for_approval",
  },
  active: {
    title: "处理中",
    empty: "当前没有处理中职位。",
    filter: (job) =>
      ["materials_drafted", "materials_approved", "form_filling", "ready_for_review", "error"].includes(job.status),
  },
  submitted: {
    title: "已提交",
    empty: "当前还没有已提交职位。",
    filter: (job) => job.status === "submitted",
  },
  skipped: {
    title: "已跳过",
    empty: "当前还没有已跳过职位。",
    filter: (job) => job.status === "skipped",
  },
  "auto-process-queue": {
    title: "持续自动处理",
    empty: "当前没有可自动处理的 queue 职位。",
    // Stays visible through whatever status running the agent leaves it in
    // (form_filling/ready_for_review/error included) — a job shouldn't
    // vanish from this list the moment it's been executed, only once it's
    // actually resolved (submitted/skipped, which have their own pages) or
    // still needs a separate human approval (queued_for_approval).
    filter: (job) =>
      job.status !== "submitted" && job.status !== "skipped" && job.status !== "queued_for_approval",
  },
};

function currentViewConfig() {
  const view = document.body.dataset.listView ?? "pending";
  return LIST_VIEWS[view] ?? LIST_VIEWS.pending;
}

async function loadRateLimits() {
  const res = await fetch("/api/rate-limits");
  const data = await res.json();
  const bar = document.getElementById("rate-bar");
  const applyCap = Number(data.apply.cap) <= 0 ? "∞" : data.apply.cap;
  const searchCap = Number(data.linkedinSearch.cap) <= 0 ? "∞" : data.linkedinSearch.cap;
  bar.textContent = `今日投递：${data.apply.usedToday}/${applyCap} · 今日 LinkedIn 搜索运行：${data.linkedinSearch.usedToday}/${searchCap}`;
}

async function loadJobs() {
  const res = await fetch("/api/jobs");
  const allJobs = await res.json();
  const viewConfig = currentViewConfig();
  const jobs = allJobs.filter(viewConfig.filter);
  const list = document.getElementById("job-list");
  const heading = document.getElementById("page-title");
  if (heading) heading.textContent = viewConfig.title;
  if (jobs.length === 0) {
    list.innerHTML = `<div class="empty-state">${viewConfig.empty}</div>`;
    return;
  }
  list.innerHTML = jobs
    .map((job) => {
      const titleHtml = `<strong><a href="/job.html?id=${job.id}">${job.title ?? "(未知职位)"}</a></strong> @ ${job.company ?? "(未知公司)"}`;
      const approveButton =
        job.status === "queued_for_approval"
          ? `<button data-approve-id="${job.id}">批准（抓取详情并加入处理队列）</button>`
          : "";
      // Skipping is allowed from any status — a human deciding not to
      // pursue a job is valid at any point in the pipeline, not just before
      // it's been touched. Already-skipped jobs don't need their own
      // no-op skip button.
      const skipButton =
        job.status === "skipped" ? "" : `<button data-skip-id="${job.id}" style="background:#888;">跳过</button>`;
      // Only offer to launch the form-filling agent from statuses that can
      // legally transition to form_filling (see statusMachine.ts) — this is
      // what the auto-process-queue view's filter shows, but shows up
      // wherever those statuses appear.
      const runButton = ["queued", "materials_drafted", "materials_approved"].includes(job.status)
        ? `<button data-run-id="${job.id}" style="background:#7c3aed;">启动 Agent 填表</button><span data-run-status-id="${job.id}" style="font-size:12px;margin-left:8px;"></span>`
        : "";
      const approvalActions =
        approveButton || skipButton || runButton
          ? `<div style="margin-top:8px;">${approveButton}${skipButton}${runButton}</div>`
          : "";
      return `
      <div class="card">
        ${titleHtml}
        <div><span class="status-badge">${STATUS_LABELS[job.status] ?? job.status}</span></div>
        <div><a href="${job.url}" target="_blank" rel="noopener">${job.url}</a></div>
        ${renderPostedBadge(job)}
        ${renderMatchBadge(job)}
        ${approvalActions}
        ${
          job.description
            ? `<details style="margin-top:8px;"><summary>职位描述预览</summary><pre style="white-space:pre-wrap;font-size:12px;max-height:200px;overflow:auto;">${job.description.slice(0, 1500).replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c])}</pre></details>`
            : ""
        }
      </div>`;
    })
    .join("");

  list.querySelectorAll("[data-approve-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-approve-id");
      const res = await fetch(`/api/jobs/${id}/approve-search-result`, { method: "POST" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "未知错误" }));
        alert("批准失败：" + err.error);
      }
      loadJobs();
    });
  });

  list.querySelectorAll("[data-skip-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-skip-id");
      await fetch(`/api/jobs/${id}/skip`, { method: "POST" });
      loadJobs();
    });
  });

  list.querySelectorAll("[data-run-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-run-id");
      const statusEl = list.querySelector(`[data-run-status-id="${id}"]`);
      btn.disabled = true;
      if (statusEl) {
        statusEl.style.color = "#555";
        statusEl.textContent = "正在运行 Agent 填表（浏览器窗口会打开）…这可能需要一两分钟";
      }
      const { ok, data } = await runJobAgent(id);
      if (!ok) {
        alert("运行失败：" + (data.error ?? "未知错误"));
      }
      // On success the reloaded list's status badge already reflects the
      // outcome (ready_for_review/error/etc) — no need for a status
      // message here that would just get wiped out by loadJobs() re-render.
      loadJobs();
    });
  });
}

async function runJobAgent(id) {
  const res = await fetch(`/api/jobs/${id}/run`, { method: "POST" });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

const RUNNABLE_STATUSES = ["queued", "materials_drafted", "materials_approved"];
const batchRunBtn = document.getElementById("batch-run-btn");
const batchStopBtn = document.getElementById("batch-stop-btn");
const batchStatus = document.getElementById("batch-status");
let batchStopRequested = false;

if (batchRunBtn && batchStopBtn && batchStatus) {
  batchRunBtn.addEventListener("click", async () => {
    const res = await fetch("/api/jobs");
    const allJobs = await res.json();
    const jobs = allJobs.filter((job) => RUNNABLE_STATUSES.includes(job.status));
    if (jobs.length === 0) {
      batchStatus.style.color = "#888";
      batchStatus.textContent = "当前没有可处理的职位。";
      return;
    }

    batchStopRequested = false;
    batchRunBtn.style.display = "none";
    batchStopBtn.style.display = "inline-block";

    for (let i = 0; i < jobs.length; i++) {
      if (batchStopRequested) {
        batchStatus.style.color = "#888";
        batchStatus.textContent = `已停止（处理了 ${i}/${jobs.length} 个）。`;
        break;
      }

      const job = jobs[i];
      batchStatus.style.color = "#555";
      batchStatus.textContent = `正在处理 ${i + 1}/${jobs.length}：${job.title ?? "(未知职位)"} @ ${job.company ?? "(未知公司)"}…这可能需要一两分钟`;

      const { ok, data } = await runJobAgent(job.id);

      if (!ok && data.error && /Daily .* cap reached/i.test(data.error)) {
        // Rate limit hit — every subsequent call would fail the same way,
        // so stop the batch here instead of burning through the rest of
        // the list against a wall that isn't going to move.
        batchStatus.style.color = "#dc2626";
        batchStatus.textContent = `已达到每日限流上限，停止批处理（处理了 ${i}/${jobs.length} 个）：${data.error}`;
        loadJobs();
        batchRunBtn.style.display = "inline-block";
        batchStopBtn.style.display = "none";
        return;
      }

      loadJobs();
    }

    if (!batchStopRequested) {
      batchStatus.style.color = "#16a34a";
      batchStatus.textContent = `全部处理完成（${jobs.length} 个）。`;
    }
    batchRunBtn.style.display = "inline-block";
    batchStopBtn.style.display = "none";
  });

  batchStopBtn.addEventListener("click", () => {
    batchStopRequested = true;
    batchStatus.style.color = "#888";
    batchStatus.textContent = "正在停止……（当前这个会跑完）";
  });
}

const addJobForm = document.getElementById("add-job-form");
const addStatus = document.getElementById("add-status");

if (addJobForm && addStatus) {
  addJobForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const urlInput = document.getElementById("jobUrl");
    const url = urlInput?.value.trim();
    if (!url) return;

    addStatus.style.color = "#555";
    addStatus.textContent = "正在创建 queue item…";

    const res = await fetch("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });

    if (res.ok) {
      addStatus.style.color = "#16a34a";
      addStatus.textContent = "已加入待处理 Queue";
      urlInput.value = "";
      loadJobs();
    } else {
      const err = await res.json().catch(() => ({ error: "未知错误" }));
      addStatus.style.color = "#dc2626";
      addStatus.textContent = "失败：" + err.error;
    }
  });
}

const searchForm = document.getElementById("search-form");
const searchStatus = document.getElementById("search-status");

if (searchForm && searchStatus) {
  searchForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const jobName = document.getElementById("searchJobName").value.trim();
    const area = document.getElementById("searchArea").value.trim();
    const level = Array.from(document.querySelectorAll("#search-levels input:checked")).map((el) => el.value);
    const period = document.getElementById("searchPeriod").value;
    if (!jobName) return;

    searchStatus.style.color = "#555";
    searchStatus.textContent = "正在搜索 LinkedIn（浏览器窗口会短暂打开）…";

    const res = await fetch("/api/search/linkedin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jobName,
        location: area || undefined,
        level,
        period,
      }),
    });
    const data = await res.json();

    if (res.ok) {
      searchStatus.style.color = "#16a34a";
      searchStatus.textContent = `找到 ${data.totalFound} 条，新加入待批准队列 ${data.queuedCount} 条`;
      loadJobs();
      loadRateLimits();
    } else {
      searchStatus.style.color = "#dc2626";
      searchStatus.textContent = "失败：" + data.error;
    }
  });
}

loadRateLimits();
loadJobs();
