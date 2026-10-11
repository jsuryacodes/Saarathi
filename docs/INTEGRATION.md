# Integrating the Saarathi website with the extension

For the website (`apps/web`) teammate. You don't need to know how the extension works inside. You send it a structured **intent** ("search Amazon for smartphones under ₹50,000"), it streams **progress** you can speak, sometimes asks a **question** you relay to the user, and finishes with a **result** (or an **error**) you turn into speech.

The extension never speaks or listens. Everything the user hears comes from the website.

## 1. Run the extension

```sh
pnpm install
pnpm build
```

1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, pick `apps/extension/.output/chrome-mv3`.
2. Run the website on `http://localhost:<any port>` or `http://127.0.0.1:<any port>`. Those are the only origins the extension talks to (see `WEB_APP_MATCHES` in `apps/extension/src/config.ts`; the production origin goes there too).
3. After rebuilding or reloading the extension, **reload the website tab** too.

To try things without the website: `pnpm --filter @saarathi/test-console dev` and open http://localhost:5174.

## 2. Add the client

In `apps/web/package.json`:

```json
"dependencies": { "@saarathi/extension-client": "workspace:*" }
```

then `pnpm install` from the repo root. The package ships TypeScript source; Vite handles it as-is. (On Next.js, add it to `transpilePackages`.) All protocol types (`Item`, `SearchResult`, `NeedsUserPayload`, …) are re-exported from it.

## 3. Use it

### React

```tsx
import type { SaarathiTaskError } from '@saarathi/extension-client';
import { useSaarathi } from '@saarathi/extension-client/react';

function Assistant() {
  const { installed, connected, busy, startTask } = useSaarathi({ app: 'web', appVersion: '0.1.0' });
  // installed: undefined while checking, then true/false

  async function findPhones() {
    const task = startTask({ name: 'search_product', query: 'smartphone', maxPrice: 50000 });
    task.on('progress', (p) => speak(p.message));
    task.on('needs_user', async (q) => {
      const yes = await askYesNo(q.prompt); // your voice yes/no
      task.respond(q.requestId, { confirmed: yes });
    });
    try {
      const result = await task.done;
      speak(result.summary);
      if (result.intent === 'search_product') remember(result.data.items); // typed per intent
    } catch (e) {
      speak((e as SaarathiTaskError).message); // or map e.code with the table below
    }
  }
}
```

### Without React

```ts
import { createSaarathiClient } from '@saarathi/extension-client';

const client = createSaarathiClient({ app: 'web' });
if (!(await client.isInstalled())) speak("I can't find the Saarathi extension. Please install it.");
client.onStatus((s) => s.connected || speak('Saarathi was updated. Please reload the page.'));

const task = client.startTask({ name: 'get_product_details', asin: 'B0CHX1W1XY' });
task.on('progress', (p) => speak(p.message));
const result = await task.done; // resolves on task.result, rejects with SaarathiTaskError
task.cancel(); // any time; ends with code CANCELLED
```

Create **one** client per page (`useSaarathi` shares one for you).

### Intents

Full reference: [`docs/PROTOCOL.md`](PROTOCOL.md).

| User says                              | Intent                                                                                  |
| -------------------------------------- | --------------------------------------------------------------------------------------- |
| "a good phone under 50,000"            | `{ name: "search_product", query: "smartphone", maxPrice: 50000 }`                      |
| "earphones under 2k, at least 4 stars" | `{ name: "search_product", query: "wireless earphones", maxPrice: 2000, minRating: 4 }` |
| "cheapest first" / "best rated"        | add `sort: "price_low_high"` / `"rating"`                                               |
| "only Samsung"                         | add `brand: "Samsung"`                                                                  |
| "tell me more about the second one"    | `{ name: "get_product_details", asin: items[1].asin }`                                  |
| "add the second one to my cart"        | `{ name: "add_to_cart", asin: items[1].asin, quantity: 1 }`                             |
| "what do buyers say about it?"         | `{ name: "get_reviews", asin }`                                                         |
| "show me something like this"          | `{ name: "get_similar", asin }` (its `items` become the new "first, second …")          |
| "remove it from my cart"               | `{ name: "remove_from_cart", asin }` (asks first, like add to cart)                     |

Prices are in **rupees**. Keep the last `items` list around so "the second one" can be resolved to an ASIN. `limit` (default 5, max 10) controls how many items come back.

There is no buy or checkout intent, by design: Saarathi never places orders.

**Add to cart** always asks first: you get a `needs_user` of kind `confirm_action` ("Add Samsung Galaxy M07 Mobile, 4 GB, 64 GB, ₹11,999, quantity 1, to your Amazon cart?"). Only `{ confirmed: true }` adds it; anything else (or 60 s of silence) adds nothing. The result's `data.cartCount` is the cart badge afterwards. Quantities above 1 may be added one at a time (some offers have no quantity dropdown), so expect a progress line per unit.

## 4. Voice behaviour

- **Speak progress.** `progress.message` is short and speakable ("Searching Amazon."). The extension sends one at every stage change and, during slow stages, `"Still working on it."` every ~4 s, so the user never sits in silence. If a new progress arrives while you're still speaking the last one, skip to the newest rather than queueing.
- **Changing their mind is normal.** Just call `startTask` again: the extension cancels the running task (it ends with `CANCELLED`, reason `superseded`; stay quiet about that one) and starts the new one.
- **"Stop" / "cancel"** → `task.cancel()`.
- **Read results briefly.** Speak `result.summary` first. It ends with an offer like "Want me to read all five?". Then read `items[i].spokenTitle`, `price.display` and `reasons` on request.
- `result.status`: `ok`, `partial` (something degraded, e.g. page 2 failed, but there are results: speak normally), or `empty` (nothing matched: the summary says why and suggests what to change).

### Questions (`needs_user`)

The task pauses until you answer with `task.respond(q.requestId, …)` or `q.timeoutMs` runs out (→ `USER_TIMEOUT`).

| `kind`           | What to say                                                                                                                   | How to answer                                                                                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `confirm_action` | Read `q.prompt` ("Add Samsung Galaxy S23 FE, ₹47,999, quantity 1, to your Amazon cart?") and wait for a clear yes/no.         | `{ confirmed: true }` / `{ confirmed: false }`                                                                                          |
| `login_required` | Read `q.prompt` ("Amazon wants you to sign in. I've opened the Amazon tab for you. I'll carry on once you're signed in.")     | Nothing: the task resumes by itself and focus comes back to your tab. If the user says they don't want to, send `{ confirmed: false }`. |
| `captcha`        | Read `q.prompt` ("Amazon is showing a security check. I've opened the Amazon tab. A sighted helper may need to complete it.") | Same as above.                                                                                                                          |
| `otp`            | Read `q.prompt` ("Amazon sent you a one-time code. Please type it into the Amazon tab I've opened.")                          | Same as above.                                                                                                                          |
| `choose`         | Read `q.prompt` and `q.options`.                                                                                              | `{ value: <one of q.options> }`                                                                                                         |

Only ever send `confirmed: true` after the user clearly said yes to that exact prompt.

## 5. What to say for errors

`task.done` rejects with a `SaarathiTaskError` with `code`, `message` (speakable), `retryable` and `stage`. Suggested speech:

| `code`                  | Say                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------- |
| `CANCELLED`             | "Okay, stopped." (Say nothing if `message` is `superseded`: a new task replaced it.)                          |
| `TIMEOUT`               | "Amazon is taking too long. Want me to try again?"                                                            |
| `NAVIGATION_FAILED`     | "I couldn't open Amazon. Please check your internet connection."                                              |
| `PARSE_FAILED`          | "I opened Amazon but couldn't read the page. Want me to try again?"                                           |
| `NO_RESULTS`            | "Amazon found nothing for that. Want to try different words?"                                                 |
| `LOGIN_REQUIRED`        | "Amazon wants you to sign in. I've opened the Amazon tab for you."                                            |
| `CAPTCHA`               | "Amazon is showing a security check I can't solve. A sighted helper may need to."                             |
| `PRODUCT_UNAVAILABLE`   | "That product is out of stock or unavailable right now."                                                      |
| `CART_FAILED`           | "I couldn't confirm it was added to your cart. Please check the cart."                                        |
| `BLOCKED_ACTION`        | "I stopped because that would have gone to checkout. I never place orders."                                   |
| `USER_TIMEOUT`          | "I didn't hear an answer, so I've stopped. Just ask again when you're ready."                                 |
| `USER_DECLINED`         | "Okay, I won't add it."                                                                                       |
| `BAD_REQUEST`           | "Sorry, I got confused. Could you say that again?" (A bug on our side: log it.)                               |
| `UNSUPPORTED_INTENT`    | "I can't do that yet."                                                                                        |
| `INTERNAL`              | "Something went wrong. Let's try that again."                                                                 |
| `EXTENSION_UNAVAILABLE` | "I can't reach the Saarathi extension. Please check it's installed, then reload the page." (client-side only) |

When `retryable` is true, offering "Want me to try again?" is reasonable.

## 6. Connection status

| Situation                                      | Say                                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `installed === false`                          | "To shop on Amazon I need the Saarathi Chrome extension. Please install it."                     |
| `onStatus` → `connected: false`                | "Saarathi was updated. Please reload the page." Running tasks fail with `EXTENSION_UNAVAILABLE`. |
| `busy: true` when the user asks for a new task | Fine: starting a new task replaces the old one.                                                  |

## 7. Debugging

- The extension's toolbar popup shows whether the website is connected, the running task and stage, and the last error. **Stop Saarathi** cancels the running task (your `task.done` rejects with `CANCELLED`). **Copy debug log** copies the last 500 log entries.
- The test console (http://localhost:5174) shows every event with its raw JSON.
- Extension logs: `chrome://extensions` → Saarathi → **service worker** → Console. Lines start with `[Saarathi]`.
- Website-side warnings from the client start with `[Saarathi client]`.

Security note: any page on an allowlisted origin can drive the extension, which matters most for `localhost`. The extension still never checks out or pays, and the cart needs an explicit `confirmed: true`.
