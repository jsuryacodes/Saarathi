import { browser } from 'wxt/browser';
import { TIMEOUTS } from '../config';
import type { PageKind } from '../adapters/amazon/detect';
import { TaskError } from './events';
import { handOff, isBlocking, type HandoffTab } from './handoff';
import { log } from './logger';
import type { ContentError, ContentRequest, Pong } from './messages';
import { assertSafeUrl } from './safety';
import type { TaskContext } from './taskRunner';
import { waitFor } from './wait';

// One reusable "agent tab" on Amazon per browser session. Its id survives service-worker restarts.
export const AGENT_TAB_KEY = 'agentTabId';
let agentTabId: number | undefined;
let notify = () => {};

export const getAgentTabId = () => agentTabId;
export const isAgentTabOpen = () => agentTabId !== undefined;

function setAgentTab(id: number | undefined) {
  agentTabId = id;
  void (id === undefined
    ? browser.storage.session.remove(AGENT_TAB_KEY)
    : browser.storage.session.set({ [AGENT_TAB_KEY]: id }));
  notify();
}

/** Call once from the background. `onChange` fires when the agent tab opens or closes. */
export async function initAgentTab(onChange: () => void): Promise<void> {
  notify = onChange;
  browser.tabs.onRemoved.addListener((id) => id === agentTabId && setAgentTab(undefined));
  const { [AGENT_TAB_KEY]: saved } = await browser.storage.session.get(AGENT_TAB_KEY);
  if (typeof saved === 'number' && (await browser.tabs.get(saved).catch(() => undefined))) setAgentTab(saved);
}

/** Send a request to the content script in `tabId`. Rejects if nobody answers or it reports an error. */
export async function sendToTab<T>(tabId: number, req: ContentRequest): Promise<T> {
  const res: unknown = await browser.tabs.sendMessage(tabId, req);
  if (res && typeof res === 'object' && 'error' in res) {
    const { error, code } = res as ContentError;
    throw code ? new TaskError(code, error) : new Error(error);
  }
  return res as T;
}

/** Bring a tab and its window to the front. */
async function focusTab(tabId: number): Promise<void> {
  const tab = await browser.tabs.update(tabId, { active: true });
  if (tab?.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true });
}

/** The agent tab as seen by a sign-in/CAPTCHA handoff; focus goes back to the website afterwards. */
export function agentTabHandoff(tabId: number, ownerTabId?: number): HandoffTab {
  return {
    focus: () => focusTab(tabId),
    check: async () =>
      (await sendToTab<{ kind: PageKind }>(tabId, { cmd: 'detect' }).catch(() => undefined))?.kind,
    restore: async () => {
      if (ownerTabId !== undefined) await focusTab(ownerTabId);
    },
  };
}

const ping = (tabId: number) => sendToTab<Pong>(tabId, { cmd: 'ping' }).catch(() => undefined);

/**
 * Load `url` in the agent tab and resolve once the content script on the *new* page answers.
 * The tab is created in the background (`active: false`) so the website keeps focus and keeps talking.
 */
export async function openInAgentTab(url: string, signal: AbortSignal): Promise<number> {
  assertSafeUrl(url); // never navigate to checkout or sign-in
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

/**
 * Open `url` in the agent tab and read it with `read`. Sign-in / OTP / CAPTCHA pages are handed to
 * the user (at most twice); after each, `onRetry` runs and the page is opened again.
 */
export async function openAndRead<P extends { kind: PageKind }>(
  ctx: TaskContext,
  url: string,
  read: (tabId: number) => Promise<P>,
  onRetry?: () => void,
): Promise<{ tabId: number; page: P }> {
  const load = async () => {
    const tabId = await openInAgentTab(url, ctx.signal);
    const page = await read(tabId);
    ctx.signal.throwIfAborted();
    return { tabId, page };
  };
  let opened = await load();
  for (let handoffs = 0; isBlocking(opened.page.kind) && handoffs < 2; handoffs++) {
    await handOff(ctx, opened.page.kind, agentTabHandoff(opened.tabId, ctx.ownerTabId));
    onRetry?.();
    opened = await load();
  }
  return opened;
}
