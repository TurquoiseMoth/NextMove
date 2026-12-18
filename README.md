# NextMove

NextMove is a local-first day planner that runs in your browser. Add tasks as they come up, give them a time when you are ready, focus on one at a time, and review what you finished.

There is no account, backend, or cloud sync. Tasks, focus sessions, and preferences are stored in IndexedDB in your browser profile, and the app works offline after the first load.

## Quick start

Requirements:

- Node.js 20.11 or newer (for the local server and test tools)
- A current browser with JavaScript enabled

Start the local server:

```powershell
npm start
```

Open <http://localhost:8080/>. There is nothing to install or build. Stop the server with `Ctrl+C`.

To use another port, set `PORT` before starting. For example, run `$env:PORT=9090; npm start` in PowerShell or `PORT=9090 npm start` in bash.

On first launch, a three-step tour introduces capturing, scheduling, and focus. You can skip it.

## Screens

| Screen | What it does |
| --- | --- |
| **Today** | Shows Next Move, the selected day's schedule in the Dayline, and unscheduled tasks in the Inbox. This is where you capture and complete most work. |
| **Calendar** | Shows one day on a 24-hour timeline. Choose a date or select an empty time slot to schedule a task. |
| **Focus** | Runs a focus session or break with a countdown dial. |
| **Review** | Summarizes focus time and completed work for the last 7 or 30 days, with a day-by-day history. |
| **Settings** | Opens from the gear button. Contains theme, accent color, sound, archived items, JSON backup and restore, install option, and app information. |

## Using NextMove

### Capture a task

On Today, type a title in the Inbox field and select **Add**. Only a title is required.

To open the full task editor, press `N` when you are not typing in a field and no dialog is open, or select the **New task** button from any screen other than Today. On Today, **New task** moves focus to the Inbox field. Select any existing task's title to edit it.

Titles have leading and trailing spaces removed, can be up to 160 characters, and are never cut short.

### Schedule a task

You can schedule a task in two ways:

- In the Inbox, select **Schedule**. NextMove suggests the next free 30-minute slot for the selected day.
- In Calendar, select an empty time slot.

The editor fills in the chosen date and start time. A 30-minute end time is a suggestion; nothing is saved until you select **Save task**.

A scheduled task needs a date, start time, and end time on the same day. Fill in all three fields, or leave all three empty to keep the task in the Inbox. In this release:

- Tasks cannot cross midnight.
- Partial schedules are rejected with an explanation.
- Scheduling in the past shows a warning but can still be saved.
- Overlapping tasks show a warning but are allowed.

To move a scheduled task back to the Inbox, clear all three schedule fields and save.

For a repeating task, set a date and time, then choose daily, weekly, or a custom interval in days or weeks. The next occurrence is created only after you complete the current task. Missed dates are skipped; NextMove does not create a backlog of overdue copies.

### Work from Today

**Next Move** picks one open scheduled task for the selected date:

1. If a task is in progress now, it shows the earliest one.
2. Otherwise, it shows the next upcoming task.
3. If only past-due tasks remain, it shows the earliest one.
4. If no open scheduled task exists, it shows a short empty-state message.

The **Dayline** lists that day's scheduled tasks in time order, with a separate **Completed** group at the end. Completed tasks are muted, remain editable, and can be reopened.

From a task row, you can:

- Select the title to edit the task.
- Use the check control to complete or reopen it.
- Delete the task, with a 6-second **Undo** period. Undo is not available after a reload.
- Open the task editor to archive the task. Archived tasks are hidden from active views and can be restored or permanently deleted in **Settings → Archived items**.

### Run a focus session

Open **Focus**, choose **Focus** or **Break**, then pick a length:

- Focus presets: 15, 25, or 45 minutes. Custom: 1 to 180 minutes.
- Break presets: 5, 10, or 15 minutes. Custom: 1 to 60 minutes.

Select **Start session**. You can pause, resume, finish early, or reset. Resetting discards the session without adding it to Review.

The timer stores an end time, so it recovers correctly after a reload or when you return to the tab. Only Focus-mode sessions are recorded in Review; breaks are not.

Completion sound is on by default and can be changed in Focus or Settings. Browsers play it only after you start the timer and only while the app is open. There is no alarm guarantee while the app is closed or the device is asleep.

### Review your activity

Open **Review** to see:

- Focus minutes over the last 7 and 30 days.
- Finished sessions and completed tasks for the selected 7- or 30-day period.
- A day-by-day breakdown with completed tasks you can open in the editor.

Early-ended sessions count their actual focus time but are not counted as finished sessions.

## Your data

NextMove stores all data in IndexedDB in your browser profile. Clearing site data or browser storage removes your tasks, focus history, and preferences. Browser storage is not a backup.

### Back up and restore

Open **Settings → Backup & restore**.

- **Export JSON** downloads all tasks (including completed and archived tasks), focus sessions, theme, accent color, and sound preference.
- **Import JSON** validates the whole file before changing anything. If the file is valid, a confirmation dialog summarizes what will be replaced and offers to export your current data first.

Import replaces the current dataset. Invalid or unsupported files are rejected without changing existing data. Keep exported files somewhere safe; they are the only portable copy of your data.

### Offline use and installation

NextMove is an installable web app (PWA). After one successful online load, the service worker caches the app shell, so Today, Calendar, Focus, Review, and task editing work without a network connection.

Installation depends on the browser. When the browser offers an install prompt, **Settings → App information** shows an **Install NextMove** button. Otherwise, use the browser menu to install the app or add it to your home screen. Service-worker features require `localhost` or HTTPS; opening `index.html` directly from disk will not enable offline caching.

When a new version is available, NextMove shows an update banner. Select **Reload** when convenient; if a dialog is open, save or close it first.

## Release 1 limits

- One local dataset per browser profile. There is no sign-in or sync between devices.
- No cloud backup, push notifications, or background reminders.
- No sync with Google Calendar, Apple Calendar, or other calendar apps.
- Calendar shows a single day at a time, and tasks cannot cross midnight.
- No alarm sound while the app is closed or the device is asleep; the timer catches up from stored timestamps when you reopen the app.

## Development

The app uses plain HTML, CSS, and JavaScript modules. There is no framework, bundler, or runtime dependency.

### Project layout

```text
index.html             Page shell, dialogs, and screen markup
styles.css             Layout, themes, responsive styles, reduced-motion rules
app.js                 Main coordinator for tasks, Today, settings, and dialogs
sw.js                  Service worker and cache version
manifest.webmanifest   PWA metadata and icons
server.mjs             Local static file server
offline.html           Offline fallback page
offline.css            Offline fallback styles
src/
  domain/              Pure logic for tasks, schedules, repeats, review, focus
  data/                IndexedDB setup and repositories
  features/            Calendar, Focus, and Review modules
  services/            Appearance, audio, backup, preferences, PWA
  ui/                  Small shared DOM helpers
assets/                Icons and bundled Atkinson Hyperlegible font
tests/
  unit/                Node unit tests
  e2e.mjs              Playwright end-to-end tests
  artifacts/           Screenshots written by the e2e run
```

### Run the tests

Unit tests use Node's built-in test runner and need no extra packages:

```powershell
npm test
```

End-to-end tests need Playwright with Chromium. On a new machine, install the browser once:

```powershell
npx playwright install chromium
npm run test:e2e
```

The e2e script starts its own local server and writes screenshots to `tests/artifacts/`.

### Change the app shell

When you edit files listed in `sw.js`, bump `CACHE_VERSION` so installed copies receive the update. See [DEPLOYMENT.md](DEPLOYMENT.md) for static hosting requirements, MIME types, and service-worker update steps.

## More detail

- [NextMoveAISpec.md](NextMoveAISpec.md): product, UX, and technical specification.
- [IMPLEMENTATION_AUDIT.md](IMPLEMENTATION_AUDIT.md): implementation notes mapped to the specification.
- [DEPLOYMENT.md](DEPLOYMENT.md): hosting, offline verification, and release steps.
