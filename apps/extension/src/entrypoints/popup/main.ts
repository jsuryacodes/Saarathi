import type { IntentName } from '@saarathi/protocol';
import { browser } from 'wxt/browser';
import { readLogs } from '../../core/logger';
import type { PopupRequest, PopupStatus, Snapshot } from '../../core/messages';
import { AGENT_TAB_KEY } from '../../core/tabs';

const INTENTS: Record<IntentName, string> = {
  search_product: 'Searching for products',
  get_product_details: 'Reading product details',
  add_to_cart: 'Adding to cart',
  get_cart: 'Reading the cart',
  get_reviews: 'Reading what buyers say',
  get_similar: 'Finding alternatives',
  remove_from_cart: 'Removing from cart',
};

const $ = (id: string) => document.getElementById(id)!;
const time = (ts: number) => new Date(ts).toLocaleTimeString();
const ask = (req: PopupRequest) => browser.runtime.sendMessage(req) as Promise<PopupStatus>;

/** Only touch the DOM when the text changes, so screen readers don't re-announce it every second. */
function setText(id: string, text: string) {
  const el = $(id);
  if (el.textContent !== text) el.textContent = text;
}

const notice = (text: string) => setText('notice', text);

let current: PopupStatus | undefined;

function render(s: PopupStatus) {
  current = s;
  const task =
    s.task && `${INTENTS[s.task.intent]}${s.task.stage ? `, ${s.task.stage.replace(/_/g, ' ')}` : ''}`;
  setText(
    'summary',
    task
      ? `Working: ${task}.`
      : s.websites
        ? 'Ready. The website is connected.'
        : 'Idle. The website is not connected.',
  );
  setText(
    'website',
    s.websites
      ? `Connected (${s.websites} ${s.websites === 1 ? 'tab' : 'tabs'})`
      : 'Not connected. Open the Saarathi website.',
  );
  setText('task', task ? `${task} (since ${time(s.task!.startedAt)})` : 'None');
  setText(
    'error',
    s.lastError ? `${s.lastError.code}: ${s.lastError.reason} (${time(s.lastError.at)})` : 'None',
  );
  setText('version', s.version);
}

async function refresh() {
  try {
    render(await ask({ popup: 'status' }));
  } catch {
    setText('summary', "Can't reach Saarathi. Try reloading the extension.");
  }
}

$('stop').addEventListener('click', async () => {
  const wasRunning = !!current?.task;
  render(await ask({ popup: 'stop' }));
  notice(wasRunning ? 'Stopped.' : 'Nothing was running. The indicator is off.');
});

$('copy').addEventListener('click', async () => {
  const logs = await readLogs();
  try {
    await navigator.clipboard.writeText(logs.map((l) => JSON.stringify(l)).join('\n'));
    notice(`Copied ${logs.length} log ${logs.length === 1 ? 'line' : 'lines'}.`);
  } catch {
    notice("Couldn't copy to the clipboard.");
  }
});

$('snapshot').addEventListener('click', async () => {
  const [active] = await browser.tabs.query({ active: true, currentWindow: true });
  const { [AGENT_TAB_KEY]: agentTab } = await browser.storage.session.get(AGENT_TAB_KEY);
  for (const tabId of [active?.id, agentTab]) {
    if (typeof tabId !== 'number') continue;
    const snap = (await browser.tabs.sendMessage(tabId, { cmd: 'snapshot' }).catch(() => undefined)) as
      Snapshot | undefined;
    if (!snap?.html) continue;
    const page = new URL(snap.href).pathname.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `saarathi-snapshots/amazon-${page}-${stamp}.html`;
    const url = URL.createObjectURL(new Blob([snap.html], { type: 'text/html' }));
    await browser.downloads.download({ url, filename, saveAs: false });
    notice(`Saved ${filename} to your downloads.`);
    return;
  }
  notice('Open an Amazon.in page first, then try again.');
});

void refresh();
setInterval(() => void refresh(), 1000);
