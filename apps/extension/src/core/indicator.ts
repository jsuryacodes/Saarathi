import { browser } from 'wxt/browser';

/** Toolbar badge "ON" while a task runs (background only). Text, so it doesn't rely on colour. */
export async function setBadge(on: boolean): Promise<void> {
  await browser.action.setBadgeText({ text: on ? 'ON' : '' });
  if (on) await browser.action.setBadgeBackgroundColor({ color: '#0a7d32' });
}

const BANNER_ID = 'saarathi-banner';

/** "Saarathi is working in this tab" bar at the top of the agent tab (content script only). */
export function showBanner(show: boolean): void {
  document.getElementById(BANNER_ID)?.remove();
  if (!show) return;
  const bar = document.createElement('div');
  bar.id = BANNER_ID;
  bar.setAttribute('role', 'status');
  bar.textContent = 'Saarathi is working in this tab';
  bar.style.cssText =
    'position:fixed;top:0;left:0;right:0;z-index:2147483647;padding:6px 12px;text-align:center;' +
    'background:#0a7d32;color:#fff;font:600 15px/1.4 system-ui,sans-serif;pointer-events:none';
  document.documentElement.append(bar);
}
