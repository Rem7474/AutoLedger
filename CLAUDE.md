# AutoLedger (module path, image, database and volume names keep the original `teslacost` identifier)

Self-hosted total-cost-of-ownership tracker for cars: energy/fuel, maintenance, tires, documents, reminders, carpooling, financing. Vehicles can be fed automatically by a [TeslaMate](https://github.com/teslamate-org/teslamate) instance through `teslamateapi`, or tracked entirely by hand.

- Backend: Go (`go.mod` pins the toolchain), chi router, pgx/pgxpool, PostgreSQL. Module path `github.com/teslacost/teslacost`.
- Frontend: Vue 3 `<script setup>` + TypeScript, Pinia, vue-router, Tailwind 4, Chart.js, Vite. Built into `web/dist` and embedded in the Go binary (`web/embed.go`).
- One Docker image serves API + SPA. `docker-compose.yml` runs `postgres`, `api` and `backup`.
- `README.md` and code comments are in English. UI strings and API error/message text are bilingual (English and French) through vue-i18n; see the Conventions section below.
- Detail behind the short rules below (errors, i18n, units, currency, TeslaMate sync, Home Assistant events) is in [docs/dev/reference.md](docs/dev/reference.md): read the matching section before changing that area.

## Commands

```bash
# Backend
go build ./... && go vet ./...
gofmt -l .                       # must print nothing (run it on files you touch; some drift)
go test ./...                    # unit tests; integration tests are skipped without TEST_DATABASE_URL
make dev                         # go run ./cmd/server (needs DATABASE_URL + secrets, see .env.example)

# Frontend (from web/)
npm ci --ignore-scripts
npm run typecheck                # vue-tsc --noEmit
npm test                         # vitest, node environment: utils/composables, plus components rendered to a string (no DOM)
npm run build                    # typecheck + vite build; the Go build embeds web/dist
```

Integration tests (services, handlers, database) need PostgreSQL. Use your own container name, other projects run containers on the same host:

```bash
docker run -d --rm --name tc-pg -e POSTGRES_USER=teslacost -e POSTGRES_PASSWORD=test \
  -e POSTGRES_DB=teslacost_test -p 55433:5432 postgres:18-alpine
# wait until a TCP connection works, pg_isready alone is not enough (psql is not installed on the host):
until docker exec -e PGPASSWORD=test tc-pg psql -h 127.0.0.1 -U teslacost -d teslacost_test -c 'select 1' >/dev/null 2>&1; do sleep 1; done
TEST_DATABASE_URL='postgres://teslacost:test@localhost:55433/teslacost_test?sslmode=disable' go test -timeout 20m ./...
docker rm -f tc-pg
```

End-to-end suite (`e2e/`, Playwright against the built SPA and a real server): start the server on a fresh database (`ENVIRONMENT=development DATABASE_URL=... AUTOLEDGER_PORT=8080 AUTOLEDGER_BASE_URL=http://127.0.0.1:8080 AUTOLEDGER_MCP_ENABLED=true ./server`), seed it with `DEMO_PASSWORD=... go run ./cmd/demoseed -url http://127.0.0.1:8080`, then `cd e2e && npm ci --ignore-scripts && ./node_modules/.bin/playwright install chromium && BASE_URL=http://127.0.0.1:8080 DEMO_PASSWORD=... ./node_modules/.bin/playwright test`. It mocks nothing; the `End-to-end tests` CI job runs it and uploads traces on failure. Add a test there only for a flow unit tests cannot cover (a form, a redirect, a layout check).

The full run takes several minutes (`internal/services` ~5 min). A `go test` that hangs on pgxpool acquire means the database was not really up: recreate the container. CI runs `go test -race` on postgres:14, `govulncheck`, `npm audit --audit-level=high`, and SonarCloud.

## Domain notes

- Money is stored and computed in integer cents (`internal/money`); convert at the edges only.
- A vehicle has a `Powertrain` (`EV`, `ICE`, `PHEV`, `REEV`) and a server-derived `telemetry_mode` (clients never send it); `make` and `model` are free text. Every vehicle carries server-computed `capabilities` (`charges`, `refuels`, `drives`, `sync`, `odometer_auto`, `battery_health`, `tolls_auto`, `write`); the UI reads them instead of testing the powertrain or a TeslaMate connection. Details in [docs/dev/reference.md](docs/dev/reference.md#vehicle-model).
- Manual drives carry no energy cost; the server estimates their energy and the energy statistics ignore it. A vehicle that burns fuel and cannot charge has litres from its fill-ups instead of kWh. See [docs/dev/reference.md](docs/dev/reference.md#manual-drives).
- `cost_ledger` is the single view the TCO engine reads; charges, fuel, tolls, maintenance, insurance, tire amortization and acquisition cost all flow into it.
- A vehicle's TeslaMate connection is a `vehicle_data_sources` row, read and written only by the repository; changing what the sync reads means resetting `sync_state.full_import_completed_at` in a migration. See [docs/dev/reference.md](docs/dev/reference.md#teslamate-connection-and-sync).
- Manual charges require a cost. `UpdateCharge` overwrites notes/`document_id` with what it receives: send the existing values back when only completing a cost. Foreign currency (`fx_rate`) exists only on manual entries.
- Charging sessions pushed by Home Assistant or a script are deduplicated by `event_id`; a session without a vehicle is routed or left pending. See [docs/dev/reference.md](docs/dev/reference.md#home-assistant-charging-events).
- Sessions: 15-minute JWT access token bound to its session (the refresh-token family), 30-day rotating refresh token in an `HttpOnly` cookie with reuse detection. `RequireActiveSession` runs on the session and integration groups: an access token whose session was revoked or expired, or that names no session, gets a 401 on every route, so revoking a session ends its access tokens at once; an API token has no session and is not affected. A new route goes in one of those groups, never outside them. With `ENVIRONMENT=production` the server refuses to start on published default secrets.
- `telemetry_mode` is derived by the server on every vehicle write (`Vehicle.DerivedTelemetryMode`): `CONNECTED` for an electric vehicle with a teslamateapi URL, `MANUAL` otherwise (`SEMI_AUTO` is reserved for push sources). Clients never send it. `make` and `model` are empty when not given, never filled with a default.

## Conventions

Backend
- Handlers are thin: decode, validate (`validation.go`), check ownership/role (`ownership.go`), call a repository or service, write with `response.go`. Errors returned to clients are generic; details go to logs with a subsystem prefix (`[sync]`, `[auth]`, ...).
- A user-facing error is an `*apierror.Error` with a stable dotted code, answered through `writeAPIError`/`writeErr`; each code needs an entry in `web/src/locales/{en,fr}/errors.json` or `messages.json`. Never put French text in Go source. See [docs/dev/reference.md](docs/dev/reference.md#errors-and-server-built-text).
- A list bounds its answer with a `listLimit` (`internal/handlers/list_limit.go`), the same rule for the web API, `/api/integrations/v1` and the MCP tools: a default, a maximum, and an answer that says when it is cut. The limits an MCP description states are checked against it.
- Text with no request to translate through (webhooks from a background job, text stored as plain text) uses `internal/servertext` with the owner's stored language.
- Every repository query that touches user data is scoped by ownership; new endpoints need an ownership test.
- API tokens (`al_live_…`, account-level, hashed in `api_tokens`) only open the integration routes, mounted in their own group with `AuthenticateIntegration` (`/api/integrations/**`: Home Assistant events, the integration view of the vehicles, metrics for sensors). Every other route uses `AuthenticateJWT`, which refuses them. A new endpoint meant for Home Assistant or scripts goes under `/api/integrations/` and names the scopes it accepts with `RequireTokenScope` (`ingest` pushes and reads the Home Assistant views, `read` only reads, `homeassistant` does both and also reads `/api/integrations/v1`; a session is not scoped); the route table test fails for a route that does not. The MCP endpoint (`POST /mcp`, behind `AUTOLEDGER_MCP_ENABLED`) is the one exception to the group: it checks its own `read` token so a refusal carries the `WWW-Authenticate` header, and its tools call the same methods as the read API.
- Migrations: next number after the last file, always with a `.down.sql`, each applied in its own transaction. Do not edit an applied migration. `sonar.cpd.exclusions` already excludes `migrations/`.
- `internal/handlers/auth_handler.go` uses CRLF line endings: edit it with a tool that preserves them (Python `newline=''`), or the whole file shows as changed.
- SonarCloud coverage comes from `coverage.out` and `web/coverage/lcov.info` produced by CI. See [docs/dev/reference.md](docs/dev/reference.md#sonarcloud-coverage).
- Keep files focused (the large ones were split by responsibility; do not regrow them). New behavior gets a test next to it; integration tests use `TEST_DATABASE_URL` and skip otherwise.

Frontend
- Views orchestrate; anything with its own form or API call is a component under `components/<area>/`. Modals use `defineModel('open')`, seed their form in `watch(open)` and emit `saved`. A modal is built on `components/ModalShell.vue` (backdrop on the `z-modal` layer, header with title, optional icon and close button, scrolling body, `#footer`; `size` `sm`/`md`/`lg` (`max-w-md`/`max-w-xl`/`max-w-3xl`; a modal not yet moved onto the shell uses the same three widths, the document preview is the one wider exception), `nested` for a modal opened from another one, `#title` and `#actions` slots for a richer header): never hand-write the backdrop and panel markup. Below `sm` the panel is a bottom sheet.
- A promise nobody waits for (a `load()` called from `onMounted` or a watcher) is marked `void load()`; SonarCloud's `typescript:S9383` rates a bare call as a reliability bug.
- Put logic in `utils/*.ts` with a test, not in the component. Shared date helpers live in `utils/dates.ts`.
- Every user-visible string goes through vue-i18n (English and French): `$t('ns.key')` in templates, `t` from `@/i18n` elsewhere, both languages added together (`i18n.test.ts` checks key sets and placeholders), dates and numbers through `intlLocale()`. See [docs/dev/reference.md](docs/dev/reference.md#frontend-i18n).
- **Brand & Model Neutrality**: AutoLedger is a universal tracker for all vehicle makes (electric, hybrid, ICE). **Never hardcode lists of brands or models in the codebase (no pre-defined chip buttons, no enums, no brand lists)**. The `make` and `model` fields must always be 100% free-text inputs across the entire application (onboarding, vehicle modals, tires, etc.). Placeholders and labels must remain strictly generic across the app: use `placeholder="Marque"` / `placeholder="Make"` / `placeholder="Brand"`, `placeholder="Modèle"` / `placeholder="Model"`, `placeholder="Nom du véhicule"` / `placeholder="Vehicle name"`, and `placeholder="VIN"`. Never include brand-specific examples in placeholders (e.g. no "Tesla", "Renault", "Model 3", "Megane", "Michelin", "5YJ...", etc.). Never provide brand-biased presets (such as tire dimension presets tied to a specific manufacturer). Never branch business logic or tracking modes on brand string comparisons (e.g. never do `make === 'Tesla'`).
- Distances are stored and sent in kilometers and shown through `web/src/units.ts` (`formatDistance`, `perDistance`, `<DistanceInput>`), never a hard-coded "km"; fuel volumes are stored in litres and follow the same rule. See [docs/dev/reference.md](docs/dev/reference.md#distance-fuel-volume-and-consumption-units).
- Each vehicle has its own `Currency`, fixed at creation; a foreign amount needs an `fx_rate`, SQL never compares to a literal `'EUR'`, and amounts are formatted with `web/src/currency.ts` using the vehicle's currency. See [docs/dev/reference.md](docs/dev/reference.md#currency).
- Colour: theme tokens only, never a hex in `web/src/assets/main.css` (`var(--color-slate-800)`).
  - Rose is the brand, the primary action and the selected option (active tab, range, filter), and nothing else, never a state: urgency (tire critical, reminder overdue) is the `danger` tone, red (`--color-critical-*`, read as `text-critical-400`). Slate carries secondary controls, their icons and figures with no theme.
  - One figure per screen is the one it is read for (the cash paid in the month on Home, the net cash paid on the costs page, the cost per km in the month detail): `text-hero` (`--color-hero`, rose-400), the only rose figure. A figure with a cost theme keeps its theme hue, every other figure is white (`colourRules.test.ts` allows one per file).
  - Green, amber and red are a judgement (budget exceeded, tire to change, reminder late, good or bad gap), never a way to tell cost categories apart. A state is written with the status tokens (`warning-*`, `success-*`, `info-*`, `critical-*`) or through `StatusLabel` / `CountBadge`, never with a raw amber, emerald, red or sky class: `colourRules.test.ts` blocks it in every file outside its allowlist of files not yet migrated.
  - A cost has one theme and one hue, the same for its icon, chip, accent bar, figure and chart series: energy, tolls, tires, maintenance (repairs included), insurance, financing; subscriptions, taxes, accessories and other are neutral. The hues are the `--color-theme-*` tokens of `main.css`, read as `text-theme-energy` / `bg-theme-energy/10` in components and as `THEME_HEX` in charts (`utils/themes.ts`, checked against the tokens, for contrast and for distance between hues, by `themes.test.ts`). A raw hue class (violet, indigo, cyan, teal, blue, pink, purple, fuchsia, orange, lime, yellow) is not used outside it (`colourRules.test.ts`).
  - Sky is the colour of energy. A link is recognised by its shape (underline or chevron), not by its colour.
  - A figure with no theme is white (`text-white`, or `text-slate-200` when secondary).
  - Colour never carries information alone: a chip has its label, a series its legend or its value.
  - A date picker is themed through the `--dp-*` variables on `.dp--theme-dark` and the `dp--*` classes of the library (v14 renamed the `dp__*` ones).
- Icons: Material Symbols Rounded, weight 400, imported from `@/icons` only (never a glyph file or another icon library: `iconRules.test.ts`). The current destination of the bottom bar is drawn in its filled version (`icons/filled.ts`).
- Surfaces: three tonal levels. The page is `slate-950`, a block of content is `.card` (`slate-900`, outlined from `sm` up, tone only on a phone), what sits inside a card and is not content (a field, an inset row) is `slate-800`. Write a card as `.card`, not as its utilities (`surfaceRules.test.ts`).
- Theme: the UI is dark only (`color-scheme: dark` is forced in `main.css`). A light theme is not planned; do not add `light:` variants or a theme switch.
- Layout: pages use the full content width; the Account page is a single `max-w-3xl` column on purpose (a settings form read top to bottom). A page's primary action is one "Add" button whose label stays the same across tabs, with the type as secondary text; an empty list explains what goes there and offers the action.
- Unit tests run with the French locale (`web/vitest.setup.ts`).
- `<table class="sr-only">` does not clip: wrap it in `<div class="sr-only">`. After changing a page, check that `documentElement.scrollWidth` equals the viewport at 320/360/375/390/414 px.
- Do not pipe `vite build` through `tail` and trust the result: a failed build leaves the previous `dist`. Grep for `built|error`.

UI and mobile (the PWA is the mobile client: it must feel native, not like a squeezed desktop page)
- Design for a phone first (360-430 px wide, one hand, thumb reach), then widen: `sm` (640 px) is the phone/desktop switch. No horizontal page scroll; no hover-only affordance (an action revealed only on hover is unreachable on touch: keep it visible, or behind a menu).
- Hit areas: every control is at least 36 px with a mouse and 44 px on touch; `main.css` enforces it for buttons, inputs and `summary` through the global `:where()` rules, and `.tap` / `.tap-text` cover icon buttons and text links. Never shrink a control below that with padding or `h-*`; keep ~8 px between two tappable elements.
- Text size: nothing is written below 12 px (`text-xs`), chart labels included; the only exception is the count of a `CountBadge` (`textSizeRules.test.ts`).
- Inputs use a 16 px font on touch (already set globally): a smaller one makes iOS zoom the page on focus. Use the right `type` / `inputmode` (`decimal`, `numeric`, `tel`, `email`, `date`), `autocomplete` and `enterkeyhint` so the OS keyboard fits the field.
- Containers: below `sm` a modal is a bottom sheet (`ModalShell` does it: anchored to the bottom, rounded on top, grab handle, slide-up, `92dvh` max, footer padded for the home indicator). Never hand-write a centred dialog, a dropdown that overflows the viewport, or a popover for something that needs several controls: open a `ModalShell` on a phone (`useIsMobile()` renders one container or the other, never both). Short confirmations and alerts (`ConfirmModal`) are a bottom sheet on a phone too (actions stacked full width, the confirm one on top, pull down to cancel) and a centred dialog from `sm`.
- Layers and Back: every modal, sheet, confirmation and preview registers in `composables/useEscapeToClose.ts` (`ModalShell`, `ConfirmModal` and `v-dialog` with a close function do it themselves; a new overlay calls `useEscapeToClose`). Escape and the system Back close the layer opened last. While a layer takes part in Back, one history entry is held for the whole stack (`createBackGuard`); the router replaces it when a navigation changes page. A layer that must stay open (a save in progress) returns `false` from its close function; a mode that only exists on a phone passes `back: () => isMobile.value`.
- Safe areas: anything fixed to an edge (bottom bar, FAB, sheet footer, sticky bar) pads with `env(safe-area-inset-*)` (`.safe-area-pb`); `ModalShell` and the quick sheet keep their footer above the on-screen keyboard (`composables/useKeyboardInset.ts`); use `dvh`, not `vh`, for full-height layouts. Sticky bars stack under the top bar (`top-16`) and above the bottom bar; test them with the on-screen keyboard open.
- Cost figures: a total is the cash paid, net of the carpools; a cost per km is the real cost (spread, net of the carpools, depreciation included), read through `realCostOver`. When the depreciation is not known the page says so and links to it. The two totals sit side by side in the month detail only.
- Adding: a page has one coloured button. Its own "add" is a `PageAddButton`: a button in the header from `md`, and on a phone a line of the "+" (`utils/pageAdd.ts`), which floats at the bottom right above the tab bar (`QuickAddFab`), stays on scroll and steps aside while rows are selected; what shares that corner is placed from the `--fab-*` variables of `main.css`. The "+" is one list of entries, the same on every page (`addKinds`): the page only moves its own line to the top (`kind`), and an action no other page has (a tire set, a reminder) comes above the list on that page. Imports and exports go in the page's "⋯" menu, and the button of an empty state is `btn-secondary`. What the "+" saves reloads the page behind it through its `useRefreshHandler`.
- Navigation and filters: the primary destinations are in the bottom bar; a page with filters shows a compact summary (the period, a Filters button with the count of active ones, the search) and edits them in a sheet with a "Show N results" button. Filters that apply to the same list live in one bar, not in the page header.
- Lists: a row is one tappable card (stretched link / `CardOpenButton`) with at most one coloured button; secondary row actions are quiet icons (`.row-action`) or a menu, never a coloured button repeated on every row. Selection is a checkbox on the row (a round check on a touch screen, shown after a long press on a phone) plus one `BulkSelectionBar` fed with `actions` (`SelectionAction`, `utils/selectionActions.ts`; rows via `useRowSelection`): sticky on desktop; on a phone a contextual bar at the top that replaces the header while something is selected, with the close button and the counter first, a few action icons and a sheet with all of them. An action that does not apply to the selection (edit with several rows, delete of a row synced from TeslaMate) stays visible but disabled, with its reason in the sheet. A list row has no "⋯" menu: its actions are in its detail and in the selection bar. `ActionMenu.vue` ("⋯", a popover on a wide screen, a bottom sheet on a phone) is for one card or one page (a vehicle card, the import/export of a page).
- Deletion: a row that opens a detail deletes from the bottom of that detail (`DetailDeleteButton`, quiet red text) plus swipe on touch and the selection bar; a row that opens no detail (a place, a rate, a template, a profile) carries `RowDeleteButton`, a trash icon in the `critical` tone with tooltip and accessible name. Both delete through `deleteRowsWithUndo`, so Undo follows. Revoking a share, deleting a vehicle and revoking an API token keep a text button and a confirm dialog. A non-destructive icon-only action (edit, archive, duplicate) is allowed in a header with `aria-label`, `title` and a 44 px target; a delete icon never sits in the header actions of a modal or panel (`deletionRules.test.ts`).
- Hierarchy: one primary action per screen or bar, in rose (`btn-primary`); everything else is `btn-secondary` or a quiet icon. Totals are tinted chips (`ListSummary`), shown once and not repeated by a selection bar. Do not use the accent colour for a state that is not the primary action or the selected option.
- Chips and states: a pill or chip shape means clickable (a filter, a toggle, a shortcut such as the carpool shortcut on a drive); `.chip` is for that only. A state that is not clickable is never a pill: it is a `StatusLabel` (`components/StatusLabel.vue`, coloured text without an icon, no background and no border; `tone` `attention` | `info` | `danger` | `neutral`, `size` `sm` | `md`, the label is required, a small filled dot of the tone's colour before the text marks the states to watch, `attention` and `danger`; `info` and `neutral` are text only). Icons are for an isolated banner or alert, never in a list row (the `icon` prop exists for that case). A value (17.9 km, a number of kWh) is plain text. A counter (tab badge, quick-add, selection) is a `CountBadge` (`count`, `tone` `attention` | `neutral` | `danger`, hidden at 0 unless `showZero`, `label` for its spoken name). An exclusive toggle for a chart (period, metric) is a `SegmentedControl` (`v-model`, `options` `{ value, label, icon? }`, a radiogroup moved with the arrow keys, 44 px on touch, selected with the `.chip-selected` look).
- Figures, tabs, disclosures, help: a figure block has one lead figure (`KpiCard` `lead`), two or three frameless secondary figures (`FigureSecondary`) and the rest in the detail; a figure without data is not rendered. `TabBar` is the only tab component and carries no counter (the count is content of the tab). `<details>` is for the advanced settings of a form and for the Analysis pane, never for a chart: one that matters is shown, one that repeats another is left out on a phone. The parts of a whole are a `ShareBar` above their list, not a donut. A help sentence about a title or a figure is a `GlossaryTip` (`glossary.<term>` in the locales), not a grey paragraph.
- Screen budget (a criterion of PR review; the figures that can be read from source are guarded by tests, the others are checked on the captures of the PR):

  | Criterion | Ceiling |
  | :--- | :--- |
  | Lead figure | 1 per screen |
  | Chart visible without an action | 1 |
  | Page length outside the list | 2 screens |
  | Pieces of information per list row | 4 |
  | Chips per list row | 1, for a deviation |
  | Permanent help texts | 1 per page |
  | Filter rows | 1 |

- Motion and feedback: transitions are 150-250 ms and only on `transform` / `opacity`; honour `prefers-reduced-motion` (global rule). Every action gives feedback within 100 ms (pressed state, spinner on the button, toast); never leave a blank screen: skeleton while loading, an empty state that says what to do, a `LoadError` with a retry.
- Content: truncate with `truncate` / `line-clamp-*` and a `title`, never let a long address or name push the layout; numbers use tabular figures and the account's units / currency; dates go through `utils/dates.ts`.
- Offline: a screen or action that needs the server says so rather than failing silently (`offlineStore.connectionLost`; see "Offline" in `docs/dev/reference.md`).
- Check every UI change at 360, 390 and 430 px and at desktop width with a screenshot (Playwright, `hasTouch` + `isMobile`), before calling it done.
- A PR that changes the UI carries before and after captures, mandatory: one pair per screen and state it touches (every variant of a row, empty and filled, a read-only member where the screen differs), same viewport and same data, embedded in the PR `## Notes`. "Before" is taken on `origin/main`, "after" on the branch. Open each capture and look at it closely before posting it. A PR without them is not ready for review. Captures are pushed to a branch of the repository kept for them, never to the source tree.

Refactors
- Splitting a file is a pure move unless stated otherwise: verify declaration hashes and the multiset of non-blank lines before and after, then `gofmt`, build, vet, tests. For Vue views, compare the rendered DOM and recorded API writes before and after with a Playwright characterization run (mock `/api/**`, fixed clock).
- SonarCloud counts moved code as new code: duplication that already existed inside a big file fails `new_duplicated_lines_density` (3 %) once the file is split. Find the blocks with `api/duplications/show?key=Rem7474_TeslaCost:<path>&pullRequest=<n>` and extract a small helper in a separate commit.

## Continuous improvement

When a change touches a component, view, handler, repository or util, look around it before finishing and propose what is worth doing, instead of only patching the one spot:

- a refactor of the part being edited (a function or file that has outgrown its role, a branch that repeats);
- a shared component, helper or composable when the same markup or logic already exists, or is about to exist, in two or more places (search for the pattern first: `grep` the other views and handlers);
- an adjacent improvement the change makes cheap (a missing test, an untranslated string, a hard-coded unit or currency, a missing empty/loading/error state, an accessibility or mobile-width gap, a stale doc).

How to propose:
- Say it in the end-of-task summary or the PR `## Notes`, one line each: what, where, why, rough size. Mention what was found, not only what was done.
- Do the small, obviously safe ones in the same PR only when they sit in code already being changed and add no review burden; anything larger or in a different area goes to its own commit, its own PR, or an issue (link it from the roadmap issue when one exists).
- Never widen a PR silently: a pure move stays a pure move (see Refactors), and a behaviour change is never hidden inside a refactor.
- Do not invent work: if nothing is worth proposing, say nothing. A proposal needs a concrete duplication, defect or gap to point at.

## Out of scope

AutoLedger is a self-hosted ledger: it records what the user enters or pushes and computes costs from it.

### Feature admission rule

Before adding a new screen or navigation entry, apply the first matching rule:
1. Attribute of an existing collection → field or filter, no new screen.
2. Actionable alert/signal → a row in Home's Upcoming or Check list.
3. Analysis of an existing collection → the Analysis tab of its destination.
4. Dated activity stream → a segment under Drives, gated by vehicle capabilities.
5. Vehicle-specific follow-up → an optional module row on the Vehicle sheet (`vehicles.disabled_modules`).
6. Household/cross-vehicle tool → Garage or the Household scope (`/?scope=all`).
7. None of the above → API/MCP/Home Assistant only, or out of scope.

The bottom bar and the top-level navigation have five primary destinations (Home, Drives, Energy, Costs, Vehicle): never add a 6th.

Do not build:

- Connectors that log into a manufacturer cloud, or that go through an aggregator (Enode, Smartcar, scrapers). Data comes from TeslaMate, CSV, the ingestion API, Home Assistant or manual entry.
- Per-operator or per-brand parsers in the core (charging network exports, manufacturer CSV layouts). Mapping is done by the generic CSV importer and saved import profiles; a layout belongs in documentation or a shared profile.
- Hard-coded lists of brands, models, manufacturer maintenance plans or tire presets (see Brand & Model Neutrality). Maintenance intervals are user-defined reminders.
- Country-specific tax engines in the code (mileage allowance scales, benefit-in-kind rules). Exports with the pro/personal split by tag are in scope; rate tables are data, not logic.
- Receipt OCR or any AI-based extraction.
- Route planning, live navigation, or real-time telemetry dashboards that compete with TeslaMate/Grafana.
- A native mobile app: the PWA is the mobile client.
- Outbound telemetry or analytics. Product metrics, if any, are computed locally.
- A generic plugin or scripting system, and multi-tenant SaaS features (billing, organisations).
- Recomputing recorded history when a tariff, rate or setting changes: stored costs stay as entered.

A feature that needs one of these goes to an issue for discussion first.

## Git and PRs

- Check `gh pr list --state all` before touching a branch that had a PR: PRs are merged quickly and a merged branch must not be reused. Follow-up work goes on a fresh branch from `origin/main`, one PR per topic, independent PRs rather than stacks unless the work truly depends on the previous one.
- Commit messages and PR titles/bodies are in English. PR body: `## Summary` and `## Notes` sections. `gh pr edit` fails on the deprecated Projects-classic GraphQL field; update a body with `gh api -X PATCH repos/Rem7474/TeslaCost/pulls/<n> -F body=@file`.
- No AI attribution anywhere on git or GitHub: no "Generated with Claude Code" line and no `Co-Authored-By` trailer in commit messages, PR bodies, comments or issues.
- Do not push local `feat/*` branches left over from merged PRs.
- Review comments on external contributors' PRs are written in English and stay constructive: start with what is correct (checked against the code), phrase concerns as observations or questions with a concrete suggestion, label what is blocking and what is not, never imply fault, and say what happens next (merge, rebase, re-run). A failing check is investigated before it is reported, and a transient failure is re-run rather than put on the contributor.
- `README.md` and `README.fr.md` keep the same heading structure (level and leading emoji), checked by `internal/readme`; edit both together.
- Documentation states the current behavior; it does not narrate history ("now", "again", "re-introduced") or cite PR numbers. That belongs in commit messages.

## Releases

A release is a `vX.Y.Z` tag on a commit whose `ci.yml` run is green (new feature: minor bump, fixes only: patch). `release.yml` publishes the image and creates the GitHub Release with generated notes. The version reaches the binary and the SPA only through the image build argument `APP_VERSION` (the tag); a build from the sources reports `dev`, and no version file is edited at release time.

Replace the generated list of PR titles with written release notes (`gh release edit vX.Y.Z --notes-file`), in English, for a user of the app rather than a contributor:

- A one or two sentence summary of the release first.
- `### New features`: one bullet per feature, saying what the user can now do, not how it is built.
- `### Improvements`: changes to existing behaviour, performance, UI and site.
- `### Bug fixes`: one bullet per fix, saying what was wrong from the user's side.
- `### Documentation` and `### Maintenance` (dependencies, CI) only when there is something to say; omit an empty section.
- Related PRs are merged into one bullet (a feature and its follow-up fixes read as one line), each bullet ends with its PR numbers `(#123, #124)`, and the version-sync PR is not listed.
- End with the `**Full Changelog**` compare link of the generated notes.

## Security advisories

A private project of this size does not request CVE ids: an advisory is classified, fixed, released and published without one.

- Classify each draft advisory through the API (`PATCH repos/Rem7474/AutoLedger/security-advisories/<ghsa>`): CVSS 3.1 vector, CWE, `vulnerabilities` with ecosystem `other` and package `AutoLedger`, affected range and patched version, reporter credit. The severity comes from the vector, not from the reporter's label.
- Fix on public branches from `origin/main` with normal PRs: the description states the defect and the change, never an exploit recipe. A reporter's patch keeps its authorship.
- Answer the reporter on the advisory in English, constructively (see Git and PRs). The API can create comments but not delete them: never probe the comments endpoint, and never test a write route of a deployed instance.
- Order: merge the fixes, release (fixes only: patch bump), close the pull request of each temporary private fork (`PATCH repos/<fork>/pulls/1 -f state=closed`, publication fails with 422 while it is open), then publish with `state: published`.

## Browser checks

Playwright and Chromium are available on the dev host (`PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers` in the remote environment). Run `vite preview` bound to 127.0.0.1, mock `/api/**` with `context.route`, and never `pkill -f` a pattern that also appears in your own command line.
