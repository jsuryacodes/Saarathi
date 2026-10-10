import { browser } from 'wxt/browser';
import { TIMEOUTS } from '../config';
import { log } from './logger';
import type { ContentRequest, Pong } from './messages';
import { waitFor } from './wait';

// One reusable "agent tab" on Amazon per browser session. Its id survives service-worker restarts.
const KEY = 'agentTabId';
let agentTabId: number | undefined;
let notify = () => {};

export const getAgentTabId = () => agentTabId;
export const isAgentTabOpen = () => agentTabId !== undefined;

function setAgentTab(id: number | undefined) {
  agentTabId = id;
  void (id === undefined ? browser.storage.session.remove(KEY) : browser.storage.session.set({ [KEY]: id }));
  notify();
}

/** Call once from the background. `onChange` fires when the agent tab opens or closes. */
export async function initAgentTab(onChange: () => void): Promise<void> {
  notify = onChange;
  browser.tabs.onRemoved.addListener((id) => id === agentTabId && setAgentTab(undefined));
  const { [KEY]: saved } = await browser.storage.session.get(KEY);
  if (typeof saved === 'number' && (await browser.tabs.get(saved).catch(() => undefined))) setAgentTab(saved);
}

/** Send a request to the content script in `tabId`. Rejects if nobody answers or it reports an error. */
export async function sendToTab<T>(tabId: number, req: ContentRequest): Promise<T> {
  const res: unknown = await browser.tabs.sendMessage(tabId, req);
  if (res && typeof res === 'object' && 'error' in res) throw new Error(String(res.error));
  return res as T;
}

const ping = (tabId: number) => sendToTab<Pong>(tabId, { cmd: 'ping' }).catch(() => undefined);

/**
 * Load `url` in the agent tab and resolve once the content script on the *new* page answers.
 * The tab is created in the background (`active: false`) so the website keeps focus and keeps talking.
 */
export async function openInAgentTab(url: string, signal: AbortSignal): Promise<number> {
  let tabId = agentTabId;
  const before = tabId === undefined ? undefined : await ping(tabId);
  if (tabId !== undefined) {
    const ok = await browser.tabs
      .update(tabId, { url })
      .catch((e: unknown) => log('warn', 'agent tab gone', { e }));
    if (!ok) tabId = undefined;
  }
  if (tabId === undefined) {
    const tab = await browser.tabs.create({ url, active: false });
    tabId = tab.id!;
    setAgentTab(tabId);
  }
  const id = tabId;
  await waitFor(
    async () => {
      const pong = await ping(id);
      return pong && pong.instanceId !== before?.instanceId ? pong : undefined;
    },
    { timeoutMs: TIMEOUTS.navigation, signal, timeoutMessage: 'Amazon took too long to load.' },
  );
  await sendToTab(id, { cmd: 'banner', show: true }).catch(() => {});
  return id;
}
