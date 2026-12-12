# Development Setup

- **Upstream base**: `proginosko/LeechBlockNG-chrome` (`master`, v1.8)
- **Base commit**: `e88ef65427ade4f7b14703325500c0ede975ca1b`
- **jQuery UI**: `1.14.2` (bundled jQuery `3.7.1`), installed in `jquery-ui/` (ignored by Git via `.gitignore`)

## Load Unpacked in Chrome

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select this directory

## Automated Checks

Run the inventory, locale, theme-wiring and `lb-ui.css` token checks
(static contrast, rules and pure functions; no browser) with:

```sh
node --test tests/*.test.mjs
```

### End-to-end upgrade check

To verify real-browser extension upgrades from the upstream base (`e88ef65`) to `HEAD` across `de`, `it-CH`, `it`, and `en` UI locales (requires Playwright Chromium):

```sh
npm --prefix tests/e2e install
node tests/e2e/upgrade-locale.mjs
```

The Italian scenarios compare all nine popup button labels with the Italian popup
loaded from the base commit. The check reads rendered text, including normalized
line breaks, so a missing translation binding fails even when the catalog is valid.
The unpacked-extension test clears the service worker script cache between builds.
The first block after a packaged `.crx` update with that cache intact requires a manual check.

### Visual token checks

With the same Playwright Chromium installation, run the T-010 component page
against the working tree:

```sh
node tests/e2e/tokens-visual.mjs
node tests/e2e/tokens-visual.mjs --self-test
```

The verifier checks computed styles against the approved T-010 literals in
both forced themes and in Automatic with both system color schemes. Pixel
contrast of the visible components and required token pairs is measured only
in the forced Light and Dark themes, at 1x and 2x; Automatic is checked through
computed styles at 1x only. At 1x it also checks the section open and close
timing (`--dur-section`) and that `prefers-reduced-motion: reduce` removes
transitions and animations. `--dur-enter` and `--enter-stagger` are checked
only as resolved token values, because no page renders an entrance animation yet.
The second command checks that the same assertions catch injected defects,
including a snapping section height, a painted section background, an information
graphic on the dark card highlight, and a real CSP violation.
Both commands print the temporary folder with Chromium screenshots and the
contrast measurements, including each token pair and its reference value.
To explore the component page in an unpacked extension, open
`chrome-extension://<id>/tests/components.html?theme=light` and use `dark` or
`auto` to change the theme. Add `&layers=glow-over-grain` for the manual
background-layer comparison (the sheet keeps grain over glow, chosen by the
user on 2026-12-12).

Limits of these checks:

- They cover only the synthetic page `tests/components.html`. No product page
  loads `lb-ui.css` yet, so real surfaces and page density are not checked here.
- They run in headless Playwright Chromium with an sRGB color profile and no
  font hinting, on one operating system. Forced colors (high contrast mode),
  other system fonts, physical monitors, screen readers, full keyboard use and
  grain performance on slow machines are not verified.
- `lb-ui.css` uses `@starting-style` and `allow-discrete` (Chrome 117),
  `light-dark()` (Chrome 123), `interpolate-size` (Chrome 129) and
  `::details-content` (Chrome 131). `manifest.json` does not set
  `minimum_chrome_version`; choosing the minimum version is deferred to T-074.
  On older Chrome versions the unsupported declarations are ignored: sections
  open without the transition, and hover borders that use `light-dark()` keep
  the base rule's color, which was not measured against the 3:1 threshold.
  `tokens-visual.mjs` needs a Chromium that supports all of them.

### Theme compatibility checks

Use the Playwright Chromium installation above, `playwright-cli` on PATH,
and OpenSSL 1.1.1 or later. On Windows the check can also use OpenSSL bundled
with Git for Windows.

```sh
node tests/e2e/theme-compat.mjs
node tests/e2e/theme-compat.mjs --self-test
```

The check launches the working tree and a Git archive of
`a50b5ed80a8f5155f92e17ea705c383c6643fd0c` in separate temporary Chromium profiles.
It compares the dimensions and decoded RGBA pixels of 40 full-page screenshot
pairs, each showing a page in its initial state after loading. The matrix covers
Options, Popup, Blocked, Delayed, Password, Lockdown, Override, Statistics,
Add Sites and Diagnostics in Light, Dark and Automatic with both system color
schemes. Forced themes use the opposite system scheme. Both builds use the same
English locale, UTC time zone, jQuery UI files, 1240 × 1000 viewport and
1× scale, with the page clock paused at a fixed time. The check waits for the
page and theme stylesheet, uses fixed fixture settings and time data, and
captures the delayed page at 42 seconds. Options fades its form in with
jQuery UI, so the check advances the Options clock by one second in both builds
before the capture. Before each capture, the element the check waits for (such
as `#form` or `#statsTable`) and its ancestors must have a computed opacity of 1,
and pages that load jQuery must have no jQuery animation running. The check also
verifies that `common.js`, `content.js`, `content.css`, `fonts.css` and every
file the archive holds under `fonts/` and `themes/` are byte-identical in the
working tree.

The working-tree checks exercise saved theme values from local and sync storage,
the real text file and `chrome.storage.sync` import controls, the notice inside `#alertImportSuccess`
while saved options still hold their old values, and the explicit save and
reload. They also check the stylesheet link and `data-theme` through the page
entry points and when selecting Automatic after Dark. The OpenSSL certificate
serves an HTTPS fixture bound to loopback. Two host tabs render the real timer
and warning on light and dark backgrounds, with a 4.5:1 minimum measured text
contrast. Two separate rules check the computed display and visibility of the
block-page logo. The extension also performs a real redirect to a local
`lb-custom` page, where the check verifies the host theme and rendered stylesheet
alongside the updated block data and applied custom CSS.

`--self-test` repeats the checks and verifies that the assertions detect these
changes: recolored text inside the compared element of each working-tree
screenshot, with the element box and page size unchanged; a blank menu; a stale
theme attribute; missing import notices; unreadable overlays; missing logo
rules; and altered theme, data or CSS on the external block page. A recolored
screenshot that matches either build fails, so a hidden or transparent element
cannot pass. The changes alter only the page DOM, never extension storage.
Screenshot and overlay changes happen in separate tabs that the check then
closes. The other changes happen in the main tab and remain until its next
navigation or the end of the session. Both commands close their named CLI
sessions and print the temporary evidence directory containing the PNGs and CLI
results.

The screenshot comparison covers only each page's initial state in Chromium on
the system running the check, and the overlay checks cover the two fixture host
styles. Other tabs, dialogs and states after interaction, assistive technology,
other operating systems, browser chrome and signed-in Chrome Sync require
separate verification.

## Legacy localized block URLs

Saved or imported `blockURL<N>` values matching the exact legacy internal form `^\/?(?:\w+\/)?((?:blocked|delayed|password)\.html\?\$S&\$U)$` (for example `it/blocked.html?$S&$U`, `/pt_BR/password.html?$S&$U`, or `/delayed.html?$S&$U`) are normalized to `<page>.html?$S&$U` by `normalizeLegacyBlockURL()` in `common.js` (called from `getLocalizedURL()` at runtime and when loading or importing options in `options.js`).

Absolute `chrome-extension://<id>/<lang>/...` URLs and all other variants (extra query parameters, fragments, different casing, nested path segments, or other filenames) are left byte-identical by the normalization helper and remain unsupported. Relative variants still pass through `getLocalizedURL()`, which prefixes the root locale path `/`.

Updating `common.js:getLocalizedURL()` with this helper is the authorized surgical exception to the frozen blocking engine.

