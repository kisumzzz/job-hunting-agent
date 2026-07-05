const statusEl = document.getElementById("status");
const syncBtn = document.getElementById("sync-btn");

syncBtn.addEventListener("click", async () => {
  syncBtn.disabled = true;
  statusEl.textContent = "Syncing windows to the local Job Apply app...";

  try {
    const response = await chrome.runtime.sendMessage({ type: "SYNC_WINDOWS" });
    if (!response?.ok) {
      throw new Error(response?.error ?? "Unknown sync failure");
    }

    const windowCount = response.data?.windows?.length ?? 0;
    statusEl.textContent = `Synced ${windowCount} window(s).\nOpen settings.html in the local app to pick one.`;
  } catch (error) {
    statusEl.textContent = `Sync failed: ${error.message ?? String(error)}`;
  } finally {
    syncBtn.disabled = false;
  }
});
