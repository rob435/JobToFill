/*
 * JobToFill — opening the panel beside a page, from the popup. The browser opens it only within the press that asked, so
 * ready() is called when the popup opens and open() first thing in the click. (The shortcut and the menu open it from
 * background.js, openPanel().)
 */
const { api } = globalThis.JTF;

const pathFor = (tab) => `panel/panel.html?tab=${tab.id}`;

/** Chrome's own side panel can be opened from here (116 and later). */
const side = () => !!(api.sidePanel && api.sidePanel.open);

/** Tell the browser which page this tab's panel is, ahead of the click. */
export async function ready(tab) {
  if (side()) await api.sidePanel.setOptions({ tabId: tab.id, path: pathFor(tab), enabled: true });
}

/**
 * Open it: Chrome's panel for this tab, Firefox's sidebar (the window's: it follows the tab you are on), or a small
 * window in a Chrome that has neither.
 */
export function open(tab) {
  if (side()) return api.sidePanel.open({ tabId: tab.id });
  if (api.sidebarAction) return api.sidebarAction.open();
  return api.windows.create({ type: 'popup', width: 400, height: 760, url: api.runtime.getURL(pathFor(tab)) });
}
