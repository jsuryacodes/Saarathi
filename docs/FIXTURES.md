# Amazon test fixtures

Parser tests run against saved Amazon.in pages in `apps/extension/src/adapters/amazon/__fixtures__/`. Tests load them with `loadFixture(name)` in a happy-dom environment that never fetches scripts, styles or frames (see `vitest.config.ts`).

| Fixture                            | Source                                                        | Used for                                       |
| ---------------------------------- | ------------------------------------------------------------- | ---------------------------------------------- |
| `search-smartphone-under-50k.html` | real, `curl` of `/s?k=smartphone&rh=p_36:-5000000` (Oct 2026) | card parsing, sponsored, price filter          |
| `search-iphone-15.html`            | real, `/s?k=iphone+15`                                        | brand shown on its own line, no price          |
| `search-no-results.html`           | real, nonsense query                                          | no-results detection                           |
| `captcha.html`                     | real, `/errors/validateCaptcha` ("Continue shopping" check)   | CAPTCHA detection                              |
| `signin.html`                      | real, `/ap/signin` (redirects to `/ax/claim`)                 | sign-in detection                              |
| `product-reviews-earbuds.html`     | real, `/dp/B0GXBCTQV4` logged out (Oct 2026)                  | reviews, "Customers say" + topics, breadcrumbs |
| `product-reviews-phone.html`       | real, `/dp/B0G3TFPN94` logged out (Oct 2026)                  | reviews in another category, breadcrumbs       |

All were captured logged out (curl with a desktop Chrome User-Agent, or a throwaway Playwright profile for the cart pages), then trimmed with `scripts/trim-fixture.mjs`, which also replaces session/order ids (`123-1234567-1234567`) with zeros.

## Adding or refreshing a fixture

Amazon changes its markup. When a parser breaks on a live page:

1. Get the page HTML: `curl -sL --compressed -A "<desktop Chrome UA>" -H 'Accept-Language: en-IN' '<url>' -o raw.html`, or (from PR #8) the popup's **Save page snapshot** button on the live tab.
2. Trim it: `node apps/extension/scripts/trim-fixture.mjs raw.html apps/extension/src/adapters/amazon/__fixtures__/<name>.html`
3. **Scrub personal data by hand** if the page came from a signed-in browser: search the file for your name ("Hello, …"), delivery address / PIN code, email, phone, order or cart details. The trim script only redacts session tokens.
4. Fix `selectors.ts` (add a fallback rather than replacing the old selector), and add or update a test.

Trimmed fixtures have no `<script>` tags, but live pages do, sometimes _inside_ the elements we read (e.g. JSON in `#availability`). The `text()` helper in `dom.ts` ignores script/style contents; keep a small inline-script case in the tests when touching it.
