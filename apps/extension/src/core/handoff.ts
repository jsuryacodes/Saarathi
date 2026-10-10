import type { ErrorCode, NeedsUserKind } from '@saarathi/protocol';
import type { PageKind } from '../adapters/amazon/detect';
import { TIMEOUTS } from '../config';
import { TaskError } from './events';
import type { TaskContext } from './taskRunner';
import { waitFor } from './wait';

/** Pages only the user can get past. We never fill them in, solve them or bypass them. */
export type BlockingKind = 'login' | 'otp' | 'captcha';

const HANDOFFS: Record<
  BlockingKind,
  { kind: NeedsUserKind; code: ErrorCode; prompt: string; gaveUp: string }
> = {
  login: {
    kind: 'login_required',
    code: 'LOGIN_REQUIRED',
    prompt:
      "Amazon wants you to sign in. I've opened the Amazon tab for you. I'll carry on once you're signed in.",
    gaveUp: "You weren't signed in to Amazon after 3 minutes, so I stopped.",
  },
  otp: {
    kind: 'otp',
    code: 'LOGIN_REQUIRED',
    prompt:
      "Amazon sent you a one-time code. Please type it into the Amazon tab I've opened. I'll carry on after that.",
    gaveUp: "The one-time code wasn't entered within 3 minutes, so I stopped.",
  },
  captcha: {
    kind: 'captcha',
    code: 'CAPTCHA',
    prompt:
      "Amazon is showing a security check. I've opened the Amazon tab. A sighted helper may need to complete it. I'll carry on after that.",
    gaveUp: "The security check wasn't completed within 3 minutes, so I stopped.",
  },
};

export const isBlocking = (kind: PageKind): kind is BlockingKind => kind in HANDOFFS;

/** The error for a page we can't use (after any handoffs). `what` describes a search, e.g. "smartphone". */
export function pageError(kind: PageKind, what = 'that'): TaskError {
  switch (kind) {
    case 'login':
    case 'otp':
      return new TaskError('LOGIN_REQUIRED', 'Amazon still wants you to sign in.', true);
    case 'captcha':
      return new TaskError('CAPTCHA', 'Amazon is still showing a security check.', true);
    case 'no_results':
      return new TaskError('NO_RESULTS', `Amazon found nothing for ${what}.`);
    case 'not_found':
      return new TaskError('PRODUCT_UNAVAILABLE', "I couldn't find that product on Amazon.");
    case 'error':
      return new TaskError('NAVIGATION_FAILED', 'Amazon showed an error page.', true);
    default:
      return new TaskError('PARSE_FAILED', "I opened Amazon but couldn't read the page.", true);
  }
}

export interface HandoffTab {
  /** Bring the blocked page to the front. */
  focus(): Promise<void>;
  /** What the page is now; undefined while it's loading or unreachable. */
  check(): Promise<PageKind | undefined>;
  /** Give focus back to the website. */
  restore(): Promise<void>;
}

/**
 * Ask the user to get past a sign-in / OTP / CAPTCHA page themselves, and resolve once it's gone.
 * Emits task.needs_user, focuses the page, and watches it. `confirmed: false` from the user stops the task.
 */
export async function handOff(
  ctx: TaskContext,
  blocking: BlockingKind,
  tab: HandoffTab,
  timeoutMs: number = TIMEOUTS.handoff,
): Promise<void> {
  const h = HANDOFFS[blocking];
  const withdraw = new AbortController();
  const answer = ctx.askUser({ kind: h.kind, prompt: h.prompt, timeoutMs }, withdraw.signal);
  const cleared = waitFor(
    async () => {
      const kind = await tab.check();
      return kind !== undefined && !isBlocking(kind);
    },
    // The question's own timeout ends the wait (keeping stage 'awaiting_user'); this is only a backstop.
    {
      timeoutMs: timeoutMs + 1_000,
      signal: AbortSignal.any([ctx.signal, withdraw.signal]),
      timeoutMessage: h.gaveUp,
    },
  );
  // Both are awaited below, but whichever loses the race must not become an unhandled rejection.
  answer.catch(() => {});
  cleared.catch(() => {});
  await tab.focus().catch(() => {});

  try {
    const first = await Promise.race([cleared.then(() => undefined), answer]);
    if (first?.confirmed === false) throw new TaskError('USER_DECLINED', 'Okay, I stopped.');
    if (first) await cleared; // "I'm done": trust the page, not the answer
  } catch (e) {
    if (e instanceof TaskError && (e.code === 'TIMEOUT' || e.code === 'USER_TIMEOUT'))
      throw new TaskError(h.code, h.gaveUp, true);
    throw e;
  } finally {
    withdraw.abort();
  }
  await tab.restore().catch(() => {});
}
