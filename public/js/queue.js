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

async function loadRateLimits() {
  const res = await fetch("/api/rate-limits");
  const data = await res.json();
  const bar = document.getElementById("rate-bar");
  bar.textContent = `今日投递：${data.apply.usedToday}/${data.apply.cap} · 今日 LinkedIn 搜索运行：${data.linkedinSearch.usedToday}/${data.linkedinSearch.cap}`;
}

async function loadJobs() {
  const res = await fetch("/api/jobs");
  const jobs = await res.json();
  const list = document.getElementById("job-list");
  if (jobs.length === 0) {
    list.innerHTML = '<div class="empty-state">队列是空的。后续版本会支持在这里粘贴职位链接。</div>';
    return;
  }
  list.innerHTML = jobs
    .map((job) => {
      const titleHtml =
        job.status === "queued_for_approval"
          ? `<strong>${job.title ?? "(未知职位)"}</strong> @ ${job.company ?? "(未知公司)"}`
          : `<strong><a href="/job.html?id=${job.id}">${job.title ?? "(未知职位)"}</a></strong> @ ${job.company ?? "(未知公司)"}`;
      const approvalActions =
        job.status === "queued_for_approval"
          ? `<div style="margin-top:8px;">
              <button data-approve-id="${job.id}">批准（抓取详情并加入处理队列）</button>
              <button data-skip-id="${job.id}" style="background:#888;">跳过</button>
            </div>`
          : "";
      return `
      <div class="card">
        ${titleHtml}
        <div><span class="status-badge">${STATUS_LABELS[job.status] ?? job.status}</span></div>
        <div><a href="${job.url}" target="_blank" rel="noopener">${job.url}</a></div>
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
}

const addJobForm = document.getElementById("add-job-form");
const addStatus = document.getElementById("add-status");

addJobForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = document.getElementById("jobUrl").value.trim();
  if (!url) return;

  addStatus.style.color = "#555";
  addStatus.textContent = "正在打开并抓取职位描述…（浏览器窗口会短暂打开）";

  const res = await fetch("/api/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });

  if (res.ok) {
    addStatus.style.color = "#16a34a";
    addStatus.textContent = "已添加到队列";
    document.getElementById("jobUrl").value = "";
    loadJobs();
  } else {
    const err = await res.json().catch(() => ({ error: "未知错误" }));
    addStatus.style.color = "#dc2626";
    addStatus.textContent = "失败：" + err.error;
  }
});

const searchForm = document.getElementById("search-form");
const searchStatus = document.getElementById("search-status");

searchForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const keywords = document.getElementById("searchKeywords").value.trim();
  const location = document.getElementById("searchLocation").value.trim();
  if (!keywords) return;

  searchStatus.style.color = "#555";
  searchStatus.textContent = "正在搜索 LinkedIn（浏览器窗口会短暂打开）…";

  const res = await fetch("/api/search/linkedin", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ keywords, location: location || undefined }),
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

loadRateLimits();
loadJobs();
