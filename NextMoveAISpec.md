# NextMove — Product, UX & Technical Specification

**Version:** 0.2 — reviewed and corrected draft  
**Date:** 30 November 2026  
**Status:** Implementation source of truth for the first release  
**Platform:** Vanilla HTML, CSS, and JavaScript; offline-first PWA  
**Scope:** A focused personal planner, not a project-management suite

---

## 0. Executive decision

NextMove should do three things reliably:

1. Capture a task before it is forgotten.
2. Give a task a real place in the day when the user is ready to schedule it.
3. Make the next unfinished task obvious without turning productivity into a game.

The original plan tries to ship a planner, calendar, timer, reminder system, camera attachment tool, streak tracker, and three arcade games in ten days. That is not a realistic first-release scope. It also relies on background notification behaviour that a browser-based app cannot promise across devices.

**The first release contains four areas: Today, Calendar, Focus, and Review.** The three mini-games, camera attachments, advanced reminders, and collectible garden are postponed. The product gets its personality from one small interaction system called **The Dayline**, not from a busy mascot or a collection of animations.

The app is local-first. It does not have accounts, cloud sync, remote analytics, or a server-side task database. The user must be able to export a backup because browser storage is not a permanent backup.

## 1. Product definition

### 1.1 Product promise

**NextMove helps a person see what needs doing, decide when it belongs, and move to the next task.**

It is designed primarily for students managing classes, study routines, and assignments—while remaining broadly useful for personal tasks and daily responsibilities—on a phone or laptop. It should remain useful with no internet connection after the first successful load.

### 1.2 Product principles

- **Capture is cheap.** A title is enough to save an unscheduled task.
- **Scheduling is deliberate.** A task is not assigned an invented time just because it was created.
- **One record, several views.** Today and Calendar read the same task records; there is no second calendar copy to keep synchronized.
- **Completion is reversible.** Accidental taps can be undone.
- **The app does not nag.** No guilt language, fake urgency, streak-shaming, or unsolicited motivational messages.
- **Offline means usable, not merely installable.** Core task and timer screens must work without a network after the app shell has been cached.
- **Honest limitations beat fake reliability.** A timer can recover its elapsed state after a reload, but a pure offline PWA cannot promise to wake a closed or suspended phone app at an exact time.

### 1.3 Explicit non-goals for release 1

- Multi-user accounts, sign-in, cloud synchronization, or collaboration.
- Google Calendar or Apple Calendar two-way synchronization.
- Complex reminders, location triggers, or push infrastructure.
- Project boards, dependencies, labels, priorities, subtasks, or team workflows.
- Image attachments and camera capture.
- A mascot with multiple animated moods.
- The three proposed canvas mini-games.
- Points, streak penalties, collectible badges, or a virtual garden.

These are not bad ideas in isolation. They are excluded because they add independent systems that do not improve the core capture → schedule → focus → complete loop enough to justify their first-release cost.

## 2. Information architecture

The main navigation has four destinations:

| Destination | Job | Primary action |
|---|---|---|
| **Today** | See the next task, today's plan, and the unscheduled Inbox | Add a task |
| **Calendar** | Inspect and change the date of scheduled tasks | Choose a date or time slot |
| **Focus** | Run a study/work countdown | Start a focus session |
| **Review** | See completed tasks and actual focus time | Review the last 7 or 30 days |

Settings live behind a small settings control, not as a fifth tab. They contain theme (`system`, `light`, `dark`), accent color, sound, archived items, JSON backup/restore, install guidance, and app information.

A brief, skippable three-step onboarding introduces Inbox capture, Dayline scheduling, and Next Move / Focus on first launch when no tasks exist yet, and remembers completion in IndexedDB.

### 2.1 Today

Today is the default landing screen.

Its order is:

1. **Date header** — current date, a quiet control to move to another day, and a 24-hour current-time readout.
2. **Next Move** — one compact row showing the next open scheduled task using the selection rules below. It may be labelled “In progress” or “Past due”; show “No open scheduled tasks” only when none remain. Do not invent suggestions.
3. **Today's Dayline** — scheduled tasks arranged chronologically.
4. **Inbox** — inline quick capture (unscheduled by default) plus open tasks without a schedule, each with a direct `Schedule` action.
5. **Quick capture** — inline Inbox capture and a New task control (`N` opens the full task editor anywhere; on Today, the floating control scrolls to and focuses inline Inbox capture), without stealing keyboard focus on page load.

A task row displays its title, time when scheduled, and completion control. Tapping the title opens an editor. Completing it updates every view because all views use the same stored record. A completed task remains available in the day's completed section, but it should not visually compete with open work.

**Next Move selection rule**

1. If one or more open tasks contain the current time (`startAt <= now < endAt`), select the one with the earliest `startAt`; break ties by creation time and label it “In progress”.
2. Otherwise, select the earliest open task whose `startAt` is in the future.
3. If no future task exists but open scheduled tasks remain in the past, select the earliest such task and label it “Past due”. Do not hide it or claim the day is clear.
4. Show “No open scheduled tasks” only when no open scheduled task remains. Inbox tasks remain visible in Inbox but are not silently promoted into the timed route.

**Capture rules**

- Title is required. Trim leading/trailing whitespace; reject a title that is empty after trimming.
- The title limit is 160 characters. Do not silently truncate it.
- Notes are optional and can be omitted from the first release if they delay the core flow.
- No date/time selected → save as an open Inbox task.
- A complete date + start time + end time on the same local date → save as a scheduled task. Overnight tasks are not supported in release 1; require the end time to remain on the selected date.
- A partial schedule is not silently accepted. Ask the user to finish it or clear it.
- When capture or scheduling is opened from Calendar or an Inbox task's `Schedule` action, prefill the selected date and start time (tapped slot on Calendar, or the next free 30-minute slot from Inbox). Prefill a visible 30-minute end time as a suggestion, and never save until the user confirms.
- A past time may be saved after a clear warning; it is not silently moved to another day.
- Overlapping tasks are allowed. Warn about the overlap, but do not block it: real schedules can contain concurrent classes or commitments.
- Scheduled tasks support daily, weekly, and custom day/week recurrence to fit study routines. The next occurrence is created atomically only when the current occurrence is completed, skipping missed dates rather than generating overdue duplicates.

**Task actions**

- Complete / reopen.
- Edit title and schedule.
- Move between Inbox and scheduled state by adding or clearing the schedule.
- Archive to remove an item from active views without permanently destroying it. Provide an **Archived items** view from Settings with Restore and Delete actions.
- Delete with a short Undo action. A destructive action must not be triggered by a swipe alone.

A completion action should update the database first, then update the UI. If storage fails, keep the item visible and show a specific save error; do not pretend the action was saved. Delete may remove the record immediately, but keep a snapshot for a 6-second Undo window; Undo writes that snapshot back. Undo is not promised after a reload. Archive is the durable, reversible alternative.

### 2.2 The Dayline — signature interaction

The Dayline is the app's distinctive visual feature.

It is a fine vertical route line running beside the ordered task list. Each scheduled task is a waypoint on that route:

- Open future task: hollow marker.
- Current/next task: one clear active marker with a short connector accent.
- Completed task: filled marker and muted text.
- Archived task: not shown in the active route.
- Unscheduled Inbox task: listed separately, not placed at an invented point on the route.

When a task is completed, the active marker moves to the next open scheduled task. Use a short transition (roughly 120–180 ms) rather than a bounce, fireworks, or a full-screen celebration. The route must still make sense with animation disabled.

The Dayline is a visual navigation aid, not a score, progress percentage, or claim that the user is “behind”. Task state must also be communicated with text and accessible labels; colour and position alone are insufficient.

### 2.3 Calendar

Release 1 uses a **single-day time grid** plus a compact date/month navigator. Do not build Day, 3-Day, Week, and Month modes in the first sprint.

- Display a 24-hour vertical timeline with hour labels and subtle half-hour guides.
- Select a date from a compact date strip or month picker.
- Scroll initially to the current time when viewing today; for another date, scroll to the first scheduled item or the start of the visible day.
- Scheduled tasks appear at their stored start/end times.
- Tapping an empty time opens the task editor with that date and start time filled in and a visible 30-minute proposed duration.
- Tapping a task opens the same editor used from Today.
- If two tasks overlap, render them in separate narrow lanes where space permits; on narrow screens, show a clear overlap stack instead of drawing one task over another invisibly.
- Calendar changes update the task record. There is no separate calendar database and no claim of external calendar synchronization.
- Do not implement drag-and-drop in release 1. Editing a task through a form is easier to make accessible and less error-prone.

The 24-hour grid is a view of tasks, not a calendar-event import system. All-day events and external calendar sync remain outside the first-release data model; recurring tasks appear on the calendar as their current stored occurrence.

### 2.4 Focus

Focus is a small timer, not a full ambient productivity suite.

**Controls**

- Mode selector: **Focus** (presets 15, 25, 45 min; custom 1–180 min) and **Break** (presets 5, 10, 15 min; custom 1–60 min).
- Start, pause, resume, finish early (`Finish early` / `End break`), and reset, plus quick one-tap transitions after natural completion (`Take a 5 min break` / `Back to Focus`).
- Break timers use the same timestamp-authoritative recovery across reloads, but clear without writing into `focusSessions` so rest intervals never inflate Focus totals in Review.
- Optional sound toggle. Sound is enabled by default in preferences and only plays after a user gesture has unlocked Web Audio while the app is open.
- Optional vibration only when the browser exposes the Vibration API; never make vibration a required completion signal.

**Timer correctness**

Do not implement the timer by decrementing a counter once per second and trusting that interval. Store the intended end timestamp and derive the displayed remaining time from the current clock:

`remainingMs = max(0, endsAtMs - Date.now())`

An interval may refresh the display, but it is not the source of truth. On pause, store the remaining duration. On resume, create a new end timestamp. On reload or return from a hidden tab, recalculate from stored timestamps.

A session that reaches zero must be finalized exactly once. Guard against duplicate completion caused by multiple renders, reloads, or visibility changes. In one IndexedDB transaction, write the final session record and clear the active timer state; this makes recovery idempotent. A timer that expires while the app is suspended can be recognized as expired when the app next runs, but the app cannot promise that a sound or notification played at the exact time.

A session ended early is recorded as an early stop with its actual elapsed duration; it must not be represented as a full completed preset. Pause time must not count as focus time. Reset/cancel does not add focus time to Review.

**Timer feedback**

- Use one restrained completion sound only after the user has enabled sound and the browser has successfully started an audio context from a user gesture.
- Do not play sound automatically on page load.
- Do not use a mascot transformation at every 25% milestone. A calibrated chronometer dial with a route-marker indicator and target end-time readout (`Ends HH:MM`) fits NextMove's editorial paper-and-ink identity cleanly.
- The completion message should state the fact, e.g. `Session complete · 25 min`.

### 2.5 Review

Review reports activity; it does not judge it.

Show:

- Focus minutes for the last 7 days and last 30 days.
- Number of finished focus sessions.
- Number of tasks completed in the selected period.
- A simple day-by-day history.

No streak counter, broken-streak warning, “you failed yesterday” language, or fake trophy count. Empty days remain empty; they are not failures.

## 3. Visual and interaction design

### 3.1 Art direction: paper, ink, and a route marker

The interface should feel like a thoughtfully laid-out field notebook, not a reskinned Google Calendar or a generic AI dashboard.

Use:

- Warm neutral surfaces and dark readable text.
- Coordinated accent palettes (Aqua `#5DD1CF` by default, plus Blue, Amber, Violet, Green, Rose, Coral, and Slate) for the active route, primary actions, `theme-color`, and the original NextMove icon in-app and in the browser tab. Note honestly in Settings that installed Home Screen icons may remain cached by the platform from when the app was added.
- Muted amber only for time/attention cues; red only for destructive or error states.
- Clear outlined task cards with crisp ink borders (`--line-strong`), soft tonal schedule blocks on Calendar, dashed half-hour grid lines, and restrained shadows rather than stacked floating cards.
- Locally bundled Atkinson Hyperlegible for display headings and prominent numerals, paired with the system UI sans-serif stack for general copy.
- Consistent spacing, subtle motion (honoring `prefers-reduced-motion`), and a small set of corner radii.

Implemented default palette tokens (validated at ≥4.5:1 contrast across all 8 accent palettes in both light and dark themes):

| Token | Light theme | Dark theme | Use |
|---|---|---|---|
| `--bg` | `#F5F4EF` | `#151916` | Page background |
| `--surface` | `#FFFFFF` | `#202722` | Main surfaces |
| `--text` | `#202521` | `#F1F3EF` | Primary text |
| `--muted` | `#59625B` | `#ADB7AF` | Secondary text |
| `--line` | `#DADCD6` | `#39443C` | Dividers and card outlines |
| `--accent` | `#5DD1CF` | `#5DD1CF` | Default accent (Aqua) for primary controls and route markers |
| `--accent-strong` | `#155E5C` | `#9CE9E5` | High-contrast accent text and active borders |
| `--accent-soft` | `#E1F5F2` | `#214342` | Subtle active surface |
| `--warning` | `#7A5210` | `#F0C36A` | Time warnings |
| `--danger` | `#A33F39` | `#F08D84` | Delete and error |

Do not use a colour as the only indicator of task state. Check text contrast against WCAG AA targets: 4.5:1 for normal text and 3:1 for large text and meaningful UI graphics. Verify the final values with a contrast checker after implementation.

### 3.2 Avoid these design habits

- No handwritten font for every task row; it reduces scan speed and quickly looks decorative.
- No generic sprout/slime mascot with animated eyes as the primary identity.
- No gradient blobs, glassmorphism, excessive pill badges, or card-inside-card layouts.
- No bounce on every checkbox, wiggle on every delete, or confetti for routine completion.
- No motivational filler such as “You're crushing it!” or “Every step makes you unstoppable.”
- No imitation of Google Calendar's exact visual language. Borrow only familiar interaction patterns where useful.

### 3.3 Responsive behaviour

- **Phone:** one-column content, bottom navigation, full-width capture sheet, safe-area padding, and no horizontal calendar overflow.
- **Tablet:** wider content with a readable maximum width; Today may use a main column and a narrower Inbox column.
- **Desktop:** left navigation rail and a centered content region; do not stretch task rows across the full monitor.
- Respect the on-screen keyboard. Do not autofocus the task field on initial load or place the only Save button behind the keyboard.
- Primary controls should have at least 48 × 48 CSS-pixel hit areas where practical; never go below 44 × 44 without a strong reason.
- Provide visible keyboard focus, proper labels, and reduced-motion support.

## 4. Technical architecture

### 4.1 Stack and constraints

- HTML5, CSS, and native JavaScript ES modules.
- No frontend framework, bundler, runtime dependency, analytics package, or remote UI library in release 1.
- Native IndexedDB through a small tested helper module. Do not add a wrapper solely to save a few lines; if a wrapper is later introduced, keep it isolated behind the repository interface.
- Cache API + service worker for the app shell.
- Web Audio API for optional synthesized sounds.
- No external fonts, audio files, image CDNs, or remote API calls in the core application.

Development may use a local static server. Service workers and several browser APIs require a secure context: use HTTPS in deployment and `localhost` during local development. `file://` is not a supported way to run the PWA.

### 4.2 Suggested project structure

```text
/
├── index.html
├── manifest.webmanifest
├── sw.js
├── offline.html
├── assets/
│   └── icons/
│       ├── icon-192.png
│       ├── icon-512.png
│       └── icon-maskable-512.png
├── src/
│   ├── app.js
│   ├── config.js
│   ├── data/
│   │   ├── database.js
│   │   ├── task-repository.js
│   │   ├── focus-repository.js
│   │   └── migrations.js
│   ├── domain/
│   │   ├── task.js
│   │   ├── schedule.js
│   │   └── focus-session.js
│   ├── features/
│   │   ├── today/
│   │   ├── calendar/
│   │   ├── focus/
│   │   └── review/
│   ├── services/
│   │   ├── backup-service.js
│   │   ├── audio-service.js
│   │   └── timer-service.js
│   └── ui/
│       ├── navigation.js
│       ├── dialog.js
│       ├── toast.js
│       └── dayline.js
└── styles/
    ├── tokens.css
    ├── base.css
    ├── layout.css
    └── components.css
```

Keep the modules small, but do not create a file for every trivial function. The important boundary is that domain rules do not depend on the DOM, and data access does not make UI decisions.

**Responsibilities**

- `domain/`: pure validation, scheduling rules, ordering, and timer calculations.
- `data/`: IndexedDB opening, schema upgrades, transactions, and repository operations.
- `services/`: backup/export, sound, and timer lifecycle.
- `features/`: screen-specific rendering and event wiring.
- `ui/`: reusable visual controls and the Dayline.
- `app.js`: initialize storage, register the service worker, load state, and mount navigation.

Avoid a giant `app.js`, global mutable task arrays, or feature modules that write directly to IndexedDB in several different ways.

### 4.3 Data model

Use one IndexedDB database, for example `nextmove`, with a schema version and stores for `tasks`, `focusSessions`, and `settings`. Give `tasks` indexes for `status` and scheduled start time, `focusSessions` an index for `startedAt`, and `settings` a stable key for the singleton preferences/active-timer record.

**Task record**

```js
{
  id: "uuid",
  title: "Revise PHY 101 notes",
  status: "open", // "open" | "completed" | "archived"
  schedule: null,  // or { startAt: 1796050800000, endAt: 1796052600000, timeZone: "Africa/Lagos" }
  createdAt: 1796040000000,
  updatedAt: 1796040000000,
  completedAt: null
}
```

Rules:

- An `open` task with `schedule: null` belongs to Inbox.
- An `open` task with a schedule belongs to the calendar and Dayline.
- A `completed` task may retain its schedule so the calendar can show where the work happened.
- An `archived` task is hidden from normal active views but remains stored until the user explicitly deletes it.
- `startAt` and `endAt` are Unix timestamps in milliseconds. Format and edit them in the device's current local time zone. `timeZone` records the IANA zone used when the schedule was created for reference/export; the timestamps remain the source of truth. If the device time zone changes, the displayed local date/time may shift while the scheduled instant stays the same.
- Require `endAt > startAt`. Do not silently repair invalid intervals.

**Focus session record**

```js
{
  id: "uuid",
  startedAt: 1796040000000,
  endedAt: 1796041500000,
  plannedSeconds: 1500,
  actualSeconds: 1500,
  outcome: "completed" // "completed" | "ended-early"
}
```

`actualSeconds` is accumulated from active timer segments only; paused time is excluded. The active timer state must preserve enough information to resume safely:

```js
{
  sessionId: "uuid",
  plannedMs: 1500000,
  state: "running", // "running" | "paused"
  startedAtMs: 1796040000000,
  runStartedAtMs: 1796040000000, // null while paused
  endsAtMs: 1796041500000,       // null while paused
  elapsedBeforeCurrentRunMs: 0,
  pausedRemainingMs: 1500000      // used while paused
}
```

On pause, add the current run segment to `elapsedBeforeCurrentRunMs` and store the remaining duration. On resume, create a new `runStartedAtMs` and `endsAtMs`. On early finish, calculate actual time as accumulated active time plus the current active segment, if any. On natural completion, record the planned duration and the intended deadline as the end time. Persist the active timer state after each start, pause, and resume transition.

A cancelled/reset session is not added to Review. An early-ended session may contribute its actual duration, but must be labeled as an early stop rather than a completed preset.

**Settings record**

Store only small preferences: theme (`system`, `light`, `dark`), accent color (`#5DD1CF` default or one of the 8 supported palettes), sound enabled/disabled (on by default), `onboardingComplete` boolean, and the active timer recovery state described above. Do not store secrets. Older schema-v2 backups without `accentColor` default safely to `#5DD1CF`, and backup replacement preserves `onboardingComplete`.

### 4.4 Persistence rules

- IndexedDB is the source of truth; the DOM is a rendered view of database state.
- Use transactions for changes that affect more than one record.
- Wait for a write transaction to complete before showing a saved state.
- Handle `QuotaExceededError`, blocked database upgrades, unavailable storage, and transaction failures visibly.
- Version the database and implement migrations before changing store/index structure.
- Do not silently fall back to `localStorage` and pretend it is equivalent. If IndexedDB is unavailable, show a clear error and explain that changes cannot be safely saved.
- Request `navigator.storage.persist()` only as a best-effort improvement. Check the returned boolean and report the actual result in Settings if shown. Browser approval is not guaranteed.
- Provide JSON export and import. Include a schema version and validate the entire import before writing anything. Release 1 import replaces the current dataset only after an explicit confirmation; offer an export of the current data first. Do not implement a merge mode until duplicate and conflict rules are defined.

Browser storage quotas vary. IndexedDB is not subject to one universal 5 MB limit, and persistence permission does not protect against the user clearing site data, device loss, or every form of storage failure. Backup is a product requirement, not an optional polish task.

### 4.5 Timer persistence details

The active timer state and focus history must agree. A pause/resume cycle must not inflate the recorded focus duration. Use one transaction when completing a timer to write the final `focusSessions` record and clear the active timer from `settings`. Inside that transaction, re-read and verify the active `sessionId` so a second tab or duplicate completion cannot write the same session twice. If the browser closes between those operations, the transaction must either commit both changes or neither. On startup, recover the active timer and reconcile it against `Date.now()` before rendering Focus.

The timer is a wall-clock countdown. Manually changing the device clock while a session is active can affect its remaining-time calculation; do not market it as a certified stopwatch or alarm clock.

## 5. Offline and PWA implementation

### 5.1 Manifest

Use `manifest.webmanifest` with:

- `name` and `short_name`.
- `start_url` and `scope` set to the app root.
- `display: "standalone"`.
- `background_color` and `theme_color`.
- Standard 192 × 192 and 512 × 512 icons.
- A separate maskable icon asset with enough safe-area padding.

Do not force portrait orientation in the manifest. The app should work in landscape and on tablets; orientation locks are not a dependable cross-device layout strategy.

### 5.2 Service worker strategy

The service worker exists to cache the app shell. It is not a permanently running background process.

- Precache the HTML shell, CSS, JavaScript modules, manifest, icons, and offline fallback during installation.
- Use versioned cache names.
- Use cache-first for local, versioned static assets.
- Use a navigation strategy that tries the network and falls back to the cached shell/offline page. Do not let a failed network request strand an already-installed user on a blank screen.
- Cache only approved same-origin application assets. Do not cache arbitrary user data or unknown cross-origin responses.
- Delete obsolete app-shell caches during activation.
- Handle service-worker updates quietly and deliberately. Check for updates on startup (throttled), reconnect, window focus, and visibility return. If a new version is waiting, notify the user and let them reload at a safe point—disabling the reload control while task, settings, import, or onboarding dialogs are open so unsaved work is never discarded.
- Support browser install prompts (`beforeinstallprompt`) when offered by the browser; never promise silent installation, and provide clear manual Home Screen guidance otherwise.
- Test the first installation, update path, offline reload, and recovery from a failed cache install.

Offline is available only after the user has successfully loaded the app at least once and the required assets have been cached. A first-time visit with no connection cannot download an app that the device has never seen.

### 5.3 Performance

Do not claim “boots in under 100 ms” without measurement on named target devices. Keep the initial app shell small, avoid external requests, defer nonessential screens, and measure load/interaction on a lower-end Android phone and the target laptop. A system font is preferable to making first launch depend on downloading or caching a custom font.

## 6. Timer, sound, vibration, and notifications: real platform limits

This section is intentionally strict because false alarm guarantees would make the app unreliable.

### 6.1 Timer behaviour

The timer's state is stored as timestamps and recovered when the app opens. `setInterval()` or `setTimeout()` may refresh the display while the page is active, but neither is the authoritative timer. Background tabs can have timers throttled, and the browser or operating system can suspend or terminate the app.

When the app becomes visible again, recalculate the remaining time from the stored deadline. If it has passed, finalize the session once and show the completion state. This is recovery, not proof that the device made a sound at the deadline.

### 6.2 Sound

Browsers commonly block programmatic audio until a user interacts with the page. Create or resume the `AudioContext` from a clear user gesture such as enabling sound or starting a timer. Handle a suspended/failed context without breaking timer completion. Never promise sound when the application is closed or the operating system has suspended it.

### 6.3 Vibration

Use `navigator.vibrate()` only after feature detection and treat failure or lack of support as normal. Vibration is optional feedback, not the only alarm.

### 6.4 Notifications

- Request notification permission only after the user explicitly chooses an Enable notifications control.
- On mobile, use service-worker notification methods rather than assuming the `Notification()` constructor works.
- A notification can be shown when application code is running and permission is available. This does not provide a general-purpose offline alarm scheduler.
- Do not request notification permission on first launch.
- Do not claim that reminders work when the app is closed, locked, or force-stopped.

**Notification Triggers must not be a release dependency.** Chrome's own documentation lists the feature under “No longer pursuing” and its launch status as “Not started”. A feature-detection branch may be explored experimentally later, but it must never be the only reminder mechanism or part of acceptance criteria.

On iOS/iPadOS, Web Push for Home Screen web apps requires a push service and server-side sending. That conflicts with this release's strictly local/offline architecture. Do not imply that an offline PWA can wake itself through iOS web push without that infrastructure.

### 6.5 Calendar export

An `.ics` export may be added later as a user-initiated convenience for importing an event into a native calendar. It must be described as an export/import workflow, not a one-tap direct calendar write. A calendar client may interpret or ignore a `VALARM` entry according to its own rules; NextMove cannot guarantee a native alarm from an imported file.

## 7. Security and privacy review

### 7.1 Data boundary

- Task data stays in the browser's IndexedDB for the current origin and browser profile.
- The app has no login, no remote task database, no analytics, and no third-party trackers in release 1.
- The first online visit and later app updates may fetch the app's own static files. Core task operations must not require a network request.
- Data is not encrypted against another person who can access the same unlocked browser profile or device. Do not market local storage as secure vault storage.
- Clearing browser/site data can remove local records. Backup/restore must be easy to find.

### 7.2 Input and rendering

- Treat task titles and imported fields as untrusted text.
- Render user content with `textContent` and DOM node creation. Do not interpolate task strings into `innerHTML`.
- Do not use `eval`, `Function`, inline event-handler attributes, or dynamically executed imported content.
- Validate title length, schedule timestamps, enum values, IDs, and backup schema before saving.
- Cap import file size and record count to avoid freezing the interface with an accidental huge file.
- Escape line breaks, backslashes, commas, and semicolons correctly if `.ics` export is later implemented; reject/control CRLF injection.

### 7.3 Hosting and browser permissions

- Serve production over HTTPS.
- Use a restrictive Content Security Policy via response headers where the host allows it. A starting policy should restrict scripts, styles, images, workers, and connections to the app's own origin; disallow objects and framing. Adjust only for a documented feature requirement.
- Request camera or microphone permissions only if a later feature genuinely needs them. Release 1 does not need either.
- Do not include remote scripts or fonts for convenience.

## 8. Accessibility and interaction quality

- Use semantic HTML: headings, buttons, labels, forms, lists, and navigation landmarks.
- Every icon-only control needs an accessible name.
- Provide visible keyboard focus and ensure all actions can be completed without touch.
- Use text or accessible labels in addition to colour and route position.
- Announce task add/complete/save errors politely using a restrained live region; do not announce every second of the timer.
- Respect `prefers-reduced-motion` and provide a manual sound toggle.
- Check text and control contrast in both themes.
- Keep hit targets at least 44 × 44 CSS pixels, aiming for 48 × 48 on primary touch controls.
- Make dialogs usable with keyboard: focus enters the dialog, stays within it while open, Escape closes when safe, and focus returns to the control that opened it.

## 9. Failure states and edge cases

These cases must be designed, not left to browser defaults:

| Case | Required behaviour |
|---|---|
| Empty task title | Do not save; show the field error without clearing the form. |
| End time is before or equal to start, or crosses into another local date | Reject the schedule and explain why. |
| Only date or only one time is selected | Ask the user to complete or clear the schedule. |
| Two tasks overlap | Warn, allow saving, and render both visibly. |
| Scheduled time is in the past | Warn but allow intentional entry. |
| User completes a task twice quickly | Apply one state change; do not duplicate history. |
| Storage write fails | Keep the user's input visible and report that it was not saved. |
| Database upgrade is blocked by another tab | Explain that another open NextMove tab must be refreshed/closed, then retry safely. |
| Timer page is hidden or suspended | Recover from timestamps when visible again. |
| Timer deadline passed during reload | Finalize once; do not play repeated alarms. |
| Sound is blocked | Keep timer functional and show a quiet sound-unavailable state if needed. |
| Notification permission is denied | Continue without notifications; do not repeatedly prompt. |
| Browser storage is cleared | Show an empty first-run state; restore from a user backup. |
| Invalid/corrupt backup | Reject before writing; do not partially overwrite existing data. |
| Import into a non-empty app | Offer a current-data export, require explicit replace confirmation, then replace all records atomically. |
| Service worker update is waiting | Preserve current form state and ask for a safe reload. |
| Device timezone changes | Display timestamps consistently; do not silently mutate stored instants. |

## 10. Acceptance and test plan

Release 1 is not complete until these scenarios pass on a real phone and laptop, including an offline pass.

### Task and schedule tests

- Create an Inbox task, reload, and confirm it remains.
- Schedule an Inbox task, confirm it leaves Inbox and appears in Today and Calendar.
- Edit the time in Calendar and confirm Today reflects the same record.
- Complete a task in Today and confirm Calendar/Review update without a duplicate task.
- Reopen a completed task and confirm its state changes consistently.
- Delete a task, use Undo, and confirm it returns with its original schedule.
- Create overlapping tasks and confirm neither disappears behind the other.
- Try an empty title, partial schedule, invalid interval, overnight interval, and past time.

### Timer tests

- Start, pause, resume, and complete a timer.
- Refresh during an active session and confirm remaining time is computed from the stored deadline.
- Hide the tab, wait, and return; confirm the display corrects itself.
- Simulate an expired deadline and ensure the session finalizes only once.
- End a session early and verify Review records actual time rather than the full preset.
- Deny notifications and sound; timer completion must still work in-app.

### Offline and storage tests

- Load the app online once, wait for service-worker activation, then switch to airplane mode.
- Reload and confirm Today, Calendar, Focus, and Review open offline.
- Create and edit tasks offline, reload again, and confirm persistence.
- Export a backup; clear site data or use a clean browser profile; import the backup and verify records.
- Test a malformed backup and confirm existing records remain untouched.
- Test an app update with a waiting service worker and verify a safe reload.

### Security and accessibility tests

- Enter strings containing HTML-like text and confirm they display as text, not executable markup.
- Import unexpected fields and invalid enum values; confirm validation rejects them.
- Navigate all controls with a keyboard.
- Test screen-reader names for icon buttons and completion controls.
- Test reduced-motion mode, visible focus, both themes, and contrast.
- Test narrow phone width, tablet width, landscape, and desktop layout.

### Supported target matrix

Primary target: current Chromium-based mobile and desktop browsers with service-worker and IndexedDB support. Safari/iOS should receive a best-effort layout and storage test, but alarm and notification behaviour must remain explicitly limited. Do not claim identical PWA capabilities across browsers without testing the exact versions and installation modes.

## 11. Ten-day implementation plan

This is a **ten focused development-day target**, not a promise that every device/browser edge case will be solved in ten calendar days. It assumes the first release scope above and no external integrations.

| Day | Deliverable | Exit condition |
|---|---|---|
| 1 | HTML shell, navigation, tokens, responsive layout | Four destinations render cleanly at phone/tablet/desktop widths. |
| 2 | IndexedDB, schema, migrations, repositories | Create/read/update operations survive reload; errors are surfaced. |
| 3 | Task capture, Inbox, edit, complete, archive, Undo | Core task loop works without Calendar. |
| 4 | Dayline and Next Move selection | Route state matches task state; reduced-motion mode works. |
| 5 | Single-day Calendar and date navigation | Schedule edits update the same records as Today. |
| 6 | Focus timer and recovery | Pause/resume/reload/expiry behaviour passes timer tests. |
| 7 | Review and JSON backup/restore | Data can be exported, validated, and restored. |
| 8 | Manifest, service worker, offline shell | Core screens and data operations work in airplane mode after first load. |
| 9 | Accessibility, security, visual polish | Keyboard, rendering, import validation, contrast, and responsive checks pass. |
| 10 | Regression testing and bug fixing | Acceptance tests pass; known limitations are documented. |

Do not spend Day 10 adding mini-games. A stable planner is a better release than a planner with three unfinished games.

## 12. Deferred feature decisions

| Feature | Decision | Reason / condition to revisit |
|---|---|---|
| Three canvas mini-games | Defer | Each game needs its own input, physics/collision, pause, resize, and score testing. Revisit only after the planning loop is stable. |
| Mascot and milestone animations | Remove from release 1 | The Dayline is the identity. A character adds asset and state complexity without improving planning reliability. |
| Camera attachments | Defer | `capture="environment"` is a hint, not a guarantee that every browser opens the rear camera. Image compression and Blob storage need quota/error handling. |
| Streak garden / trophy shelf | Replace with Review | Show actual sessions and completed work without guilt-based mechanics. |
| Notification Triggers | Do not depend on it | The Chrome documentation currently marks it “No longer pursuing” and “Launch: Not started”. |
| `.ics` export | Optional later | Useful as an import file, but native calendar alarms are controlled by the receiving calendar app. |
| Week / 3-day calendar | Defer | A single-day grid plus date navigator is enough to validate scheduling before adding dense views. |
| External calendar sync | Out of scope | Requires provider-specific permissions, conflict resolution, and network-aware synchronization. |

## 13. Technical references

The following browser documentation informs the platform constraints in this spec. Compatibility should be checked again when implementation begins.

1. [MDN — Storage quotas and eviction criteria](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria) — browser storage quotas, persistence, and eviction.
2. [MDN — Notifications API: Using the Notifications API](https://developer.mozilla.org/en-US/docs/Web/API/Notifications_API/Using_the_Notifications_API) — permission prompts, secure contexts, and service-worker notifications on mobile.
3. [Chrome for Developers — Notification Triggers API](https://developer.chrome.com/docs/web-platform/notification-triggers) — current project status and experimental API details.
4. [MDN — Page Visibility API](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API) — hidden-page behaviour and background timer throttling.
5. [MDN — Autoplay guide for media and Web Audio APIs](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay) — user-gesture requirements for audio.
6. [WebKit — Web Push for Web Apps on iOS and iPadOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) — Home Screen web app and push requirements on Apple platforms.
7. [MDN — Making PWAs installable](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable) — manifest and installability basics.
8. [MDN — HTML `capture` attribute](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/capture) — limited support and camera capture semantics.

---

## Final product rule

When a feature threatens the reliability of capture, scheduling, focus recovery, data backup, or offline use, it does not belong in release 1. NextMove should first become a planner that never loses a task and never lies about an alarm.
