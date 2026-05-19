'use strict';

browser.tabs.onCreated.addListener(() => updateBadge());
browser.tabs.onRemoved.addListener(() => updateBadge());

browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url !== undefined || changeInfo.status === 'complete') {
    updateBadge();
  }
});

browser.tabs.onActivated.addListener((info) => {
  updateBadge(info.windowId);
});

browser.windows.onFocusChanged.addListener((windowId) => {
  if (windowId !== browser.windows.WINDOW_ID_NONE) {
    updateBadge(windowId);
  }
});

function updateBadge(windowId) {
  const queryInfo = windowId ? { windowId } : { currentWindow: true };
  browser.tabs.query(queryInfo).then(tabs => {
    const seen = new Set();
    let dupCount = 0;
    for (const tab of tabs) {
      const url = normalizeUrl(tab.url);
      if (!url) continue;
      if (seen.has(url)) dupCount++;
      else seen.add(url);
    }
    if (dupCount > 0) {
      browser.browserAction.setBadgeText({ text: String(dupCount) });
      browser.browserAction.setBadgeBackgroundColor({ color: '#ff3b30' });
    } else {
      browser.browserAction.setBadgeText({ text: '' });
    }
  });
}

function normalizeUrl(url = '') {
  try {
    const u = new URL(url);
    return (u.origin + u.pathname).replace(/\/$/, '') + (u.search || '');
  } catch {
    return url;
  }
}
