# Development Setup

- **Upstream base**: `proginosko/LeechBlockNG-chrome` (`master`, v1.8)
- **Base commit**: `e88ef65427ade4f7b14703325500c0ede975ca1b`
- **jQuery UI**: `1.14.2` (bundled jQuery `3.7.1`), installed in `jquery-ui/` (ignored by Git via `.gitignore`)

## Load Unpacked in Chrome

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select this directory

## Package the extension

Install the full jQuery UI distribution listed above, keeping its
`LICENSE.txt` and `AUTHORS.txt` in `jquery-ui/`. Use Node.js 22.2 or later.

```sh
node tools/package.mjs
```

For version `1.8`, this creates `dist/leechblock-1.8/` with three deliverables.

- `extension/` is the directory to load unpacked.
- `leechblock.zip` is the Chrome Web Store upload. Its root contains `manifest.json`.
- `files.json` records each included path, size and SHA-256, along with the source,
  extension and library versions, and the reasons for shipping licenses and notices.

Use `--out <new-directory>` to choose another output location. Use a fresh
directory under `dist/` or outside the checkout for each build. Existing output
paths are refused. A working-tree build copies source bytes as checked out.
Sorted ZIP paths and fixed timestamps make the ZIP and inventory
byte-reproducible for the same inputs and checkout line-ending convention.
LF and CRLF checkouts can produce different hashes. `--version <x.y.z>`
rewrites the packaged `manifest.json` with the original line-ending convention.
Each version component must be a decimal integer from 0 to 65535 without leading
zeros, and at least one component must be nonzero.

The policy in `tools/package-policy.mjs` lists shipped paths and exclusions.
Packaging reports unclassified files even when Git ignores them. It skips Git
metadata, GitHub metadata, development dependencies, tests, packaging tools and
the output directory because they serve local development and repository
maintenance. The package excludes the unused jQuery UI demo and alternate builds,
unused original graphics and dormant Open Sans files. It retains the required
original icons and logo. The packager reads the pinned jQuery and jQuery UI
versions from their shipped headers and requires the accompanying notices.

The resource check follows manifest entry points, HTML `src` and `href`,
CSS `url()` and `@import`, and static JavaScript path literals. An included
file must be reachable from an entry point or have a documented reason to ship.
The check models the known theme paths and Chrome's locale catalog loading.
It recognizes the file and URL forms used here. If new code computes resource
paths at runtime, extend the check and exercise that code in Chromium.

### Historical package for CP-5

```sh
node tools/package.mjs --ref e88ef65 --version 1.7.9
```

`--ref` reads a Git archive into a temporary directory. It converts archived
text files to the line endings of the working-tree `manifest.json` (the first
newline, or LF for a single-line manifest) and copies binary assets and the local
jQuery UI distribution byte-for-byte. It requires Git and `tar`. The output is labeled
`archive-<short-commit>-<version>` and records the full commit hash. Refs without
T-011 retain their known locale catalogs, four localized HTML pages per
non-root `localePath` and the old page icon. Refs without T-012 allow the legacy
page stylesheet and Open Sans files with their license. Keep both changes in the local
Git history so the script can determine which rules apply. Resource, version,
notice, unknown-path and reachability checks still apply to the historical files.
The working-tree build accepts only English and Italian catalogs with root paths
and rejects localized HTML copies.

### Signed CRX for CP-5

```sh
npm --prefix tests/e2e install
npm --prefix tests/e2e exec -- playwright install chromium
node tools/package.mjs --ref e88ef65 --version 1.7.9 --out dist/cp5-before --crx --key /path/outside/repo/cp5.pem
node tools/package.mjs --out dist/cp5-after --crx --key /path/outside/repo/cp5.pem
```

Use the same external `.pem` for both builds so Chromium derives the same
extension ID. `--key` also enables CRX output by itself. Use
`--chrome <path-to-chromium>` to select another executable. The signed file is
`leechblock.crx` next to the ZIP.

To create a key, copy an unpacked package to a directory outside the repository
and run Chromium with `--pack-extension=<external-copy-directory>` and no key.
Chromium writes the new `.pem` and `.crx` next to that external copy. Keep the
key outside the repository and pass its path to the script for subsequent
packages. The script requires the supplied key and runs signing in a temporary
directory outside the repository.

### Packaged browser checks

Set `LEECHBLOCK_EXTENSION_DIR` to the package's `extension/` directory, then run
the checks below with the Playwright Chromium setup. Baseline comparisons still
use their existing archived source. The page smoke check opens Options,
Statistics, Add Sites and Diagnostics and checks for successful initialization,
browser and service worker errors, and failed resources. The self-test verifies
detection of a missing theme, a console error, a missing image and an uncaught
service worker exception.

```sh
node tests/e2e/block-pages.mjs
node tests/e2e/popup.mjs
node tests/e2e/lockdown-override.mjs
node tests/e2e/outside-signals.mjs
node tests/e2e/packaged-pages.mjs
node tests/e2e/packaged-pages.mjs --self-test
```

CP-5 still covers the first block after a signed CRX update on desktop Chrome
with the service worker cache intact. T-074 covers the runtime matrix and
minimum Chrome version on the final package.

## Automated Checks

Run the packaging checks in `tests/packaging.test.mjs`, the inventory, locale,
theme-wiring and `lb-ui.css` token checks (static contrast, rules and pure
functions; no browser) with:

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
`--enter-stagger` as resolved token values. The block pages use them for entry
motion, and the popup check verifies the popup entrance motion that uses them.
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

- They cover the synthetic page `tests/components.html`. The block pages, the
  popup and the Lockdown and Override pages have their own browser checks and
  screenshots for density review.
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
It compares the dimensions and decoded RGBA pixels of 16 full-page screenshot
pairs, each showing a page in its initial state after loading. The matrix covers
Options, Statistics, Add Sites and Diagnostics in Light, Dark and Automatic with both system color
schemes. Forced themes use the opposite system scheme. Both builds use the same
English locale, UTC time zone, jQuery UI files, 1240 × 1000 viewport and
1× scale, with the page clock paused at a fixed time. The check waits for the
page and theme stylesheet and uses fixed fixture settings and time data.
Options fades its form in with
jQuery UI, so the check advances the Options clock by one second in both builds
before the capture. Before each capture, the element the check waits for (such
as `#form` or `#statsTable`) and its ancestors must have a computed opacity of 1,
and pages that load jQuery must have no jQuery animation running. The check also
verifies that `common.js`, `fonts.css` and every file the archive holds under
`fonts/` and `themes/` are byte-identical in the working tree. T-015 changes
`content.js` and `content.css`, so the outside-signals checks below cover them
instead.

T-012 redesigns Blocked, Delayed and Password with the token stylesheet under
ADR 0004. The block-page check below covers the new composition and interactions,
including the initial delay of 42 seconds. The theme compatibility check still
checks the block-page logo rules and the external `lb-custom` page.

T-013 redesigns the popup with the token stylesheet under ADR 0004, so its
pixels no longer match the baseline and it leaves the comparison too. The
working-tree run still opens the popup in every scenario. It
waits for `lb-ui.css` and for the stored theme to be read and applied, because
the popup has no theme link, then checks `data-theme`, the settled state and
that Light differs from Dark and Automatic light from Automatic dark. The popup
check below covers the new composition.

T-014 moves Lockdown and Override to the token stylesheet under ADR 0004.
Their pages leave the pixel-identity matrix and join the working-tree checks
for loading, settled state and distinct themes. The confirmation-page checks
below cover their new composition and interactions.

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

### Block, delay and password pages

The internal pages load `lb-ui.css` and `block.css`. Their compatibility IDs
and custom CSS hook are shared with the existing block script. Blocked and
Password show an explicit message when the worker provides no unblock time.
Delayed shows its countdown and the group's scheduled unblock time when
available. When losing focus interrupts the countdown, the page displays the
reason and offers to restart the full wait. Restart reloads the same delay
page, which asks the worker for the current block settings before starting a
new countdown. Delayed also ends with a secondary, text-only «Close this tab»
command (T-104). It stops the countdown and any automatic retry, then sends the
existing `close` message, so the worker removes the tab without granting access
or changing time data.
Known boundary, accepted for T-104: Close cannot recall a `delayed` message the
page already sent when the countdown reached zero. If both arrive while the
worker is busy, it grants the access the completed wait earned and may start
loading the site before it removes the tab.
It works the same during an interruption, never receives initial focus and
follows the link and restart control in the Tab order. Blocked and Password do
not have it, and external custom delay pages (`lb-custom`) get no close handler
even when they contain an element with the same ID. An incorrect password
clears the field and displays an error until the user edits it. Tag-level custom display styles leave elements with
the `hidden` attribute hidden. Custom styles can still set the display of the
logo by either compatibility ID or the `.logo` class.

Run both commands with Playwright Chromium and `playwright-cli` on PATH.

```sh
node tests/e2e/block-pages.mjs
node tests/e2e/block-pages.mjs --self-test
```

The working-tree extension blocks a loopback fixture in English and Italian.
The check exercises saved rules with and without optional content, custom
styles on the legacy IDs and classes, focus loss and restart, password
rejection and acceptance, and the completed navigations. It records the
first rendered countdown value to verify the initial 42-second display.
The restart tests use real time, observe the full count and its first decrement,
and measure from activation to navigation commit with a one-second tolerance.
One scenario raises the stored delay while the countdown is interrupted,
changes the focus setting and other block details, and verifies that the
keyword survives the reload. Another saves tag-level display rules and checks
that the restart control, optional unblock time and password error are hidden
in the appropriate states. The close-command scenarios close a delay tab opened
from a link on a fixture page (the opener stays), one opened as a new tab with
a 3-second delay and Enter, and an interrupted one with Space. A listener added
to the worker records the runtime messages: each tab may send only `blocked`
and `close`, and the worker's in-memory `timedata2` must not change. A new tab
on the same address shows the delay page again. The check also verifies the
Tab order, the focus ring contrast of the command, that Enter and Space on the
loaded page do not close it, and that the command is absent from Blocked and
Password. Unit tests cover the block script on partial external
pages. The browser check also measures Light, Dark and Automatic styles with
both system schemes, horizontal overflow at 390, 768 and 1280 px, and reduced
motion on elements and their pseudo-elements. It collects console errors,
CSP violations and requests outside the fixture and extension.

Visible contrast uses the shared PNG sampler in Light and Dark at 1× and 2×.
It compares each rendered text run with its local background and samples the
straight segments of control borders and keyboard focus rings against adjacent
pixels, including hover shadows. Text and controls sit on the raised card or
on their own opaque component backgrounds, over the page's grain and glow.
The commands print a temporary folder with screenshots for reviewing density
and composition. The self-test makes the restart start an in-page countdown
with stale settings, and separately starts a second interval while the first
is still running. In each case the fixture opens before the elapsed-time
assertion allows it. It also checks that the assertions detect display and
specificity regressions, a missing ID, a support link, low-contrast text, a
transition under reduced motion and a hidden password error. For the close
command, it replaces the handler with one that sends `delayed` and with one
that starts a lockdown before closing, and makes the command take
initial focus; the matching assertions must fail. The timing check
detects departures beyond its one-second tolerance on the tested loopback
fixture. User visual review, assistive technology and other platforms require
separate checks.

### Lockdown and override confirmations

Lockdown shows the proposed end and selected block sets as the duration or
selection changes. A set with a later lockdown shows its existing end time.
To cancel a lockdown that has started, open Options and go to that block set.

Override shows its duration, end time, affected sets and remaining allowance
before activation. A preset duration still requires the Activate button after
any access check. The page records a passed access check in a script flag, so
the confirmation form cannot activate an override while the password or code
prompt is pending, even if the form is made visible. A held Enter key does not
repeat from the access prompt into Activate. The summary skips disabled sets
and lists sets whose active lockdown prevents override. An exception that ends
within the current minute shows seconds. The remaining allowance and the limit
notice use separate catalog sentences for zero, one and more overrides.
Override can suspend a minimum block, subject to the set’s override settings.
With post-activation confirmation enabled, Close or Escape dismisses the
success dialog and closes the tab. When the allowance is exhausted, the limit
notice closes the tab after acknowledgment.

Run both commands with Playwright Chromium and `playwright-cli` on PATH.

```sh
node tests/e2e/lockdown-override.mjs
node tests/e2e/lockdown-override.mjs --self-test
```

The test uses the real worker and storage in the unpacked extension. It checks
lockdown selections and retention, override entry and preset confirmation,
allowances with none, one and two remaining, limits of one and three reached,
access checks including a fixed code drawn as an image, cancellation and
loopback navigation. For password modes 1 and 9 and code modes 8 and 2, with
and without a preset duration, it reveals the confirmation form while the
prompt is pending and tries click, Enter and form submission. The worker must
receive no override and keep `oret` and `orlc`. It compares
runtime messages against the pre-redesign build for a single and multiple
lockdown sets, an entered override duration and a preset override duration.
The fixture freezes the wall clock in the page and worker for exact payload
and display comparisons.

The commands print a temporary folder with screenshots for English and
Italian in Light and Dark at 1× and 2× and a JSON file with pixel contrast
measurements. The visual check samples text, component borders and keyboard
focus rings, including hover and focus together. It also checks Automatic,
reduced motion, horizontal overflow at 360 and 1280 px, and browser errors,
CSP violations and external requests. The self-test injects a wrong payload,
an affected-set line that vanishes, a wrong remaining count, a single
remaining sentence for every count, an early preset activation, a bypassed
password check, an access flag that is already set, a page that ignores key
repeat, low-contrast text, a reduced-motion transition and a missing focus
ring. `tests/confirm-pages.test.mjs` loads `override.js` in a Node VM to check
the count sentences in both catalogs and that activation needs the access flag.
The results cover headless Chromium and
the fixture cases. Screen readers, forced colors, physical displays, packaged
installation and density review require separate checks.

### Texts and signals outside the pages

The warning before blocking, the action tooltip, and the context menu and
shortcut descriptions come from `_locales` in the interface language. The
engine passes the set name, or the set number when the set has no name, and the
catalog owns the sentence: "Sites in the “Social” block set will be blocked in
30 seconds." or "Sites in block set 2 will be blocked in 30 seconds."; in
Italian «I siti del gruppo di blocco «Social» saranno bloccati tra 30 secondi.»
or «I siti del gruppo di blocco 2 saranno bloccati tra 30 secondi.». Separate
catalog sentences cover one second and more seconds. Until T-070 chooses a name, the
tooltip uses a neutral description. In English it reads "Site blocking", or
"Site blocking — blocks in 00:12:34" while a block is counting down. In Italian
it reads «Blocco siti» or «Blocco siti — blocco tra 00:12:34». The time is the
engine's `formatTime()` output. `manifest.json` uses the text without the timer
as `default_title`, and the popup uses it as its `<title>`.

The ADR 0002 exception of 2026-12-14 allows only these engine changes:
`background.js` reads the warning and tooltip texts from the catalog without
changing when or to which tab it sends them, and `showAlert()` in `content.js`
reuses the existing text element, so a second warning in the same page shows
the new text instead of throwing. `tests/outside-signals.test.mjs` requires
each of the three regions to equal its approved text exactly, puts the original
regions back and compares the result with SHA-256 hashes of `background.js` and
`content.js` at `4dcbcc0`. Any other change to either file, inside or outside
the regions, fails; negative controls insert a statement inside each region and
change code outside them. The same file checks the catalog keys and
placeholders (a repeated placeholder fails), the Italian glossary terms in the
menu and command keys, the manifest and popup titles, the `content.css` rules
that must stay (class names, `z-index`, positions, fonts, `!important`
declarations and the print rule), the color pairs and the warning icon. Its CSS
parser keeps `;` and braces inside quotes and `url()`, takes the last value of a
property and fails on a property declared twice in one rule.

`content.css` is injected into every web page, which does not load `lb-ui.css`.
It uses literal T-010 palette values. The timer is white with `#14181d` text and
a 1px `#677280` border. The warning is `#fef5e4` with `#14181d` text, a 2px
`#a87a2b` border, no shadow next to the border, and an inline SVG warning sign
in `#7c4a03` that replaces the original logo. Both borders keep at least 3:1
against white and near-black pages. They do not reach it on mid-grey pages,
where no single color can. There is no animation. Every overlay element is a
`div` and sets its own margin, padding, border and `background` shorthand, so a
host rule such as `div { background-color: #121212; border: 3px solid red; }`
does not reach it. The container, the icon and the text have a transparent
background and no border, so the text and the sign sit on the warning
background.

Run with Playwright Chromium and `playwright-cli` on PATH:

```sh
node tests/e2e/outside-signals.mjs
node tests/e2e/outside-signals.mjs --self-test
```

The check loads the working tree in English and Italian at 1× and 2× and lets
the real worker warn a loopback page. It checks the warning for a named set and,
after the worker re-arms it in the same page, for an unnamed set. For the
one-second sentences it sets the tab's remaining seconds to 1 in the worker and
calls the engine's own `checkWarning()`, because waiting for a real one-second
warning would race the redirect. Those two warnings are the third and fourth in
the same page. The check compares the worker and an extension page: both must
resolve the same catalog messages and `@@ui_locale`. `getUILanguage()` is only
checked for the language: it returned `it` in the worker and `it-IT` in the
page under `--lang=it-IT`. It reads the default title, the popup title and the
localized command descriptions. It reads the per-tab title with
`chrome.action.getTitle()`. On a page without a block, a sentinel title must be
replaced by the engine. On a blocked page, the title must carry the same time as
the timer. It uses four host pages: white, `#121212`, and the same two pages
with a stylesheet that gives every `div` a background (`#f4f4f4` or
`#121212`), a text color, a 3px red border and 20px padding. On each page the
shared PNG sampler measures the timer and warning text against their own
backgrounds (at least 4.5:1). It also measures both borders against the host
page outside and their fill inside (at least 3:1), and the warning sign against
the surface right under it (at least 3:1). Border samples start 6px from the
timer's corners and 14px from the warning's, and the run fails when any edge
gets no sample; it also fails if the sampling loop in
`tests/e2e/lib/token-pixels.mjs` changes, because the sample count mirrors it.
On every page the container, icon and text must compute a transparent
background and no border, and on the restyled pages each overlay element must
compute the same box as on the plain page with the same scheme. Overlay
elements must have no transitions or animations, with and without reduced
motion. The run fails on console or page errors and on requests outside the
extension and the fixture.

`--self-test` must detect low-contrast timer and warning text, a hidden icon,
the original logo as icon, a dark background under the icon, a missing left or
right timer border and a missing left warning border, the original black
borders and white warning on the dark page, and the original warning shadow on
the white page. It writes wrong sentences into the visible warning (another
key, the set name where the number belongs, or the other language) and the same
check that accepts the engine's sentence must reject each of them. It also runs
two modified copies of the working tree. With `content.js` from `4dcbcc0`, the
first warning must appear and be dismissed, the second must not appear, and
every console error must be the `TypeError` thrown by `showAlert()` on the
engine's message. With `content.css` lacking the transparent backgrounds and
removed borders, the restyled dark page must fail the text and icon contrast
and the box check. The commands print a temporary folder with screenshots of
the four host pages per language and scale, of the restyled dark page without
the reset, and of the light page after the repeated warnings.

Limits: the check covers four host pages in headless Chromium. Host rules that
use `!important`, restyle fonts, or target other properties, such as `opacity`
or `filter`, can still change the overlay. The context menu has no read API, so
its titles are covered only by the static catalog check. Natural one-second
timing, screen readers (the warning has no live region), forced colors and the
browser frame around the action tooltip require separate checks.

## Legacy localized block URLs

Saved or imported `blockURL<N>` values matching the exact legacy internal form `^\/?(?:\w+\/)?((?:blocked|delayed|password)\.html\?\$S&\$U)$` (for example `it/blocked.html?$S&$U`, `/pt_BR/password.html?$S&$U`, or `/delayed.html?$S&$U`) are normalized to `<page>.html?$S&$U` by `normalizeLegacyBlockURL()` in `common.js` (called from `getLocalizedURL()` at runtime and when loading or importing options in `options.js`).

Absolute `chrome-extension://<id>/<lang>/...` URLs and all other variants (extra query parameters, fragments, different casing, nested path segments, or other filenames) are left byte-identical by the normalization helper and remain unsupported. Relative variants still pass through `getLocalizedURL()`, which prefixes the root locale path `/`.

Updating `common.js:getLocalizedURL()` with this helper is the authorized surgical exception to the frozen blocking engine.

