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

Verify real-browser extension upgrades from the upstream base (`e88ef65`) to the
working tree across `de`, `it-CH`, `it` and `en` UI locales with Playwright Chromium.

```sh
npm --prefix tests/e2e install
node tests/e2e/upgrade-locale.mjs
```

Each scenario compares the rendered text of the nine popup buttons with the
catalog of the locale Chrome resolves (`en` for `de`, `it` for `it-CH`). In
Italian each label must also differ from the English string wherever the two
catalogs differ, so a button that lost its translation binding fails even when
the catalog is valid. The popup labels must contain no forced line breaks.
T-013 rewords the Italian popup, so the labels of the base Italian popup are
only printed as evidence of what the upgrade changed.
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
transitions and animations. The component check verifies `--dur-enter` and
`--enter-stagger` as resolved token values. The popup check verifies the popup
entrance motion that uses them.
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

- They cover the synthetic page `tests/components.html`. The popup has its own
  browser check and screenshots for density review.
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
It compares the dimensions and decoded RGBA pixels of 36 full-page screenshot
pairs, each showing a page in its initial state after loading. The matrix covers
Options, Blocked, Delayed, Password, Lockdown, Override, Statistics,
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

T-013 redesigns the popup with the token stylesheet under ADR 0004, so its
pixels no longer match the baseline and it is the only page removed from the
comparison. The working-tree run still opens the popup in every scenario. It
waits for `lb-ui.css` and for the stored theme to be read and applied, because
the popup has no theme link, then checks `data-theme`, the settled state and
that Light differs from Dark and Automatic light from Automatic dark. The popup
check below covers the new composition.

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

### Popup

The popup loads `lb-ui.css` and `popup.css`, without jQuery UI or a theme link,
and applies the stored theme through `applyTheme`. It is 340 px wide and keeps
the nine action IDs and handlers. Three cards on the page background group the
actions: Options (the primary button), Lockdown, Override and Statistics; Add
sites and Cancel Override; and the two actions on the active tab, Reset rollover
time and Discard remaining time. A line in the third card explains that both
act on the set that will block the active tab first, even with no time limit or
on allowed sites when the count-allowed option (`countAllowed`) is enabled, and
both buttons reference it with `aria-describedby`. The engine selects that set
as the one with the fewest seconds left before blocking the tab. While a page
is temporarily allowed after a delay or a password, the set of that allowance
replaces any lower-numbered set, but a higher-numbered set with fewer seconds
left still wins (`background.js`, `secsLeftSet`). On the extension's own block pages the engine exits early and
does not recompute that set, so what the two actions do there is not verified.
Online support is a
text command below the cards and opens the fork repository until the definitive
links (D12, T-070). The cards use a
12 px inset and the buttons 6 px × 16 px padding, so every label fits on one
line in English and Italian.

UI-28 keeps only the short card shadow. In Light it is the short layer of
`--elev-raised`. Dark has no short layer, so the popup uses
`0 2px 4px rgba(0,0,0,.6)`, the color of the dark long shadow, without the
highlight line. This is a provisional choice for user review. The screenshots
named `*-dark-*-alternative.png` show the alternative, the highlight line
without a shadow, injected as test CSS only.

Run with Playwright Chromium (the browser check does not use `playwright-cli`):

```sh
node tests/e2e/popup.mjs
node tests/e2e/popup.mjs --self-test
```

The check copies the working tree into a temporary extension and runs it in
English and Italian. It verifies that the nine actions are visible buttons
with the catalog labels and accessible names, the group names, the
accessible description of the two active-tab actions, the stylesheets and the
absence of a logo or visible original name. It checks computed token styles,
the card surface and short shadow, and the entrance timing in Light, Dark and
Automatic with both system schemes. Under `prefers-reduced-motion: reduce`
every element and its `::before`, `::after` and `::backdrop` must have zero
transition and animation timings. The keyboard test runs in both languages and
both forced Light and Dark themes, checking that Tab follows the visual order,
every control shows the 3 px focus ring with a 2 px offset, Shift+Tab returns
in reverse order, and Enter and Space activate each action. Visible contrast
uses the shared PNG sampler in Light and Dark at 1× and 2× for text, borders
and focus rings in 26 captures per theme, language and scale: the rest state,
plain hover without focus on the eight buttons, keyboard focus on each of the
nine actions, and hover with focus on the eight buttons (Online support has no
hover style). The real action popup, opened with `chrome.action.openPopup()`,
must be 340 px wide and at most 600 px tall without scrolling, with the
active-tab note on at most two lines.

The behavior tests run in both English and Italian. They replace the tab, window
and message APIs in a popup tab to record the calls of every action when the
tab query finds no page, finds one or fails across forced Light, Automatic and
forced Dark themes. They then click each action in the real popup with the real
worker in both Automatic and forced Dark themes (verifying `data-theme="dark"`
in the real popup before clicking). Before each effect seed, the fixture moves
the test tab to a neutral `/free` page and waits for the worker to update it so
ticks cannot race the seed, and if within 2 minutes of an hour or day period
boundary it waits until after the boundary before seeding. Page actions open a
new tab or focus the existing one. Cancel Override sets `oret` to 0. Reset
rollover time clears the current rollover, and Discard remaining time uses up
the period and clears both rollovers, of the time-limited group on the active
tab. Both leave every group unchanged when no set is selected for the tab. In
addition, the active-tab scenarios cover a time-period-only group (no time
limit, where rollover is already zero and the engine zeroes it during normal
counting, so the proof of Discard is the reduction of used time in the period
alongside zeroed rollovers) and a count-allowed group on an allowed exception
site (where Discard uses up the period and clears both rollovers while
reloading the allowed site still loads the fixture page rather than
`blocked.html`). Each action closes the popup, and Online support opens the
fork repository. Except for that address, the recorded calls and the effects
must equal those of the base popup at `e88ef65`. The run also fails on console
errors and CSP violations in the popup, and on requests outside the extension,
the loopback fixture and the support address.

The active-tab effect checks still do not cover multiple groups matching the
active tab simultaneously or a page temporarily allowed after a delay. In those
cases the engine's `secsLeftSet` in `background.js`, frozen by ADR 0002, chooses
the group, and this check does not verify that choice.

`--self-test` checks that the assertions detect a missing ID, a lost
translation binding, the discard action sending the reset message (in Automatic
and forced Dark, in Automatic for the time-period-only and count-allowed
scenarios, and in the forced Light recordings),
reloading the count-allowed site with the exception removed and the correct
`discard-time` message redirecting to `blocked.html`, the old support address, a
low-contrast label, a low-contrast `:hover:not(:focus-visible)` border caught
only by plain hover, a transition and an entrance animation under reduced
motion, a positive `tabindex`, a removed focus ring, Space activation blocked on
`#discardTime` only in `data-theme="dark"` caught only by the forced Dark
keyboard check, a removed `aria-describedby`, a theme link, visible original
branding, a popup wider than 340 px or taller than 600 px, an active-tab note
longer than two lines, and an inline-script
CSP violation. Each expected detection must come from the result and the issue
that the defect targets, not from another assertion that fails at the same time. Injected
defects are not saved as state captures or contrast measurements, so both
commands measure the same pairs of the real build. Both commands print a
temporary folder with screenshots named `<lang>-<theme>-<scale>x.png`, the
dark alternatives, the state captures, the recorded behavior and the contrast
measurements.

Limits: in Light, the border and focus ring measurements on hover with focus
fall below their unshadowed references because the hover shadow darkens the
card; the run reports them and they still meet 3:1. Screenshots render the
popup document in a 340 px tab, not the browser frame around the popup.
Keyboard and contrast tests run in a tab;
the real popup is checked for size, theme and effects only. Screen readers,
forced colors, other operating systems and fonts, and a packaged `.crx`
require separate checks.

## Legacy localized block URLs

Saved or imported `blockURL<N>` values matching the exact legacy internal form `^\/?(?:\w+\/)?((?:blocked|delayed|password)\.html\?\$S&\$U)$` (for example `it/blocked.html?$S&$U`, `/pt_BR/password.html?$S&$U`, or `/delayed.html?$S&$U`) are normalized to `<page>.html?$S&$U` by `normalizeLegacyBlockURL()` in `common.js` (called from `getLocalizedURL()` at runtime and when loading or importing options in `options.js`).

Absolute `chrome-extension://<id>/<lang>/...` URLs and all other variants (extra query parameters, fragments, different casing, nested path segments, or other filenames) are left byte-identical by the normalization helper and remain unsupported. Relative variants still pass through `getLocalizedURL()`, which prefixes the root locale path `/`.

Updating `common.js:getLocalizedURL()` with this helper is the authorized surgical exception to the frozen blocking engine.

