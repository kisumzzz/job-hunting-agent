const form = document.getElementById("profile-form");
const saveStatus = document.getElementById("save-status");

async function loadProfile() {
  const res = await fetch("/api/profile");
  const profile = await res.json();
  form.fullName.value = profile.fullName;
  form.email.value = profile.email;
  form.phone.value = profile.phone;
  form.resumeData.value = JSON.stringify(profile.resumeData, null, 2);
  form.coverLetterTemplate.value = profile.coverLetterTemplate;
  form.defaultAnswers.value = JSON.stringify(profile.defaultAnswers, null, 2);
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

loadProfile();
