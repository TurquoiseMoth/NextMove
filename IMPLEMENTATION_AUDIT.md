# NextMove — Implementation Audit

**Source of truth:** `NextMoveAISpec.md` (v0.2, 30 November 2026)
**Audit started:** 6 December 2026
**Status legend:** IMPLEMENTED / PARTIAL / BROKEN / MISSING / UNVERIFIED

This is a living document. The "Initial finding" column records the state found before
correction. The "Final status" column is updated as each requirement is verified.

---

## 1. Architecture, data and persistence

| # | Spec | Requirement | Initial finding | Relevant files | Problem | Required correction | Verification | Final status |
|---|---|---|---|---|---|---|---|---|
| 1.1 | 4.2 | Small modules: domain / data / services / features / ui | PARTIAL | `app.js`, `src/` | Domain, data and calendar feature exist; task/today/settings/focus/review logic lives in a 1,500-line `app.js`. | Extract focus, review, backup and domain rules into modules; keep `app.js` as coordinator. | Inspect module boundaries; import graph. | PENDING |
| 1.2 | 4.3 | One IndexedDB database `nextmove` with `tasks`, `focusSessions`, `settings` | IMPLEMENTED | `src/data/database.js` | Stores and indexes exist (version 2). | Keep; add atomic multi-store replacement. | Open DB in DevTools; unit/E2E. | PENDING |
| 1.3 | 4.3 | Task record shape, indexes, enums | PARTIAL | `src/domain/task.js` | Legacy extra field `targetDate`; schedule validation mostly correct. | Remove `targetDate`; strict validation of every field; reject partial schedules. | Unit tests; import tests. | PENDING |
| 1.4 | 4.3 | `endAt > startAt`, no silent repair | IMPLEMENTED | `src/domain/task.js` | Present. | Keep; add tests. | Unit tests. | PENDING |
| 1.5 | 4.3 | Focus session record and active timer state per spec | PARTIAL | `app.js`, `src/data/focus-repository.js` | Timer state uses divergent field names (`durationMs`, `status`, `remainingMs`) and outcome `early-stop` instead of `ended-early`. | Move to spec field names with legacy migration; outcome `ended-early`. | Unit tests; reload E2E. | PENDING |
| 1.6 | 2.1 | Task CRUD: create/read/edit/complete/reopen/archive/restore/delete/undo/move Inbox↔scheduled | PARTIAL | `app.js` | No archive UI at all; undo works; moving works; `targetDate` allows a pseudo-state outside the spec. | Add archive/restore/delete-archived in Settings; remove date-only pseudo-schedule. | Acceptance E2E. | PENDING |
| 1.7 | 2.1 | Validate every task before saving; failed write must not report success | IMPLEMENTED | `app.js`, `src/data/task-repository.js` | Writes are awaited and errors surface in a banner. | Add stricter stored-record validation. | Unit + failure simulation. | PENDING |
| 1.8 | 4.4 | IndexedDB is the sole source of truth; no localStorage fallback | IMPLEMENTED | `app.js`, repositories | Legacy theme key is read once and removed; data is IndexedDB-only. | Keep; document legacy read. | Code inspection. | PENDING |
| 1.9 | 4.4 | Transactions, blocked/failed upgrade, quota errors surfaced | PARTIAL | `src/data/database.js` | Read/write transaction wrapper exists; `onblocked` surfaced. Quota errors flow through rejection. | Verify surfacing in UI. | E2E storage banner test. | PENDING |
| 1.10 | 4.4 | Backup export/import with schema version, validation, atomic replace, caps, confirmation, export-first | BROKEN | `app.js` | Export contains tasks only; import validates tasks only; no focus/settings; second "export first" is only a text tip; replace is tasks-only, not atomic across stores. | Build backup service, validate whole file, add confirm dialog with export-first action, replace all stores atomically. | Unit + E2E import tests. | PENDING |
| 1.11 | 4.4 | `navigator.storage.persist()` best effort, report result | MISSING | — | Not requested or shown. | Request once, show actual result in Settings app information. | Settings inspection. | PENDING |

## 2. Today, Next Move and Dayline

| # | Spec | Requirement | Initial finding | Relevant files | Problem | Required correction | Verification | Final status |
|---|---|---|---|---|---|---|---|---|
| 2.1 | 2.1 | Screen order: date header, Next Move, Dayline, Inbox, quick capture | IMPLEMENTED | `index.html` | Layout order matches. | Keep. | Visual + DOM inspection. | PENDING |
| 2.2 | 2.1 | Next Move selection: active → future → past due → empty text | IMPLEMENTED | `app.js` | Selection logic matches; tie-break uses start then createdAt. | Move to domain module and test. | Unit tests. | PENDING |
| 2.3 | 2.1 | Do not promote Inbox tasks into timed route | IMPLEMENTED | `app.js` | Inbox tasks are filtered out. | Remove `targetDate` label that implies unscheduled planning. | Unit/E2E. | PENDING |
| 2.4 | 2.1 | Dayline order and states (hollow / active / filled muted / archived excluded) | PARTIAL | `app.js`, `styles.css` | Completed tasks stay interleaved; invented branch/sub-branch layout; completed marker is green, not muted; no accessible text summary per state beyond status line. | Simplify route, move completed into a muted completed section, align markers and labels, remove branch invention. | Visual + DOM/ARIA inspection. | PENDING |
| 2.5 | 2.2 | Active marker moves on completion; short transition; works with reduced motion | PARTIAL | `app.js`, `styles.css` | Re-render moves marker; branch layout complicates; CSS reduced-motion exists. | Re-render after DB write; keep restrained CSS transition. | E2E + reduced-motion emulation. | PENDING |
| 2.6 | 2.2 | State communicated by text/labels, not colour alone | PARTIAL | `app.js` | Status text exists; waypoint aria-label exists; completed section needs explicit labels. | Add explicit "Completed" section heading and state labels. | Accessibility inspection. | PENDING |
| 2.7 | 2.1 | Completed tasks remain available but do not compete | PARTIAL | `app.js` | Completed rows are same weight inside the route. | Render completed tasks in a separate muted section. | Visual inspection. | PENDING |

## 3. Capture and task editor

| # | Spec | Requirement | Initial finding | Relevant files | Problem | Required correction | Verification | Final status |
|---|---|---|---|---|---|---|---|---|
| 3.1 | 2.1 | Required title, trimmed, max 160, no silent truncation | BROKEN | `index.html`, `src/domain/task.js` | Domain rejects >160, but the input has `maxlength="161"`, silently truncating longer input. | Remove `maxlength`; validate and show error. | Unit + E2E typing 161 chars. | PENDING |
| 3.2 | 2.1 | No schedule → Inbox; complete date+start+end → scheduled; partial rejected; overnight rejected | PARTIAL | `src/domain/task.js` | Complete/overnight handled; date-only silently becomes unscheduled with `targetDate`. | Reject any partial schedule; remove `targetDate` field and UI. | Unit tests. | PENDING |
| 3.3 | 2.1 | Past time warns; overlap warns but saves | IMPLEMENTED | `app.js` | Uses blocking `confirm`; logic correct. | Keep warning; tests. | E2E. | PENDING |
| 3.4 | 2.1 | Calendar capture prefills date/start and visible 30-min proposal, not saved until confirm | PARTIAL | `src/features/calendar/calendar-view.js`, `app.js` | Prefill works; proposal is not labelled, and 23:30 slot yields 23:59. | Add visible proposal note; keep clamping same-day. | E2E. | PENDING |
| 3.5 | 2.1 | Same editor from Today and Calendar | IMPLEMENTED | `app.js` | Shared `#task-dialog`. | Keep. | Inspection. | PENDING |
| 3.6 | 2.1 | Delete with 6-second Undo; no swipe-only destructive action | IMPLEMENTED | `app.js` | Undo toast implemented, 6 s. | Keep; ensure keyboard accessible. | E2E. | PENDING |
| 3.7 | 2.1 | Archive reversible, Archived items view from Settings | MISSING | — | No archive action, no archived view. | Add archive action and Archived list with Restore/Delete. | E2E. | PENDING |

## 4. Calendar

| # | Spec | Requirement | Initial finding | Relevant files | Problem | Required correction | Verification | Final status |
|---|---|---|---|---|---|---|---|---|
| 4.1 | 2.3 | Single-day 24-hour grid, date navigation, compact strip/month picker | IMPLEMENTED | `index.html`, `src/features/calendar/calendar-view.js` | 24-hour grid, week strip, date picker, prev/next/today. | Keep. | Visual + E2E. | PENDING |
| 4.2 | 2.3 | Hour labels, half-hour guides, tasks at real timestamps | IMPLEMENTED | calendar-view.js, styles.css | 88 px/hour, 30-min slots, minute positioning. | Verify at odd times. | Visual/E2E. | PENDING |
| 4.3 | 2.3 | Scroll to now today, first item/start otherwise | IMPLEMENTED | calendar-view.js | Implemented. | Verify via E2E scrollTop. | PENDING |
| 4.4 | 2.3 | Empty-slot capture prefilled | IMPLEMENTED | calendar-view.js | 30-min slot buttons prefill. | Add proposal note. | E2E. | PENDING |
| 4.5 | 2.3 | Overlap lanes or clear stack | IMPLEMENTED | schedule.js, styles.css | Lane algorithm and narrow-screen stack CSS. | Verify overlap rendering. | E2E. | PENDING |
| 4.6 | 2.3 | Same record as Today, no calendar DB, no drag/drop | IMPLEMENTED | calendar-view.js, app.js | Shared task store; form editing only. | Keep. | E2E. | PENDING |

## 5. Focus

| # | Spec | Requirement | Initial finding | Relevant files | Problem | Required correction | Verification | Final status |
|---|---|---|---|---|---|---|---|---|
| 5.1 | 2.4 | Presets 15/25/45, custom 1–180, start/pause/resume/finish/reset | IMPLEMENTED | `index.html`, `app.js` | Controls present. | Keep; verify. | E2E. | PENDING |
| 5.2 | 2.4 | Timestamp-authoritative timer, not decrementing interval | IMPLEMENTED | `app.js` | Remaining derived from `endsAtMs`; interval only refreshes. | Move calculation to tested domain module. | Unit tests. | PENDING |
| 5.3 | 2.4 | Persist/recover active timer after reload and visibility | IMPLEMENTED | focus-repository.js, app.js | State stored in settings; reload/visibility recovers. | Align field names, finalize expired on startup. | E2E reload/hidden tests. | PENDING |
| 5.4 | 2.4 | Pause time excluded from focus time | IMPLEMENTED | app.js | `elapsedBeforeCurrentRunMs` accumulates only active runs. | Unit tests. | PENDING |
| 5.5 | 2.4 | Natural completion exactly once; early end labeled and actual duration; reset not in Review | PARTIAL | app.js, focus-repository.js | Atomic transaction + expected id guard exists; outcome name `early-stop` differs; failed finalize retries every 5 s (can duplicate attempt but id guard prevents duplicates). | Rename outcome to `ended-early`; test exactly-once against stored data. | Unit + E2E. | PENDING |
| 5.6 | 2.4 | Atomic finalize: session write + active timer clear in one transaction | IMPLEMENTED | focus-repository.js | Single transaction re-reads sessionId. | Keep; test. | E2E + inspection. | PENDING |
| 5.7 | 2.4 | Sound disabled by default, only after gesture, no background guarantee | PARTIAL | app.js | Sound preference defaults false; context prepared on start; no explicit UI message that closed-app sound is not promised. | Add a quiet limitation note; keep gesture-only audio. | Inspection + E2E. | PENDING |
| 5.8 | 2.4 | Restrained progress indicator, not oversized black graphic | BROKEN | styles.css | `.focus-*` styles are entirely absent; the SVG renders with default fills/size, producing the oversized black timer. | Add proper scoped CSS: fixed max size, stroke-only circles, restrained ring. Root cause fixed in CSS. | Screenshot + computed size. | PENDING |
| 5.9 | 2.4 | No mascots, milestone celebrations, unnecessary animation | IMPLEMENTED | app.js, styles.css | None present. | Keep. | Inspection. | PENDING |

## 6. Review

| # | Spec | Requirement | Initial finding | Relevant files | Problem | Required correction | Verification | Final status |
|---|---|---|---|---|---|---|---|---|
| 6.1 | 2.5 | Focus minutes 7 days and 30 days | PARTIAL | app.js | Only one selected period shown at a time. | Show both totals simultaneously; selected period controls history. | Visual + unit tests. | PENDING |
| 6.2 | 2.5 | Finished sessions, tasks completed, day-by-day history from real records | PARTIAL | app.js | Calculations present; early sessions counted in minutes but not identified; `review` CSS missing so layout is unfinished. | Extract tested aggregation; label early-ended; style report. | Unit + E2E + screenshot. | PENDING |
| 6.3 | 2.5 | Correct local-date boundaries/timezone handling | PARTIAL | app.js | Local-day arithmetic used; untested. | Unit tests with fixed local dates. | Unit tests. | PENDING |
| 6.4 | 2.5 | No streaks, guilt, trophies, fake data | IMPLEMENTED | app.js, index.html | None present; but CSS unfinished. | Keep. | Inspection. | PENDING |
| 6.5 | 2.5 | Calm, finished report styling | BROKEN | styles.css | No review styles at all: unstyled lists, concatenated text, weak hierarchy. | Build report layout (summary grid, day list, spacing, typography). | Screenshot. | PENDING |

## 7. Settings and data management

| # | Spec | Requirement | Initial finding | Relevant files | Problem | Required correction | Verification | Final status |
|---|---|---|---|---|---|---|---|---|
| 7.1 | 2, 10 | Theme system/light/dark | IMPLEMENTED | app.js, styles.css | Segmented control persists in IndexedDB; system listener. | Keep; new tokens. | E2E both themes. | PENDING |
| 7.2 | 2, 10 | Sound preference in Settings | MISSING | settings | Only on Focus screen. | Add Settings sound toggle, keep Focus toggle synced. | E2E. | PENDING |
| 7.3 | 10 | JSON backup export/import | BROKEN | app.js | See 1.10. | See 1.10. | PENDING |
| 7.4 | 10 | App information | MISSING | — | No app info. | Add version, offline readiness, storage persistence status. | Visual inspection. | PENDING |
| 7.5 | 10 | Archived items view, restore, permanently delete | MISSING | — | Settings history mixes completed and archived; no archive action. | Replace with Archived items section and actions. | E2E. | PENDING |

## 8. Offline / PWA

| # | Spec | Requirement | Initial finding | Relevant files | Problem | Required correction | Verification | Final status |
|---|---|---|---|---|---|---|---|---|
| 8.1 | 5.1 | Manifest name, start_url, scope, display, colors, 192/512/maskable icons | IMPLEMENTED | `manifest.webmanifest`, `assets/icons` | Present; colors outdated vs new theme. | Update colors; verify icons. | Manifest inspection. | PENDING |
| 8.2 | 5.2 | `sw.js` precaches shell/modules/icons/offline fallback | MISSING | — | No service worker. | Implement versioned precache. | DevTools + offline E2E. | PENDING |
| 8.3 | 5.2 | Cache-first versioned statics; navigation network→cached shell; offline fallback | MISSING | — | No worker. | Implement fetch strategy. | Offline E2E. | PENDING |
| 8.4 | 5.2 | Remove obsolete caches on activate | MISSING | — | No worker. | Implement cache cleanup. | DevTools. | PENDING |
| 8.5 | 5.2, 9 | Waiting update preserves form state and asks for safe reload | MISSING | — | No worker/UI. | Add update banner + user-initiated reload. | Update E2E (simulated). | PENDING |
| 8.6 | 5.2 | Offline fallback page | MISSING | — | None. | Add `offline.html` + CSS, precached. | Offline navigation. | PENDING |
| 8.7 | 4.1 | No remote fonts/libraries/requests | IMPLEMENTED | index.html, styles.css | No remote requests; font stack references local-only names. | Keep. | Network log. | PENDING |

## 9. Visual design

| # | Spec | Requirement | Initial finding | Relevant files | Problem | Required correction | Verification | Final status |
|---|---|---|---|---|---|---|---|---|
| 9.1 | 3.1 | Paper/ink/route-marker palette, warm neutrals, blue accent, amber cues | PARTIAL | styles.css | Cool blue-gray palette, gradient background, blue-tinted surfaces, multiple gradients and shadows. | Adopt spec tokens (`#F5F4EF` etc.), warm surfaces, flat dividers, restrained shadows. | Visual + contrast check. | PENDING |
| 9.2 | 3.2 | Avoid glassmorphism, gradient blobs, card-inside-card, mascots, generic motivation | PARTIAL | styles.css | Gradient backgrounds, elevated cards, gradient primary buttons, flip-clock decoration. | Remove gradient page/card/button styling; keep restrained split-flap clock or simplify it. | Visual inspection. | PENDING |
| 9.3 | 3.3 | Responsive phone/tablet/desktop/landscape, no horizontal overflow | PARTIAL | styles.css | Breakpoints exist; focus/review unstyled and calendar dense. | Add consistent responsive rules; verify at widths. | Playwright viewport screenshots. | PENDING |
| 9.4 | 3.3 | Touch targets ≥44–48 px | PARTIAL | styles.css | Most controls ≥44; branch badges/small buttons vary. | Normalize hit areas. | Inspection/computed styles. | PENDING |
| 9.5 | 10 | Fix Focus oversized graphic, Review typography/spacing, excessive empty space, inconsistent controls | BROKEN | styles.css | Focus and Review sections have no styles. | Fix via new design system. | Screenshots. | PENDING |

## 10. Accessibility and security

| # | Spec | Requirement | Initial finding | Relevant files | Problem | Required correction | Verification | Final status |
|---|---|---|---|---|---|---|---|---|
| 10.1 | 8 | Semantic HTML, landmarks, headings | IMPLEMENTED | index.html | Main/nav/sections/headings present. | Keep. | Accessibility inspection. | PENDING |
| 10.2 | 8 | Accessible labels for icon controls | IMPLEMENTED | index.html, app.js | Most have `aria-label`. | Audit dynamically generated buttons. | Playwright accessible names. | PENDING |
| 10.3 | 8 | Keyboard navigation, visible focus, dialog focus handling/restoration, Escape | PARTIAL | app.js, styles.css | Native dialogs + focus restore; Escape closes; calendar works; focus area inputs. | Verify; add import dialog handling. | Keyboard E2E. | PENDING |
| 10.4 | 8, 3.3 | Reduced motion support | IMPLEMENTED | styles.css | Global reduced-motion override. | Keep; test. | Emulation. | PENDING |
| 10.5 | 8 | Polite live-region announcements, no per-second announcements | IMPLEMENTED | index.html, app.js | Live region exists; timer not announced per second. | Keep. | Inspection. | PENDING |
| 10.6 | 3.1 | WCAG AA contrast | UNVERIFIED | styles.css | Old palette not checked; focus/review unstyled. | Verify new tokens with contrast calculations. | Unit contrast check/manual. | PENDING |
| 10.7 | 7.2 | Treat titles/imports as untrusted; textContent only; no eval/inline handlers | IMPLEMENTED | app.js | Mostly textContent; no eval/inline handlers. | Keep; strict import validation. | Static search + E2E XSS strings. | PENDING |
| 10.8 | 7.3 | Restrictive CSP, no camera/mic/analytics | MISSING | index.html | No CSP. | Add meta CSP (header where supported documented). | DevTools console. | PENDING |
| 10.9 | 9 | Failure states designed: empty title, invalid schedule, overlaps, past time, double completion, storage fail, blocked upgrade, etc. | PARTIAL | app.js | Many handled; storage failures surfaced; blocked upgrade message; modal warnings use `confirm`. | Keep/verify all. | E2E negative tests. | PENDING |

## 11. Verification and tests

| # | Spec | Requirement | Initial finding | Relevant files | Problem | Required correction | Verification | Final status |
|---|---|---|---|---|---|---|---|---|
| 11.1 | 14 | Automated tests for important domain logic | MISSING | — | No tests or test command. | Add dependency-free Node test suite + scripts. | `npm test` output. | PENDING |
| 11.2 | 14 | Browser verification of task, timer, backup, offline, accessibility scenarios | MISSING | — | No automation. | Add Playwright E2E script using available browser. | Test output + screenshots. | PENDING |
| 11.3 | 14 | Manual checks explicitly identified | MISSING | — | — | Document outstanding manual checks in final report. | Report review. | PENDING |

---

## Priority order for correction

1. Data reliability and task validation (1.3, 1.6, 3.1, 3.2, 7.5).
2. Today/Next Move/Dayline/Inbox behaviour (2.4–2.7).
3. Calendar consistency (4.x verification).
4. Focus correctness and rendering (5.2–5.8).
5. Review correctness and styling (6.x).
6. Backup/restore (1.10, 7.3).
7. Offline PWA (8.x).
8. Visual polish and accessibility verification (9.x, 10.x).

## Known constraints

- Manual verification on a physical phone, iOS Safari, and screen readers cannot be performed
  from this environment; these will be listed as outstanding manual checks.
- Service-worker install/update and offline behaviour are tested in Chromium via Playwright.

## Final verification state

**Audit refresh:** 6 December 2026

The implementation is substantially complete. The existing 47 unit tests pass, and the existing
Playwright end-to-end suite covers capture, scheduling, editing, completion, reopening, archive/
restore, delete/undo, focus recovery and finalization, review, themes, backup, offline reload,
mobile overflow, and console/CSP failures.

Data and PWA hardening completed during this audit:

- Database upgrades now ensure the required task and focus-session indexes on existing and new stores.
- Full backup replacement now replaces the complete settings store atomically, clearing stale active
  timer state when a backup replaces the dataset.
- Service-worker shell cache advanced to `nextmove-v2`.
- Waiting updates now warn before a reload if the task, settings, or import dialog contains open state.

Final status for the audited areas:

| Area | Status | Evidence |
|---|---|---|
| Architecture and IndexedDB | IMPLEMENTED | Strict stores, repositories, transactions, migration/index repair, 47 unit tests |
| Today, Next Move and Dayline | IMPLEMENTED | Selection and route behavior covered by unit and E2E tests |
| Capture and task editor | IMPLEMENTED | Validation and shared Today/Calendar editor; unit and E2E coverage |
| Calendar | IMPLEMENTED | Single-day grid, real timestamps, overlap lanes, slot prefill |
| Focus | IMPLEMENTED | Timestamp authority, pause/resume, reload recovery, atomic exactly-once finalization |
| Review | IMPLEMENTED | Real task/focus records, fixed 7/30-day totals, local-day history |
| Settings and backup | IMPLEMENTED | Theme, sound, archived items, export/import, atomic replacement |
| Offline PWA | IMPLEMENTED | Manifest, precache, navigation fallback, cache cleanup, update reload banner |
| Visual and responsive design | IMPLEMENTED | Restrained Focus ring, finished Review layout, phone/tablet/desktop styles |
| Accessibility and security | PARTIAL | Semantic UI, keyboard flows, reduced motion, CSP, text rendering verified; screen-reader and physical-device behavior remains manual |

## Outstanding manual checks

- Final visual/sign-off on iOS Safari and Android physical devices.
- Native screen-reader traversal with VoiceOver and TalkBack.
- Storage persistence behavior across browser-clearing and device-pressure scenarios.
- Real suspended-tab/closed-app behavior, especially whether audio and vibration occur; the UI
  explicitly reports that the app cannot guarantee closed-app alarms.

## Final product pass

**Updated:** 6 December 2026

The final product pass retained the existing application behavior and made the following
release-oriented improvements:

- Replaced the decorative split-flap clock with a compact, useful 24-hour current-time readout.
- Added one locally bundled display font: Atkinson Hyperlegible, used selectively for headings
  and prominent numerals. Existing system text remains the general interface font.
- Added a dependency-free static development server and deployment instructions.
- Added representative responsive-width and reduced-motion browser coverage.
- Preserved the service-worker shell and the existing offline-first architecture.

The complete specifications in `NextMoveAISpec.md` remain the final contract. Nice-to-have
.ics export and vibration feedback are optional and are not required to preserve core Release 1
behavior.

## Final compliance table

| Release area | Status | Final evidence |
|---|---|---|
| Architecture and domain boundaries | PARTIAL | Domain, repositories, services, and focus/review/calendar features are separated; `app.js` remains the largest composition/controller file and could be reduced further. |
| IndexedDB task architecture | PASS | Three stores, strict canonical task validation, transactions, migration/index repair, and atomic backup replacement. |
| Today, Next Move, and Dayline | PASS | Unit and browser coverage verifies active/future/past selection, Inbox separation, completion/reopen, archive, and route state. |
| Calendar | PASS | Single-day grid, real timestamps, overlap lanes, date navigation, slot prefill, and shared task records. |
| Focus timer | PASS | Timestamp authority, pause/resume, reload recovery, reset, early completion, natural completion, and exactly-once transaction finalization. |
| Review | PASS | Seven/30-day real focus totals, selected-period task totals, early-ended sessions, and local-day history. |
| Settings and backup | PASS | Themes, sound synchronization, archived items, complete export/import validation, export-before-confirm prompt, and atomic replacement. |
| Offline PWA | PASS | Installable manifest, precache, cache cleanup, navigation fallback, offline reload, and update banner behavior. |
| Visual design and typography | PASS | Local Atkinson Hyperlegible font, restrained current-time display, Focus ring, Review layout, warm palette, and responsive rules. |
| Accessibility and security | PARTIAL | Semantic controls, keyboard flows, live region, reduced motion, CSP, text rendering, and labels pass automated checks; native screen-reader/manual-device verification remains outstanding. |
| Deployment preparation | PASS | Static-server script and `DEPLOYMENT.md` document deployment, MIME types, HTTPS, service-worker updates, and offline verification. |
| Responsive browser matrix | PASS | Automated 360, 390, 430, 768, 1024, 1280, and 1440 px checks found no horizontal overflow. |
| Physical-device and platform behavior | NOT TESTED | iOS/Android Home Screen behavior, native screen readers, storage pressure, and closed-app alarms cannot be demonstrated in this environment. |

## User-requested follow-up

- Pulse Grid has been separated into the standalone `../PulseGrid` project with its own
  repository, storage, and offline app shell. Its former NextMove integration was removed;
  existing browser scores are not migrated.
- Today tasks support daily, weekly, and custom day/week recurrence to fit study routines. The
  next occurrence is created atomically with completion, only after completion, in the existing
  `tasks` store. Reopening an occurrence does not create another one; missed dates are skipped
  rather than backfilled.
- Quick capture and scheduling were streamlined: Today's Inbox includes inline quick capture
  (unscheduled by default), and each Inbox task has a `Schedule` button that opens the task
  editor prefilled with a suggested free 30-minute slot requiring explicit user confirmation.
  Task rows and Inbox items use clear outlined cards inspired by the visual reference.
- Appearance retains `system` / `light` / `dark` modes without an alternate clock style, removes
  alternate icon artwork choices, and expands the accent system to eight palettes (`#5DD1CF` Aqua
  default, Blue, Amber, Violet, Green, Rose, Coral, Slate) in `src/domain/appearance.js`. The
  selected accent tints `theme-color` and the original NextMove SVG artwork in-app and in the
  browser tab, with an explicit note in Settings that installed Home Screen icons may remain
  cached by the platform.
- Added a brief, skippable three-step onboarding dialog (`onboardingComplete` stored in IndexedDB
  and preserved across backup replacement).
- Added quiet, throttled service-worker update checks (`sw.js` cache `nextmove-v8`, precaching all modules including `src/ui/dom.js`, `src/services/appearance-service.js`, and `src/services/pwa-service.js`), reload blocking while dialogs are open so unsaved work is protected, and `beforeinstallprompt` install handling with honest platform guidance when native install prompts are unavailable.
- Integrated crisp ink-outlined task cards, soft tonal Calendar event blocks with dashed half-hour grid lines, day-first week strip chips, and circular outlined dialog close buttons inspired by the visual reference into NextMove's warm paper-and-ink design system, while cleaning up `app.js` and removing unused alternate icon SVGs.
- Added a Focus **Break** mode (`5 / 10 / 15` min presets or `1–60` min custom, persisted across reload without polluting Review's Focus history, with one-tap post-session `Take a 5 min break` / `Back to Focus` transitions) and redesigned `#focus-clock` into a calibrated 60-tick route chronometer dial with a live target end-time readout (`Ends HH:MM`).
- `NextMoveAISpec.md` was updated to reflect these confirmed product decisions.

### Latest verification results

- **Unit tests (`npm test`):** 58 passed, 0 failed (`node --test "tests/unit/*.test.js"`), covering
  task validation, recurrence, schedule/Next Move/overlap lanes, focus timer recovery/break mode/
  exactly-once completion, review aggregation, schema-v1/v2 backup export/import including accent
  defaults, and PWA `manifest.webmanifest` + `sw.js` `APP_SHELL` completeness.
- **Browser E2E (`npm run test:e2e`):** All 29 Playwright Chromium steps passed, covering 3-step
  onboarding completion/skip and reload persistence, non-autofocus startup, inline Inbox capture
  and validation, `N` shortcut and `#capture-button` focus behavior, schedule slot suggestion
  confirm/cancel, daily recurrence, archive/restore, delete/undo, Focus chronometer dial ticks,
  reload recovery, early/natural completion, Break mode persistence and Review exclusion, Review
  totals, all 8 accent palettes across light/dark themes and tinted SVG icon, schema-v2 backup
  export/import (including legacy v2 without `accentColor` and `onboardingComplete` preservation),
  `beforeinstallprompt` flow, update-reload dialog guard, full `APP_SHELL` HTTP 200 and offline
  service-worker reload, zero console/page/request/CSP errors, reduced-motion layout, and
  responsive widths (360–1440 px desktop and 390×844 mobile).
- **Remaining platform-only manual checks:** Physical iOS Safari and Android Home Screen install /
  cached-icon behavior, native screen-reader traversal (VoiceOver/TalkBack), real storage-pressure
  eviction, and closed/suspended-app audio behavior.
