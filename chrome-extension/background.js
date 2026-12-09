chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") {
    chrome.storage.sync.set({ appUrl: "https://workspace-nick1426.replit.app" });
  }
});

chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: "https://workspace-nick1426.replit.app" });
});
