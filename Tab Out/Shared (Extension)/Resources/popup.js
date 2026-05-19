'use strict';

let allTabs = [];
let selectedIds = new Set();
let collapsedGroups = new Set();
let expandedGroups = new Set();
let expandedDuplicates = new Set();
let defaultCollapsed = false;
let closeHistory = [];
let undoToastTimer = null;
let customNames = new Map(); // domain → user-defined name

document.addEventListener('DOMContentLoaded', async () => {
  loadPersistedState();
  await loadTabs();
  bindEvents();
});

function loadPersistedState() {
  try {
    const saved = localStorage.getItem('tabout-state');
    if (saved) {
      const { collapsed, expanded, dc, names } = JSON.parse(saved);
      collapsedGroups = new Set(collapsed || []);
      expandedGroups = new Set(expanded || []);
      defaultCollapsed = dc || false;
      customNames = new Map(Object.entries(names || {}));
    }
  } catch {}
}

function saveState() {
  try {
    localStorage.setItem('tabout-state', JSON.stringify({
      collapsed: [...collapsedGroups],
      expanded: [...expandedGroups],
      dc: defaultCollapsed,
      names: Object.fromEntries(customNames)
    }));
  } catch {}
}

async function loadTabs() {
  allTabs = await browser.tabs.query({ currentWindow: true });
  render();
}

// ── Duplicate Detection ───────────────────────────────────────────────────────

function detectDuplicates(tabs) {
  const urlMap = new Map(); // normalizedUrl → [tab, ...]
  for (const tab of tabs) {
    const key = normalizeUrl(tab.url);
    if (!urlMap.has(key)) urlMap.set(key, []);
    urlMap.get(key).push(tab);
  }

  const duplicateIds = new Set();
  for (const tabGroup of urlMap.values()) {
    if (tabGroup.length > 1) {
      for (const tab of tabGroup) duplicateIds.add(tab.id);
    }
  }

  return { duplicateIds, urlMap };
}

function normalizeUrl(url = '') {
  try {
    const u = new URL(url);
    return (u.origin + u.pathname).replace(/\/$/, '') + (u.search || '');
  } catch {
    return url;
  }
}

// Keep the tab with the highest index (newest), close the rest
function getTabsToClose(urlMap) {
  const toClose = [];
  for (const tabs of urlMap.values()) {
    if (tabs.length > 1) {
      const sorted = [...tabs].sort((a, b) => b.index - a.index);
      toClose.push(...sorted.slice(1).map(t => t.id));
    }
  }
  return toClose;
}

function getDomain(url = '') {
  if (url.startsWith('favorites://') || url.startsWith('safari-resource://')) return '__startpage__';
  if (url.startsWith('about:')) return '__startpage__';
  try {
    const hostname = new URL(url).hostname.replace(/^www\./, '');
    return hostname || 'Other';
  } catch {
    return 'Other';
  }
}

const KNOWN_SITES = {
  '__startpage__': 'Start Page',
  'github.com': 'GitHub',
  'youtube.com': 'YouTube',
  'google.com': 'Google',
  'mail.google.com': 'Gmail',
  'drive.google.com': 'Google Drive',
  'docs.google.com': 'Google Docs',
  'sheets.google.com': 'Google Sheets',
  'maps.google.com': 'Google Maps',
  'reddit.com': 'Reddit',
  'twitter.com': 'X (Twitter)',
  'x.com': 'X',
  'facebook.com': 'Facebook',
  'instagram.com': 'Instagram',
  'linkedin.com': 'LinkedIn',
  'amazon.com': 'Amazon',
  'netflix.com': 'Netflix',
  'spotify.com': 'Spotify',
  'notion.so': 'Notion',
  'figma.com': 'Figma',
  'stackoverflow.com': 'Stack Overflow',
  'wikipedia.org': 'Wikipedia',
  'chatgpt.com': 'ChatGPT',
  'openai.com': 'OpenAI',
  'claude.ai': 'Claude',
  'gradescope.com': 'Gradescope',
  'canvas.instructure.com': 'Canvas',
  'canvas.uw.edu': 'Canvas',
};

function getSiteName(domain, tabs) {
  // 0. User-defined custom name takes priority
  if (customNames.has(domain)) return customNames.get(domain);
  // 1. Check hardcoded map
  if (KNOWN_SITES[domain]) return KNOWN_SITES[domain];

  // 2. Find the segment that appears in the most tab titles
  // Site names repeat across all tabs; page titles are unique
  const delimiters = [' | ', ' - ', ' – ', ' · '];
  const segmentTabCount = new Map(); // segment → how many tabs contain it

  for (const tab of tabs) {
    if (!tab.title) continue;
    const seen = new Set();
    for (const delim of delimiters) {
      if (!tab.title.includes(delim)) continue;
      for (const part of tab.title.split(delim)) {
        const s = part.trim();
        if (s.length >= 2 && s.length < 32 && !s.includes('.') && !seen.has(s)) {
          seen.add(s);
          segmentTabCount.set(s, (segmentTabCount.get(s) || 0) + 1);
        }
      }
    }
  }

  // Pick the segment appearing in the most tabs; prefer shorter on tie
  let best = null, bestCount = 0;
  for (const [seg, count] of segmentTabCount) {
    if (count > bestCount || (count === bestCount && best && seg.length < best.length)) {
      best = seg; bestCount = count;
    }
  }
  // Only trust if it appears in more than 1 tab — single-tab has no comparison point
  if (best && bestCount > 1) return best;

  // 3. Short consistent tab title (e.g. "安永招聘" with no delimiters)
  // Only use if the same title appears in multiple tabs — avoids picking a random page title
  const shortTitles = tabs
    .map(t => t.title?.trim())
    .filter(t => t && t.length >= 2 && t.length <= 20);
  if (shortTitles.length > 0) {
    const titleCounts = new Map();
    for (const t of shortTitles) titleCounts.set(t, (titleCounts.get(t) || 0) + 1);
    const top = [...titleCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] > 1) return top[0];
  }

  // 4. Capitalize first part of domain as last resort
  const base = domain.split('.')[0];
  return base.charAt(0).toUpperCase() + base.slice(1);
}

// ── Render ────────────────────────────────────────────────────────────────────

function render() {
  const query = document.getElementById('search-input').value.toLowerCase();
  const dupeOnly = document.getElementById('show-duplicates-only').checked;
  const { duplicateIds, urlMap } = detectDuplicates(allTabs);

  const visible = allTabs.filter(tab => {
    if (dupeOnly && !duplicateIds.has(tab.id)) return false;
    if (query) {
      const haystack = (tab.title + ' ' + tab.url).toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  // Header badge
  document.getElementById('tab-count').textContent = allTabs.length;

  // Duplicate button
  const toCloseIds = getTabsToClose(urlMap);
  const dupCountEl = document.getElementById('duplicate-count');
  const btnCloseDup = document.getElementById('btn-close-duplicates');
  dupCountEl.textContent = toCloseIds.length > 0 ? toCloseIds.length : '';
  btnCloseDup.disabled = toCloseIds.length === 0;

  // Summary bar
  const summaryBar = document.getElementById('summary-bar');
  const summaryText = document.getElementById('summary-text');
  if (duplicateIds.size > 0) {
    summaryBar.classList.remove('hidden');
    const groups = [...urlMap.values()].filter(ts => ts.length > 1).length;
    summaryText.textContent =
      `${duplicateIds.size} duplicate tabs across ${groups} URL${groups > 1 ? 's' : ''} — ${toCloseIds.length} can be closed`;
  } else {
    summaryBar.classList.add('hidden');
  }

  // Group by domain
  const domainMap = new Map();
  for (const tab of visible) {
    const domain = getDomain(tab.url);
    if (!domainMap.has(domain)) domainMap.set(domain, []);
    domainMap.get(domain).push(tab);
  }

  // Sort: domains with duplicates first, then by most recently opened tab (highest index)
  const sortedDomains = [...domainMap.entries()].sort(([, a], [, b]) => {
    const aHasDup = a.some(t => duplicateIds.has(t.id)) ? 0 : 1;
    const bHasDup = b.some(t => duplicateIds.has(t.id)) ? 0 : 1;
    if (aHasDup !== bHasDup) return aHasDup - bHasDup;
    const aMaxIndex = Math.max(...a.map(t => t.index));
    const bMaxIndex = Math.max(...b.map(t => t.index));
    return bMaxIndex - aMaxIndex;
  });

  const list = document.getElementById('tab-list');
  list.innerHTML = '';

  if (visible.length === 0) {
    list.innerHTML = `
      <li id="empty-state">
        <div class="empty-icon">✓</div>
        <p>${query || dupeOnly ? 'No tabs match your filter.' : 'No tabs open.'}</p>
      </li>`;
    updateSelectedButton();
    return;
  }

  for (const [domain, tabs] of sortedDomains) {
    const hasDup = tabs.some(t => duplicateIds.has(t.id));
    // isCollapsed: defaultCollapsed=true means collapsed unless explicitly expanded
    const isCollapsed = defaultCollapsed
      ? !expandedGroups.has(domain)
      : collapsedGroups.has(domain);

    // Domain group header
    const header = document.createElement('li');
    header.className = 'group-header' + (hasDup ? ' has-duplicate' : '');
    header.dataset.domain = domain;

    const favicon = buildFavicon(tabs[0]);
    const info = document.createElement('div');
    info.className = 'group-info';
    const domainEl = document.createElement('span');
    domainEl.className = 'group-domain';
    domainEl.textContent = getSiteName(domain, tabs);

    const editBtn = document.createElement('button');
    editBtn.className = 'btn-edit-name';
    editBtn.title = 'Rename';
    editBtn.textContent = '✎';
    editBtn.addEventListener('click', e => {
      e.stopPropagation();
      startRename(domain, tabs, domainEl, editBtn);
    });

    const countEl = document.createElement('span');
    countEl.className = 'group-count';
    countEl.textContent = `${tabs.length} tab${tabs.length > 1 ? 's' : ''}`;
    info.appendChild(domainEl);
    info.appendChild(editBtn);
    info.appendChild(countEl);

    const actions = document.createElement('div');
    actions.className = 'group-actions';

    // Show duplicate count badge on collapsed groups
    if (isCollapsed && hasDup) {
      const dupTabCount = tabs.filter(t => duplicateIds.has(t.id)).length;
      const dupBadge = document.createElement('span');
      dupBadge.className = 'group-dup-badge';
      dupBadge.textContent = `${dupTabCount} dup`;
      actions.appendChild(dupBadge);
    }

    const chevron = document.createElement('span');
    chevron.className = 'group-chevron';
    chevron.textContent = isCollapsed ? '›' : '⌄';
    actions.appendChild(chevron);

    // Group-level checkbox: selects/deselects all tabs in this group
    const groupCheckbox = document.createElement('input');
    groupCheckbox.type = 'checkbox';
    groupCheckbox.className = 'group-checkbox';
    const selectedInGroup = tabs.filter(t => selectedIds.has(t.id)).length;
    groupCheckbox.checked = selectedInGroup === tabs.length;
    groupCheckbox.indeterminate = selectedInGroup > 0 && selectedInGroup < tabs.length;
    groupCheckbox.title = 'Select all tabs in this group';
    groupCheckbox.addEventListener('click', e => e.stopPropagation());
    groupCheckbox.addEventListener('change', () => {
      if (groupCheckbox.checked) {
        tabs.forEach(t => selectedIds.add(t.id));
      } else {
        tabs.forEach(t => selectedIds.delete(t.id));
      }
      updateSelectedButton();
      render();
    });
    actions.appendChild(groupCheckbox);

    header.appendChild(favicon);
    header.appendChild(info);
    header.appendChild(actions);
    header.addEventListener('click', () => toggleGroup(domain));
    list.appendChild(header);

    if (isCollapsed) continue;

    // Within domain: group by normalized URL for duplicate collapsing
    const urlGroups = new Map(); // normalizedUrl → [tab, ...]
    for (const tab of tabs) {
      const key = normalizeUrl(tab.url);
      if (!urlGroups.has(key)) urlGroups.set(key, []);
      urlGroups.get(key).push(tab);
    }

    for (const [normUrl, urlTabs] of urlGroups) {
      const isDupGroup = urlTabs.length > 1;
      const isExpanded = expandedDuplicates.has(normUrl);

      if (isDupGroup && !isExpanded) {
        // Collapsed duplicate row — show just one entry with ×N badge
        const rep = urlTabs[0]; // representative tab
        list.appendChild(buildCollapsedDupRow(rep, urlTabs.length, normUrl));
      } else if (isDupGroup && isExpanded) {
        // Expanded duplicate — show sub-header then all individual tabs
        list.appendChild(buildDupGroupHeader(urlTabs, normUrl));
        for (const tab of urlTabs) {
          list.appendChild(buildTabRow(tab, false)); // no ×N badge when expanded
        }
      } else {
        // Normal single tab
        list.appendChild(buildTabRow(urlTabs[0], false));
      }
    }
  }

  updateSelectedButton();
  updateToggleAllButton();
}

// Collapsed duplicate: one representative row with ×N badge and expand arrow
function buildCollapsedDupRow(tab, count, normUrl) {
  const li = document.createElement('li');
  li.className = 'tab-item tab-item-grouped is-duplicate dup-collapsed';

  const favicon = buildFavicon(tab);

  const info = document.createElement('div');
  info.className = 'tab-info';
  info.innerHTML = `
    <div class="tab-title">${escHtml(tab.title || 'Untitled')}</div>
    <div class="tab-url">${escHtml(friendlyUrl(tab.url))}</div>
  `;

  const right = document.createElement('div');
  right.className = 'tab-badges';

  const badge = document.createElement('span');
  badge.className = 'dup-badge';
  badge.textContent = `×${count}`;
  right.appendChild(badge);

  const expandBtn = document.createElement('span');
  expandBtn.className = 'dup-expand-btn';
  expandBtn.textContent = '›';
  expandBtn.title = `Show all ${count} tabs`;
  right.appendChild(expandBtn);

  li.appendChild(favicon);
  li.appendChild(info);
  li.appendChild(right);

  li.addEventListener('click', () => toggleDuplicateGroup(normUrl));
  return li;
}

// Expanded duplicate sub-header
function buildDupGroupHeader(tabs, normUrl) {
  const li = document.createElement('li');
  li.className = 'dup-group-header';

  const label = document.createElement('span');
  label.className = 'dup-group-label';
  label.textContent = `${tabs.length} copies`;

  const closeAllBtn = document.createElement('button');
  closeAllBtn.className = 'btn-close-group';
  closeAllBtn.textContent = 'Close all';
  closeAllBtn.addEventListener('click', e => {
    e.stopPropagation();
    closeTabs(tabs.map(t => t.id));
  });

  const collapseBtn = document.createElement('span');
  collapseBtn.className = 'dup-expand-btn';
  collapseBtn.textContent = '⌄';
  collapseBtn.title = 'Collapse';

  li.appendChild(label);
  li.appendChild(closeAllBtn);
  li.appendChild(collapseBtn);
  li.addEventListener('click', () => toggleDuplicateGroup(normUrl));
  return li;
}

function buildTabRow(tab, showDupBadge) {
  const isSelected = selectedIds.has(tab.id);

  const li = document.createElement('li');
  li.className = [
    'tab-item tab-item-grouped',
    isSelected ? 'is-selected' : '',
  ].join(' ').trim();
  li.dataset.tabId = tab.id;

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = isSelected;
  checkbox.addEventListener('click', e => e.stopPropagation());
  checkbox.addEventListener('change', () => toggleSelect(tab.id, checkbox.checked));

  const favicon = buildFavicon(tab);

  const tabInfo = document.createElement('div');
  tabInfo.className = 'tab-info';
  tabInfo.innerHTML = `
    <div class="tab-title">${escHtml(tab.title || 'Untitled')}</div>
    <div class="tab-url">${escHtml(friendlyUrl(tab.url))}</div>
  `;

  const closeBtn = document.createElement('button');
  closeBtn.className = 'btn-close-tab';
  closeBtn.title = 'Close tab';
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', e => {
    e.stopPropagation();
    closeTab(tab.id);
  });

  li.appendChild(checkbox);
  li.appendChild(favicon);
  li.appendChild(tabInfo);
  li.appendChild(closeBtn);

  li.addEventListener('click', (e) => {
    if (e.target === checkbox || e.target === closeBtn) return;
    browser.tabs.update(tab.id, { active: true });
    browser.windows.update(tab.windowId, { focused: true });
  });

  return li;
}

function buildFavicon(tab) {
  const special = specialPageIcon(tab.url);
  if (special) {
    const div = document.createElement('div');
    div.className = 'tab-favicon-placeholder tab-favicon-special';
    div.textContent = special;
    return div;
  }
  try {
    const hostname = new URL(tab.url).hostname;
    if (hostname) {
      const img = document.createElement('img');
      img.className = 'tab-favicon';
      img.src = `https://www.google.com/s2/favicons?domain=${hostname}&sz=32`;
      img.alt = '';
      img.onerror = () => img.replaceWith(placeholderFavicon(tab));
      return img;
    }
  } catch {}
  return placeholderFavicon(tab);
}

function specialPageIcon(url = '') {
  if (!url) return '○';
  if (url.startsWith('favorites://') || url.startsWith('safari-resource://')) return '⊞';
  if (url.startsWith('about:')) return '○';
  if (url.startsWith('file://')) return '📄';
  return null;
}

function placeholderFavicon(tab) {
  const div = document.createElement('div');
  div.className = 'tab-favicon-placeholder';
  try {
    div.textContent = new URL(tab.url).hostname[0]?.toUpperCase() || '?';
  } catch {
    div.textContent = '?';
  }
  return div;
}

// ── Actions ───────────────────────────────────────────────────────────────────

function startRename(domain, tabs, domainEl, editBtn) {
  const currentName = getSiteName(domain, tabs);
  const input = document.createElement('input');
  input.className = 'rename-input';
  input.value = currentName;
  input.maxLength = 40;
  domainEl.replaceWith(input);
  editBtn.style.display = 'none';
  input.focus();
  input.select();

  function commit() {
    const newName = input.value.trim();
    if (newName && newName !== currentName) {
      customNames.set(domain, newName);
      saveState();
    }
    render();
  }

  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
    if (e.key === 'Escape') { render(); } // cancel
  });
  input.addEventListener('blur', commit);
  input.addEventListener('click', e => e.stopPropagation());
}

function toggleGroup(domain) {
  if (defaultCollapsed) {
    // In default-collapsed mode, track explicit expansions
    if (expandedGroups.has(domain)) expandedGroups.delete(domain);
    else expandedGroups.add(domain);
  } else {
    // In default-expanded mode, track explicit collapses
    if (collapsedGroups.has(domain)) collapsedGroups.delete(domain);
    else collapsedGroups.add(domain);
  }
  saveState();
  updateToggleAllButton();
  render();
}

function updateToggleAllButton() {
  const btn = document.getElementById('btn-toggle-all');
  if (!btn) return;
  const headers = [...document.querySelectorAll('.group-header')];
  const allCollapsed = headers.length > 0 && headers.every(el => {
    const domain = el.dataset.domain;
    return defaultCollapsed ? !expandedGroups.has(domain) : collapsedGroups.has(domain);
  });
  btn.textContent = allCollapsed ? 'Expand All' : 'Collapse All';
}

function toggleDuplicateGroup(normUrl) {
  if (expandedDuplicates.has(normUrl)) expandedDuplicates.delete(normUrl);
  else expandedDuplicates.add(normUrl);
  render();
}

async function closeTab(tabId) {
  await browser.tabs.remove(tabId);
  allTabs = allTabs.filter(t => t.id !== tabId);
  selectedIds.delete(tabId);
  render();
}

async function closeTabs(ids) {
  if (ids.length === 0) return;
  // Save to undo history before closing
  const closing = allTabs.filter(t => ids.includes(t.id))
    .map(t => ({ url: t.url, title: t.title, index: t.index }));
  if (closing.length > 0) {
    closeHistory.push(closing);
    if (closeHistory.length > 5) closeHistory.shift(); // keep last 5 actions
  }
  await browser.tabs.remove(ids);
  allTabs = allTabs.filter(t => !ids.includes(t.id));
  for (const id of ids) selectedIds.delete(id);
  render();
  showUndoToast(closing.length);
}

function showUndoToast(count) {
  const toast = document.getElementById('undo-toast');
  const msg = document.getElementById('undo-toast-msg');
  if (!toast) return;
  msg.textContent = `Closed ${count} tab${count > 1 ? 's' : ''}`;
  toast.classList.remove('hidden');
  clearTimeout(undoToastTimer);
  undoToastTimer = setTimeout(() => toast.classList.add('hidden'), 5000);
}

async function undoClose() {
  if (closeHistory.length === 0) return;
  const tabs = closeHistory.pop();
  for (const tab of tabs) {
    await browser.tabs.create({ url: tab.url });
  }
  document.getElementById('undo-toast').classList.add('hidden');
  allTabs = await browser.tabs.query({ currentWindow: true });
  render();
}

async function closeDuplicates() {
  const { urlMap } = detectDuplicates(allTabs);
  await closeTabs(getTabsToClose(urlMap));
}

async function closeSelected() {
  await closeTabs([...selectedIds]);
}

function toggleSelect(tabId, checked) {
  if (checked) selectedIds.add(tabId);
  else selectedIds.delete(tabId);
  updateSelectedButton();
  const li = document.querySelector(`li[data-tab-id="${tabId}"]`);
  if (li) li.classList.toggle('is-selected', checked);
}

function updateSelectedButton() {
  const btn = document.getElementById('btn-close-selected');
  btn.disabled = selectedIds.size === 0;
  btn.textContent = selectedIds.size > 0
    ? `Close Selected (${selectedIds.size})`
    : 'Close Selected';
}

// ── Event Bindings ────────────────────────────────────────────────────────────

function bindEvents() {
  document.getElementById('btn-close-duplicates').addEventListener('click', closeDuplicates);
  document.getElementById('btn-close-selected').addEventListener('click', closeSelected);
  document.getElementById('btn-undo').addEventListener('click', undoClose);
  document.getElementById('search-input').addEventListener('input', render);
  document.getElementById('show-duplicates-only').addEventListener('change', render);

  document.getElementById('btn-toggle-all').addEventListener('click', () => {
    const allDomains = [...document.querySelectorAll('.group-header')].map(el => el.dataset.domain);
    const allCollapsed = allDomains.length > 0 && allDomains.every(d =>
      defaultCollapsed ? !expandedGroups.has(d) : collapsedGroups.has(d)
    );
    if (allCollapsed) {
      expandedGroups.clear();
      collapsedGroups.clear();
      defaultCollapsed = false;
    } else {
      expandedGroups.clear();
      collapsedGroups.clear();
      defaultCollapsed = true;
    }
    saveState();
    render();
  });

  document.getElementById('btn-select-all').addEventListener('click', () => {
    for (const t of allTabs) selectedIds.add(t.id);
    render();
  });

  document.getElementById('btn-select-duplicates').addEventListener('click', () => {
    const { duplicateIds } = detectDuplicates(allTabs);
    for (const id of duplicateIds) selectedIds.add(id);
    render();
  });

  document.getElementById('btn-deselect-all').addEventListener('click', () => {
    selectedIds.clear();
    render();
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function escHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function friendlyUrl(url = '') {
  try {
    const u = new URL(url);
    return u.hostname + (u.pathname !== '/' ? u.pathname : '');
  } catch {
    return url;
  }
}
