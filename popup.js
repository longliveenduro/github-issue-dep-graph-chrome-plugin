const tokenInput = document.getElementById("token");
const status = document.getElementById("status");

chrome.storage.local.get("githubToken", ({ githubToken }) => {
  if (typeof githubToken === "string") tokenInput.value = githubToken;
});

document.getElementById("save").addEventListener("click", async () => {
  const token = tokenInput.value.trim();
  if (!token) {
    status.textContent = "Bitte einen Token eintragen oder auf Entfernen klicken.";
    return;
  }
  await chrome.storage.local.set({ githubToken: token });
  status.textContent = "Token lokal gespeichert.";
});

document.getElementById("remove").addEventListener("click", async () => {
  await chrome.storage.local.remove("githubToken");
  tokenInput.value = "";
  status.textContent = "Token entfernt.";
});
