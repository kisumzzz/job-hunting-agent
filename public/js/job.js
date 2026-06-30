const params = new URLSearchParams(location.search);
const jobId = params.get("id");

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

const headerEl = document.getElementById("job-header");
const generateBtn = document.getElementById("generate-btn");
const generateStatus = document.getElementById("generate-status");
const editor = document.getElementById("materials-editor");
const saveBtn = document.getElementById("save-btn");
const approveBtn = document.getElementById("approve-btn");
const saveStatus = document.getElementById("save-status");

let currentJob = null;

async function loadJob() {
  const res = await fetch(`/api/jobs/${jobId}`);
  if (!res.ok) {
    headerEl.textContent = "职位不存在";
    return;
  }
  currentJob = await res.json();
  headerEl.innerHTML = `
    <strong>${currentJob.title ?? "(未知职位)"}</strong> @ ${currentJob.company ?? "(未知公司)"}
    <div><span class="status-badge">${STATUS_LABELS[currentJob.status] ?? currentJob.status}</span></div>
    <div><a href="${currentJob.url}" target="_blank" rel="noopener">${currentJob.url}</a></div>
  `;
}

function fillEditor(materials) {
  document.getElementById("resumeSummary").value = materials.resumeSummary ?? "";
  document.getElementById("resumeBullets").value = (materials.resumeBullets ?? []).join("\n");
  document.getElementById("coverLetter").value = materials.coverLetter ?? "";
  document.getElementById("screeningAnswers").value = JSON.stringify(
    materials.screeningAnswers ?? [],
    null,
    2,
  );
  editor.style.display = "block";
}

async function loadMaterials() {
  const res = await fetch(`/api/jobs/${jobId}/materials`);
  if (res.ok) {
    fillEditor(await res.json());
  }
}

generateBtn.addEventListener("click", async () => {
  generateStatus.style.color = "#555";
  generateStatus.textContent = "正在生成材料（调用 Claude）…";
  const res = await fetch(`/api/jobs/${jobId}/materials/generate`, { method: "POST" });
  if (res.ok) {
    generateStatus.style.color = "#16a34a";
    generateStatus.textContent = "已生成，请检查并编辑";
    fillEditor(await res.json());
    loadJob();
  } else {
    const err = await res.json().catch(() => ({ error: "未知错误" }));
    generateStatus.style.color = "#dc2626";
    generateStatus.textContent = "失败：" + err.error;
  }
});

saveBtn.addEventListener("click", async () => {
  let screeningAnswers;
  try {
    screeningAnswers = JSON.parse(document.getElementById("screeningAnswers").value || "[]");
  } catch (err) {
    saveStatus.style.color = "#dc2626";
    saveStatus.textContent = "筛选问答 JSON 格式错误：" + err.message;
    return;
  }

  const res = await fetch(`/api/jobs/${jobId}/materials`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      resumeSummary: document.getElementById("resumeSummary").value,
      resumeBullets: document
        .getElementById("resumeBullets")
        .value.split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
      coverLetter: document.getElementById("coverLetter").value,
      screeningAnswers,
    }),
  });

  saveStatus.style.color = res.ok ? "#16a34a" : "#dc2626";
  saveStatus.textContent = res.ok ? "已保存" : "保存失败";
});

approveBtn.addEventListener("click", async () => {
  const res = await fetch(`/api/jobs/${jobId}/materials/approve`, { method: "POST" });
  if (res.ok) {
    saveStatus.style.color = "#16a34a";
    saveStatus.textContent = "材料已批准——可以进入填表步骤";
    loadJob();
  } else {
    const err = await res.json().catch(() => ({ error: "未知错误" }));
    saveStatus.style.color = "#dc2626";
    saveStatus.textContent = "批准失败：" + err.error;
  }
});

const runBtn = document.getElementById("run-btn");
const runStatus = document.getElementById("run-status");
const markSubmittedBtn = document.getElementById("mark-submitted-btn");
const submitStatus = document.getElementById("submit-status");
const auditLogEl = document.getElementById("audit-log");

const RESULT_COLORS = { ok: "#16a34a", error: "#dc2626", blocked: "#d97706" };
const ACTOR_LABELS = { agent: "🤖 agent", human: "🧑 human", system: "⚙️ system" };

function escapeHtml(s) {
  return String(s ?? "").replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]);
}

async function loadAuditLog() {
  const res = await fetch(`/api/jobs/${jobId}/audit-log`);
  if (!res.ok) return;
  const entries = await res.json();
  if (entries.length === 0) {
    auditLogEl.innerHTML = '<div style="color:#888;">还没有任何记录</div>';
    return;
  }
  auditLogEl.innerHTML = entries
    .map((e) => {
      const color = RESULT_COLORS[e.result] ?? "#333";
      const time = e.created_at?.split(" ")[1] ?? e.created_at;
      return `<div style="padding:3px 0;border-bottom:1px solid #eee;">
        <span style="color:#999;">${time}</span>
        <span style="margin-left:6px;">${ACTOR_LABELS[e.actor] ?? e.actor}</span>
        <strong style="margin-left:6px;">${escapeHtml(e.action_type)}</strong>
        ${e.target ? `<span style="color:#555;"> ${escapeHtml(e.target)}</span>` : ""}
        <span style="margin-left:6px;color:${color};font-weight:600;">${e.result}</span>
        ${e.value_summary ? `<div style="color:#666;margin-left:16px;">${escapeHtml(e.value_summary)}</div>` : ""}
      </div>`;
    })
    .join("");
  auditLogEl.scrollTop = auditLogEl.scrollHeight;
}

runBtn.addEventListener("click", async () => {
  runStatus.style.color = "#555";
  runStatus.textContent = "正在运行 agent（浏览器窗口会打开）…这可能需要一两分钟";
  const res = await fetch(`/api/jobs/${jobId}/run`, { method: "POST" });
  const data = await res.json();
  if (res.ok) {
    runStatus.style.color = data.finalStatus === "ready_for_review" ? "#16a34a" : "#dc2626";
    runStatus.textContent = `完成：${data.finalStatus} — ${data.reason}`;
  } else {
    runStatus.style.color = "#dc2626";
    runStatus.textContent = "失败：" + data.error;
  }
  loadJob();
  loadAuditLog();
});

markSubmittedBtn.addEventListener("click", async () => {
  const res = await fetch(`/api/jobs/${jobId}/mark-submitted`, { method: "POST" });
  const data = await res.json();
  submitStatus.style.color = res.ok ? "#16a34a" : "#dc2626";
  submitStatus.textContent = res.ok ? "已标记为提交" : "失败：" + data.error;
  loadJob();
});

loadJob();
loadMaterials();
loadAuditLog();
