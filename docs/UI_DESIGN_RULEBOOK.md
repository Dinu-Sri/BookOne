# BookOne UI design rule book: calm screens

Effective 2026-11-27, at the owner's request. **Every new or changed screen MUST follow this rule book.** It sits on top of [UI_UX_CHANGE_GUIDE](UI_UX_CHANGE_GUIDE.md) (process and QA contract), [UI_CONTROL_REGISTRY](UI_CONTROL_REGISTRY.md) (controls) and [LIST_TABLE_UX_GUIDE](LIST_TABLE_UX_GUIDE.md) (lists). Those still apply. This rule book decides how a screen *looks and reads*.

The reference implementation is the bank reconciliation module (v2.25):
- home: `reconciliation-inbox.tsx`;
- import: `bank-import-studio/*`;
- workspace: `reconciliation-compare.tsx`.

When this rule book and an older screen disagree, the rule book wins for new and changed work.

## Who we design for

The user is a shop owner or clerk, not an accountant or a developer. They should know **what this screen is for and what to do next within five seconds**, without reading help.

Every rule below serves that goal: fewer things on screen, plain words, one obvious next step.

## The ten rules

### 1. One purpose, one sentence, one primary action

- The page head has:
  - a title;
  - **one** plain sentence saying what the screen is for;
  - the single most important action as the only primary (blue) button.
- Other actions are secondary buttons or quiet links.
- No screen has two primary buttons visible at once. In a dock or dialog, the primary is the action that moves the user forward.

### 2. Plain words, the user's words

- Name things by what the user understands, not by how the system is built. For example:

  | Internal | Shown to the user |
  |---|---|
  | session, case | reconciliation, item |
  | outstanding | waiting to clear |
  | difference | left to explain |
  | scope | what it can do |
  | client | assistant |
  | MCP URL, OAuth, JWKS, token, issuer | goes under **Technical details** |

- One action keeps one name through the whole flow: the button, the dialog title, the confirm button and the toast. Example: "Create in BookOne" → "Create this BookOne entry?" → "Create entry" → toast "Added to BookOne".
- Never show raw enums, ids, hashes or codes as the main text. Codes may follow a name, e.g. "Commercial Bank (1100)".
- Sentence case everywhere. **No ALL-CAPS labels, eyebrows or table headers** (uppercase via CSS counts too).
- Numbers: 2 decimals for money, tabular figures, the currency once per group rather than on every cell when space is tight.

### 3. Fill the screen, scroll inside, not the page

- **Work screens** (matching, reviewing, mapping, editing a design):
  - size to the window under the top bar (`height: calc(100dvh - 72px - …)`);
  - lists scroll inside their own pane;
  - the page itself must not scroll at **1366×768**.
- **Settings and overview screens** may scroll, but the primary action stays reachable: put it in the page head or a sticky footer, not at the bottom of a long form.
  - When a form is taller than the window, **Save is always visible**: a Save button in the sticky card header and a sticky save bar at the bottom. Both show the unsaved state.
  - Sticky elements must not sit inside a container with `overflow: hidden`, which breaks `position: sticky`.
  - Offset sticky headers by the app top bar (72 px).
- Use the width. A main column plus a 300 px guide aside (`.ux-split`) beats one narrow centred column with empty space on both sides.
- A one-question step (upload a file, pick an account) sits in a compact centred card with its buttons attached. It must not be a tall empty card with the button far away.

### 4. Show only what applies now (progressive disclosure)

- Show the actions that apply to the current selection or state, and nothing greyed out "for later". Example: the reconcile action dock shows Create only for a bank-only line, and nothing at all when the month is done.
- Secondary material goes in a closed `<details>` disclosure with a count:
  - imported files;
  - technical details;
  - history;
  - developer settings.
- Long text (prompts, keys, JSON) is never shown open by default. Show a short summary and a Copy button; the full text sits behind "Show".
- Do not repeat a status in a badge **and** a hint **and** a sentence. Hints become tooltips (`title`) only when the visible label already says it.

### 5. Status in words, with colour as support

- Every status is a word (Ready, Needs your OK, Waiting to clear, Reconciled), using the shared `Badge` tones:
  - success: done or good;
  - warning: needs the user;
  - info: in progress;
  - neutral: off or not started;
  - danger: failed.
- Colour is never the only signal.
- One unit per concept across screens. If the home list says "10 of 10 done", the detail screen counts the same things.
- Put the one number the user is driving to zero (or to "ready") large, with a tick when it is good. Example: Left to explain LKR 0.00 ✓.

### 6. Sequences get named steps; nothing else gets numbers

- A real sequence uses **named** stages (Upload · Account · Columns · Check & save), never "step 3 of 9" or bare dots.
- A "How it works" guide aside has at most **4** numbered steps, each a bold short name plus one sentence, with links to the guide and a practice file.
- Do not number things that are not a sequence.

### 7. Sums read as a statement

Show totals as a short statement in plain lines, with the result as the final ruled line. Do not use a row of equal statistic tiles:

```
Starting balance        164,422.50
+ Money in               20,000.00
− Money out             107,630.00
= Closing balance        76,792.50
```

Use `dl.ux-statement` (or `.bis-sum`) with `is-total` on the result. Each `dt` text ends with a space, so screen readers and tests read "Difference LKR 0.00".

### 8. Always say what happens next

- **Empty states** invite the first action: what to do, and a button to do it.
- **Finished states** show a "What's next" card (`.ux-next`). Example: "Commercial Bank is reconciled to 30 November 2026. Next: the December statement…" with **Import December**.
- **Suggestions** carry a plain reason. Example: "Same amount, 1 day apart. Banks often record payments a day or two later."
- **Errors** say what happened and how to fix it, in the interface's voice. No apologies, no codes as the message.
- **Dangerous or permanent actions** (delete, revoke, publish, post) confirm with `ConfirmDialog`. The dialog names the thing and the consequence.
- **Never use browser pop-ups.** `window.alert`, `window.confirm` and `window.prompt` look like browser warnings and cannot be styled. Use BookOne's own dialogs:
  - `ConfirmDialog` in JSX;
  - `await askConfirm({ title, message, confirmLabel })` from `components/ui/ask.tsx` in event handlers;
  - `await askText({ title, label })` for a single line of text.

  A test (`packages/auth/test/no-browser-popups.test.ts`) fails the build if one is added.

### 9. Pre-fill the obvious, never decide money silently

- Select the obvious next item.
- Suggest a category or match with a reason.
- Never post, publish or approve on the user's behalf. Agents prepare; a person approves (see AgentBridge).
- Safe defaults: new abilities start off, and the least power is granted first.

### 10. Works at three sizes

Check every changed screen at the three sizes below. Phone sizes are not required (owner decision, 2026-11-28).

| Size | What must hold |
|---|---|
| Desktop 1920×~860 | everything fits; no empty half-screen |
| Laptop 1366×768 | the work screen does not scroll the page |
| Tablet 768×1024 | no sideways scroll; asides drop below the main column under 1100 px |

## BookOne design system (owner 2026-12-10)

**Every new module, new screen and restructured screen follows this section.** It is how BookOne looks and works, one way everywhere: fewest clicks, quick access to the next thing, nothing overlapping, and separate tasks on their own screen. `packages/auth/test/design-system.test.ts` fails a change that adds a native select or date input, a submit button that does not say its variant, or a tab bar of its own.

### Pick the screen type first

| Screen | Shape | Reference |
|---|---|---|
| **List** (register, documents, parties) | Toolbar with search, filters and one primary action; sortable table; 10 rows a page; one Actions menu per row | Asset register, Products, Chart of accounts |
| **Record** (one asset, one product, one company) with more than two sections | `ScreenTabs`: Back to list, tabs, a head strip (name, status), one tab at a time | Asset page, Product form |
| **Overview** (control room, health, a module home) | `ScreenTabs` without Back; the most urgent tab first; counts on tabs; actions at the right of the tab bar | Control Room, Health check |
| **Settings with several lists** | `ScreenTabs`, one tab per list, its add line above the list | Areas and departments |
| **Form** (create one thing) | Full width, fields in a grid (2 columns, 3 from 1100 px, 4 from 1600 px), footer with Cancel and the primary | Sales invoice, Add asset |
| **Work screen** (matching, scanning, mapping) | Fills the window under the top bar; lists scroll inside | Bank reconciliation |
| **Separate task** (sign, scan, print labels, a wizard) | Its own route and screen, linked from where it starts; never a panel squeezed into another screen | Asset scan, Labels, Signature |

### Headings

- A tabbed screen has **no big page heading**: the `h1` is `sr-only`, and the head strip under the tabs says what the screen is about (name and status in one line, a short sentence at most).
- List and form screens keep the calm head: title, one sentence, actions.
- The browser tab title (`metadata.title`) is the screen name only ("Health check"); the root layout adds "| BookOne".
- Section headings are `h2` in `.ux-card-head` with their one-line meta on the right. Sentence case; never ALL-CAPS.

### Buttons

| Variant | When | States |
|---|---|---|
| `primary` (blue) | The one action that moves the screen or tab forward: Save, Post, Add, Print | hover darker; `disabled` grey and not clickable while required fields are empty; `aria-busy` with spinner while saving (`withFormPending`) |
| `secondary` (white) | Every other action: Cancel, Save and add another, Choose files, Previous / Next | same states |
| `ghost` | Quiet or destructive-second actions: Clear, Remove (then ConfirmDialog) | same states |
| toggle (`secondary` + `is-on`, `aria-pressed`) | A button that opens a form in place (Move / Assign / Return). It is **not** blue when on: the form's submit is the primary | soft blue when on |

- One primary per screen or per tab. A submit button always says its variant.
- Links that act as buttons use `className="button primary|secondary"`.

### Tabs (`ScreenTabs`, `components/ui/screen-tabs.tsx`)

- Use tabs when a screen has more than two sections or would scroll more than one window at 1366×768.
- Tab labels are short nouns; a count shows how many rows (red when something needs attention).
- `#tab` in the link opens a tab, so a menu item or a row action lands on the right one. The tab is kept in the address when changed.
- Each tab is one section: its card frame is dropped inside the shell (no card inside a card) and its save bar sticks to the bottom.

### Tables

- `.table` inside `.table-wrap`; header in sentence case; money right-aligned with 2 decimals (`num` / `th-num`).
- Long names wrap inside their cell (`asset-wrap`); short codes, dates and money never wrap.
- Columns that are empty for every row are not shown. A list of things inside a cell (comma-joined) is a sign the screen needs its own table.

### Pagination, filtering and sorting

- **10 rows a page** with `party-pagination`: "{n} total · page X of Y", Previous and Next (`Pager`, `PagedTable`). Long schedules (depreciation months, history) page too, and open on the page that matters now (the next month to come).
- Search is debounced; filters are `SelectField`s in the toolbar; changing either goes back to page 1. Filters and sort are kept in the address so Back returns to the same list.
- Sort by clicking the column head (`SortHead`): first click the sensible direction (dates and money newest or largest first), second click reverses.

### Dropdowns and fields

- `SelectField`, `DateField`, `TextField`, `SearchField` only. A chosen option shows on **one line** with an ellipsis and its full text on hover; the open list may wrap.
- Placeholders are short examples ("e.g. Floor 2"), never the whole help text; help goes under the field.
- A file choice is a drop area with a **Choose** button, never the browser's own "Choose files / No file chosen".

### Fewest clicks, quick access, no overlap

- The next step is one click from where the user is: row Actions open the right tab; a saved item offers "Add another"; a list filters to what was just changed.
- Toasts wrap to two lines and never cover the date or the bell; dialogs and dropdown panels open above everything and inside the window.
- **Every dropdown, menu and pop-up card closes when the user presses anywhere outside it, and with Escape** (`useDismiss`, owner rule 2026-12-26).
- Where BookOne follows an accounting standard, the screen or report says so with the `StandardChip`.
- Nothing touches a card or screen edge; nothing is cut off; asides and second columns drop below under 1100 px; the tab bar scrolls sideways on a phone instead of wrapping under the Back link.

## Shared layout kit (globals.css "Calm screen kit")

Build new screens from these classes before inventing module CSS. They only use existing tokens (`--ink`, `--line`, `--brand`, status colours, radii, shadows).

| Class | Use |
|---|---|
| `.workspace.ux-page` | Page wrapper with the standard padding and gap |
| `.ux-head` > `.ux-head-text` (`h1.page-title` + `p`) + `.ux-head-actions` | Title, one sentence, actions |
| `.ux-split` > `.ux-main` + `aside.ux-guide` | Main column and 300 px guide |
| `.ux-card` > `.ux-card-head` (`h2` + `span` meta) + `.ux-card-body` | A section |
| `.ux-rows` > `.ux-row` (`.ux-row-text` with `strong` + `span`, then the control) | Setting rows: name, one sentence, control on the right |
| `.ux-next` > `.ux-next-row` | What's next |
| `details.ux-disclosure` > `summary` (`span` count) | Folded secondary content |
| `dl.ux-statement` (`div.is-total`) | Sums |
| `ol.ux-stages` > `li.is-done` / `li.is-current` | Named stages |
| `.ux-empty` | Empty state |
| `.ux-fill` | Work screen that fills the window under the top bar |

Controls still come from the registry (`SelectField`, `DateField`, `TextField`, `SearchField`, `Button`, `Badge`, `ConfirmDialog`, `withFormPending`).

## Back link (global rule, owner 2026-12-09)

Every screen that is opened from another screen (create, detail, sub-page) has **one** Back link, top left, above the title.

- **Use `FormBackLink`** (`components/ui/form-shell.tsx`) with a fixed `href` to the parent and `parent` = the parent screen's name as it appears in the menu or the page title ("Stocktakes", "Cheques", "Golden companies"). Never `router.back()` as the only way back. Older forms that render `<Link className="party-back-btn">` directly keep the same markup: the arrow circle, **Back** and the parent name in small text.
- **It is as wide as its words** (minimum 132 px), never the width of the page. `.party-back-btn` sets `justify-self: start; align-self: start; width: max-content` so it stays compact in any grid or flex parent (`.workspace.ux-page`, `.review-body`, `.party-form-top`). Do not put it in a wrapper that stretches it, and do not override its width in module CSS.
- **Place it as the first child** of `.workspace.ux-page` (or `.review-body`), before `header.ux-head`. On forms with a top bar it is the first item of `.party-form-top`.
- **One per screen**: no second Back or Cancel at the top. Cancel belongs in the form footer.
- **Tested** by `apps/web/e2e/ui-back-link.spec.ts` (each layout at 1920, 1366 and 768). A new layout that hosts the Back link gets a case there.

## Menu icon tooltips (global rule)

Every suite and sub-menu item in the sidebar shows the dark tooltip (`NavIconHint`, `.nav-hint-bubble`) when the pointer rests on its icon: the item name in bold and one short plain sentence. The sentence comes from `apps/web/src/lib/nav-hints.ts`. **A new menu item adds its hint in the same change**; `packages/auth/test/nav-hints.test.ts` fails when any menu item has none.

## Review checklist (paste into the CHG)

- [ ] Purpose sentence and exactly one primary action per view
- [ ] No jargon, ids or enums on the main surface; technical detail folded
- [ ] Sentence case; no uppercase labels
- [ ] Only applicable actions shown; long text folded behind Copy / Show
- [ ] Status words plus Badge tone; one counting unit across screens
- [ ] Sums as a statement; money with 2 decimals
- [ ] Empty, finished and error states say what to do next
- [ ] Nothing posted, published or approved without a person
- [ ] No browser pop-ups (alert / confirm / prompt); long forms keep Save visible
- [ ] Checked at 1920, 1366×768 and tablet 768×1024; work screens do not page-scroll at 1366×768
- [ ] Layout looked at in every UI test (owner rule 2026-12-08): nothing misaligned, no text or buttons overlapping (toasts, sticky bars and dialogs included), nothing cut off or pressed against a screen or card edge. Each one found is a finding and is fixed in the same work, not left as "minor"
- [ ] Registry controls only; test ids and accessible names kept or migrated in the same commit
- [ ] Back link: `FormBackLink` first, top left, as wide as its words (not stretched); new menu items have a tooltip hint
- [ ] Design system: screen type chosen from the table; tabs (`ScreenTabs`) instead of a long scroll; one blue button per screen or tab, every submit says its variant; tables paged 10 rows a page with sort and filters; dropdowns on one line; separate tasks on their own screen; `design-system.test.ts` passes

## Applying this to legacy screens

When you touch a legacy screen, bring the part you change up to this rule book. Do not rewrite whole modules for looks alone. Bigger redesigns follow the bank reconciliation method:
1. Study the screen on staging with synthetic data.
2. List the problems in the CHG.
3. Redesign with this kit.
4. Keep every business rule, field name and test hook.
5. Review on staging at the three sizes and record what was found and fixed.
