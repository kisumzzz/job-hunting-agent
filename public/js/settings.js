const form = document.getElementById("profile-form");
const saveStatus = document.getElementById("save-status");
const browserStatus = document.getElementById("browser-status");
const browserSessionOutput = document.getElementById("browser-session-output");
const preferredWindowControls = document.getElementById("preferred-window-controls");
const extensionStatus = document.getElementById("extension-status");
const extensionSessionOutput = document.getElementById("extension-session-output");
const preferredExtensionWindowControls = document.getElementById("preferred-extension-window-controls");
const extensionContextStatus = document.getElementById("extension-context-status");
const extensionContextOutput = document.getElementById("extension-context-output");

let currentPreferredWindowId = null;
let currentPreferredExtensionWindowId = null;

async function loadProfile() {
  const res = await fetch("/api/profile");
  const profile = await res.json();
  form.fullName.value = profile.fullName;
  form.email.value = profile.email;
  form.phone.value = profile.phone;
  form.location.value = profile.location ?? "";
  form.resumeData.value = JSON.stringify(profile.resumeData, null, 2);
  form.coverLetterTemplate.value = profile.coverLetterTemplate;
  form.defaultAnswers.value = JSON.stringify(profile.defaultAnswers, null, 2);
  currentPreferredWindowId = profile.preferredWindowId ?? null;
  currentPreferredExtensionWindowId = profile.preferredExtensionWindowId ?? null;
  document.getElementById("current-resume").textContent = profile.resumePdfPath
    ? "当前简历文件：" + profile.resumePdfPath
    : "还没有设置简历文件";
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  saveStatus.textContent = "";
  let resumeData, defaultAnswers;
  try {
    resumeData = JSON.parse(form.resumeData.value || "{}");
    defaultAnswers = JSON.parse(form.defaultAnswers.value || "{}");
  } catch (err) {
    saveStatus.style.color = "#dc2626";
    saveStatus.textContent = "JSON 格式错误：" + err.message;
    return;
  }

  const res = await fetch("/api/profile", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fullName: form.fullName.value,
      email: form.email.value,
      phone: form.phone.value,
      location: form.location.value,
      resumeData,
      coverLetterTemplate: form.coverLetterTemplate.value,
      defaultAnswers,
    }),
  });

  if (res.ok) {
    saveStatus.style.color = "#16a34a";
    saveStatus.textContent = "已保存";
  } else {
    saveStatus.style.color = "#dc2626";
    saveStatus.textContent = "保存失败";
  }
});

const resumeStatus = document.getElementById("resume-status");
document.getElementById("save-resume-btn").addEventListener("click", async () => {
  const path = document.getElementById("resumePath").value.trim();
  if (!path) return;

  const res = await fetch("/api/profile/resume-path", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  const data = await res.json();

  if (res.ok) {
    resumeStatus.style.color = "#16a34a";
    resumeStatus.textContent = "已设置";
    document.getElementById("current-resume").textContent = "当前简历文件：" + data.resumePdfPath;
  } else {
    resumeStatus.style.color = "#dc2626";
    resumeStatus.textContent = "失败：" + data.error;
  }
});

function renderBrowserSessions(data) {
  currentPreferredWindowId = data.preferredWindowId ?? currentPreferredWindowId ?? null;
  const browserLine = data.browser?.connected
    ? `connected via ${data.browser.mode ?? "unknown"} · port ${data.browser.remoteDebuggingPort}`
    : `not connected · expected port ${data.browser?.remoteDebuggingPort ?? 9222}`;

  const windowLines =
    data.windows?.length
      ? data.windows
          .map((windowInfo) => {
            const tabs = windowInfo.tabs
              .map((tab, index) => {
                const jobIds = tab.jobIds?.length ? ` · jobs: ${tab.jobIds.join(", ")}` : "";
                return `  [tab ${index + 1}] ${tab.title ?? "(untitled)"}\n    ${tab.url}${jobIds}`;
              })
              .join("\n");
            return `windowId ${windowInfo.windowId ?? "unknown"}\n${tabs}`;
          })
          .join("\n\n")
      : "没有可复用的 window。";

  browserSessionOutput.textContent = `${browserLine}\n\n${windowLines}`;

  if (data.windows?.length) {
    preferredWindowControls.innerHTML = `
      <div style="font-size:13px;color:#333;margin-bottom:8px;">选择后，后续填表会固定往这个 window 开新 tab：</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${data.windows
          .map((windowInfo) => {
            const selected = windowInfo.windowId === currentPreferredWindowId;
            return `
              <button
                type="button"
                data-window-id="${windowInfo.windowId ?? ""}"
                style="background:${selected ? "#166534" : "#1d4ed8"};"
              >
                ${selected ? "已选" : "使用"} window ${windowInfo.windowId ?? "unknown"}
              </button>
            `;
          })
          .join("")}
        <button type="button" id="clear-preferred-window-btn" style="background:#666;">清除选择</button>
      </div>
    `;
  } else {
    preferredWindowControls.innerHTML = "";
  }

  preferredWindowControls.querySelectorAll("[data-window-id]").forEach((button) => {
    button.addEventListener("click", async () => {
      const raw = button.getAttribute("data-window-id");
      const windowId = raw ? Number(raw) : null;
      await savePreferredWindow(windowId);
    });
  });

  document.getElementById("clear-preferred-window-btn")?.addEventListener("click", async () => {
    await savePreferredWindow(null);
  });
}

async function refreshBrowserSessions() {
  const res = await fetch("/api/debug/browser-sessions");
  const data = await res.json();
  renderBrowserSessions(data);
}

async function savePreferredWindow(preferredWindowId) {
  browserStatus.style.color = "#555";
  browserStatus.textContent = "正在保存 window 选择…";
  const res = await fetch("/api/profile/preferred-window", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ preferredWindowId }),
  });
  const data = await res.json();
  if (!res.ok) {
    browserStatus.style.color = "#dc2626";
    browserStatus.textContent = "保存失败：" + (data.error ?? "未知错误");
    return;
  }

  currentPreferredWindowId = data.preferredWindowId ?? null;
  browserStatus.style.color = "#16a34a";
  browserStatus.textContent =
    currentPreferredWindowId === null
      ? "已清除 window 选择"
      : `已选择 window ${currentPreferredWindowId}`;
  await refreshBrowserSessions();
}

function renderExtensionWindows(data) {
  currentPreferredExtensionWindowId =
    data.preferredExtensionWindowId ?? currentPreferredExtensionWindowId ?? null;

  const windowLines =
    data.windows?.length
      ? data.windows
          .map((windowInfo) => {
            const tabs = windowInfo.tabs
              .map((tab, index) => {
                const active = tab.active ? " [active]" : "";
                return `  [tab ${index + 1}] ${tab.title ?? "(untitled)"}${active}\n    ${tab.url ?? "(no url)"}`;
              })
              .join("\n");
            return `windowId ${windowInfo.windowId} · ${windowInfo.focused ? "focused" : "background"} · last seen ${windowInfo.lastSeenAt}\n${tabs}`;
          })
          .join("\n\n")
      : "还没有任何 extension window 被同步。";

  extensionSessionOutput.textContent = windowLines;

  if (data.windows?.length) {
    preferredExtensionWindowControls.innerHTML = `
      <div style="font-size:13px;color:#333;margin-bottom:8px;">选择后，这个值会保存到 profile，供后续 LinkedIn/浏览器入口逻辑复用：</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${data.windows
          .map((windowInfo) => {
            const selected = windowInfo.windowId === currentPreferredExtensionWindowId;
            return `
              <button
                type="button"
                data-extension-window-id="${windowInfo.windowId}"
                style="background:${selected ? "#166534" : "#1d4ed8"};"
              >
                ${selected ? "已选" : "使用"} extension window ${windowInfo.windowId}
              </button>
            `;
          })
          .join("")}
        <button type="button" id="clear-preferred-extension-window-btn" style="background:#666;">清除选择</button>
      </div>
    `;
  } else {
    preferredExtensionWindowControls.innerHTML = "";
  }

  preferredExtensionWindowControls.querySelectorAll("[data-extension-window-id]").forEach((button) => {
    button.addEventListener("click", async () => {
      const raw = button.getAttribute("data-extension-window-id");
      const preferredExtensionWindowId = raw ? Number(raw) : null;
      await savePreferredExtensionWindow(preferredExtensionWindowId);
    });
  });

  document.getElementById("clear-preferred-extension-window-btn")?.addEventListener("click", async () => {
    await savePreferredExtensionWindow(null);
  });
}

async function refreshExtensionWindows() {
  const res = await fetch("/api/extension/windows");
  const data = await res.json();
  renderExtensionWindows(data);
}

function renderExtensionContext(data) {
  const activeTabLine = data.activeTab
    ? `Active tab\n  ${data.activeTab.title ?? "(untitled)"}\n  ${data.activeTab.url ?? "(no url)"}`
    : "Active tab\n  none";

  const linkedinLines = data.linkedinJobTabs?.length
    ? data.linkedinJobTabs
        .map((tab, index) => `[linkedin ${index + 1}] ${tab.title ?? "(untitled)"}\n  ${tab.url ?? "(no url)"}`)
        .join("\n\n")
    : "No LinkedIn job tabs detected.";

  const matchedLine = data.matchedExternalApplyTab
    ? `Matched ATS tab\n  ${data.matchedExternalApplyTab.title ?? "(untitled)"}\n  ${data.matchedExternalApplyTab.url ?? "(no url)"}\n  ats=${data.matchedExternalApplyTab.atsType ?? "unknown"} score=${Number(data.matchedExternalApplyTab.titleScore ?? 0).toFixed(2)}`
    : "Matched ATS tab\n  none";

  extensionContextOutput.textContent = `${activeTabLine}\n\nLinkedIn job tabs\n${linkedinLines}\n\n${matchedLine}`;
}

async function refreshExtensionContext() {
  const res = await fetch("/api/extension/selected-window-context");
  const data = await res.json();
  renderExtensionContext(data);
}

async function savePreferredExtensionWindow(preferredExtensionWindowId) {
  extensionStatus.style.color = "#555";
  extensionStatus.textContent = "正在保存 extension window 选择…";
  const res = await fetch("/api/profile/preferred-extension-window", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ preferredExtensionWindowId }),
  });
  const data = await res.json();
  if (!res.ok) {
    extensionStatus.style.color = "#dc2626";
    extensionStatus.textContent = "保存失败：" + (data.error ?? "未知错误");
    return;
  }

  currentPreferredExtensionWindowId = data.preferredExtensionWindowId ?? null;
  extensionStatus.style.color = "#16a34a";
  extensionStatus.textContent =
    currentPreferredExtensionWindowId === null
      ? "已清除 extension window 选择"
      : `已选择 extension window ${currentPreferredExtensionWindowId}`;
  await refreshExtensionWindows();
}

document.getElementById("refresh-browser-btn").addEventListener("click", async () => {
  browserStatus.style.color = "#555";
  browserStatus.textContent = "正在刷新…";
  try {
    await refreshBrowserSessions();
    browserStatus.style.color = "#16a34a";
    browserStatus.textContent = "已刷新";
  } catch (err) {
    browserStatus.style.color = "#dc2626";
    browserStatus.textContent = "刷新失败：" + err.message;
  }
});

document.getElementById("ensure-browser-btn").addEventListener("click", async () => {
  browserStatus.style.color = "#555";
  browserStatus.textContent = "正在启动 / 连接浏览器会话…";
  try {
    const res = await fetch("/api/debug/browser-session/ensure", { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error ?? "未知错误");
    }
    renderBrowserSessions(data);
    browserStatus.style.color = "#16a34a";
    browserStatus.textContent = "受控 Chrome 已就绪";
  } catch (err) {
    browserStatus.style.color = "#dc2626";
    browserStatus.textContent = "启动失败：" + err.message;
  }
});

document.getElementById("refresh-extension-btn").addEventListener("click", async () => {
  extensionStatus.style.color = "#555";
  extensionStatus.textContent = "正在刷新…";
  try {
    await refreshExtensionWindows();
    extensionStatus.style.color = "#16a34a";
    extensionStatus.textContent = "已刷新";
  } catch (err) {
    extensionStatus.style.color = "#dc2626";
    extensionStatus.textContent = "刷新失败：" + err.message;
  }
});

document.getElementById("refresh-extension-context-btn").addEventListener("click", async () => {
  extensionContextStatus.style.color = "#555";
  extensionContextStatus.textContent = "正在刷新…";
  try {
    await refreshExtensionContext();
    extensionContextStatus.style.color = "#16a34a";
    extensionContextStatus.textContent = "已刷新";
  } catch (err) {
    extensionContextStatus.style.color = "#dc2626";
    extensionContextStatus.textContent = "刷新失败：" + err.message;
  }
});

loadProfile();
refreshBrowserSessions();
refreshExtensionWindows();
refreshExtensionContext();
