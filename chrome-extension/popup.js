const APP_URL = "https://workspace-nick1426.replit.app";

function getAppUrl() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(["appUrl"], (result) => {
      resolve(result.appUrl || APP_URL);
    });
  });
}

document.getElementById("btn-start-trial").addEventListener("click", async () => {
  const url = await getAppUrl();
  chrome.tabs.create({ url: url + "/?trial=3day" });
});

document.getElementById("btn-record").addEventListener("click", async () => {
  const url = await getAppUrl();
  chrome.tabs.create({ url: url + "/record" });
});

document.getElementById("btn-timeline").addEventListener("click", async () => {
  const url = await getAppUrl();
  chrome.tabs.create({ url: url + "/timeline" });
});

document.getElementById("btn-cases").addEventListener("click", async () => {
  const url = await getAppUrl();
  chrome.tabs.create({ url: url + "/cases" });
});

document.getElementById("btn-open-app").addEventListener("click", async () => {
  const url = await getAppUrl();
  chrome.tabs.create({ url });
});
