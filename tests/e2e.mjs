import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildBackupPayload } from "../src/services/backup-service.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const ARTIFACTS = path.join(ROOT, "tests", "artifacts");
mkdirSync(ARTIFACTS, { recursive: true });

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};

async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {
    const cacheRoots = [
      path.join(homedir(), "AppData", "Local", "npm-cache", "_npx"),
      path.join(homedir(), ".npm", "_npx"),
    ];
    for (const cacheRoot of cacheRoots) {
      if (!existsSync(cacheRoot)) continue;
      const candidates = readdirSync(cacheRoot)
        .map((entry) => path.join(cacheRoot, entry, "node_modules", "playwright", "index.mjs"))
        .filter((candidate) => existsSync(candidate))
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
      if (candidates.length) {
        process.stdout.write(`Using Playwright from ${candidates[0]}\n`);
        return await import(pathToFileURL(candidates[0]).href);
      }
    }
    throw new Error(
      "Playwright was not found. Run `npx playwright --version` once or install it as a dev dependency.",
    );
  }
}

function startStaticServer() {
  const server = createServer(async (request, response) => {
    try {
      const requestUrl = new URL(request.url, "http://localhost");
      let pathname = decodeURIComponent(requestUrl.pathname);
      if (pathname.endsWith("/")) pathname += "index.html";
      const filePath = path.resolve(ROOT, `.${pathname}`);
      if (!filePath.startsWith(ROOT)) {
        response.writeHead(403).end("Forbidden");
        return;
      }
      const fileStat = await stat(filePath).catch(() => null);
      if (!fileStat?.isFile()) {
        response.writeHead(404).end("Not found");
        return;
      }
      response.setHeader("Cache-Control", "no-store");
      response.setHeader(
        "Content-Type",
        MIME_TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      );
      response.writeHead(200);
      createReadStream(filePath).pipe(response);
    } catch {
      response.writeHead(500).end("Server error");
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, origin: `http://127.0.0.1:${port}` });
    });
  });
}

const { chromium } = await loadPlaywright();
const { server, origin } = await startStaticServer();
let browser;
try {
  browser = await chromium.launch({ headless: true, channel: "chrome" });
} catch {
  browser = await chromium.launch({ headless: true });
}
const failures = [];

function step(name) {
  process.stdout.write(`\n• ${name}\n`);
}

function watchPage(page, label) {
  const issues = [];
  page.on("pageerror", (error) => {
    issues.push(`${label} pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      issues.push(`${label} console: ${message.text()}`);
    }
  });
  page.on("requestfailed", (request) => {
    const failure = request.failure()?.errorText || "unknown";
    if (failure.includes("ERR_ABORTED")) return;
    issues.push(`${label} request failed: ${request.url()} (${failure})`);
  });
  return issues;
}

async function waitForApp(page) {
  await page.waitForSelector("#inbox-list .inbox-empty", { timeout: 15_000 });
  await page.waitForFunction(
    () => document.querySelector("#onboarding-dialog")?.dataset.ready === "true",
    null,
    { timeout: 15_000 },
  );
  if (await page.locator("#onboarding-dialog").evaluate((dialog) => dialog.open)) {
    await page.click("#onboarding-skip");
    await page.waitForSelector("#onboarding-dialog", { state: "hidden" });
  }
  await page.waitForFunction(
    () => document.querySelector("#inbox-count")?.textContent === "0 open",
    null,
    { timeout: 15_000 },
  );
}

async function newPage(contextOptions = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    ...contextOptions,
  });
  const page = await context.newPage();
  return { context, page, issues: watchPage(page, "main") };
}

async function openTask(page, title) {
  const item = page.locator(".inbox-item", { hasText: title }).first();
  await item.locator(".task-title").click();
  await page.waitForSelector("#task-dialog[open]");
}

async function captureInboxTask(page, title) {
  await page.fill("#inbox-quick-title", title);
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    (expectedTitle) =>
      [...document.querySelectorAll("#inbox-list .task-title")].some(
        (element) => element.textContent === expectedTitle,
      ),
    title,
  );
}

function localDateString(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

try {
  step("Completes three-step onboarding and persists across reload");
  {
    const { context: onboardingContext, page: onboardingPage, issues: onboardingIssues } =
      await newPage();
    await onboardingPage.goto(origin, { waitUntil: "domcontentloaded" });
    await onboardingPage.waitForSelector("#onboarding-dialog[open]");
    assert.equal(await onboardingPage.locator("#onboarding-progress").innerText(), "Step 1 of 3");
    await onboardingPage.click("#onboarding-next");
    assert.equal(await onboardingPage.locator("#onboarding-progress").innerText(), "Step 2 of 3");
    await onboardingPage.click("#onboarding-back");
    assert.equal(await onboardingPage.locator("#onboarding-progress").innerText(), "Step 1 of 3");
    await onboardingPage.click("#onboarding-next");
    await onboardingPage.click("#onboarding-next");
    assert.equal(await onboardingPage.locator("#onboarding-progress").innerText(), "Step 3 of 3");
    assert.equal(await onboardingPage.locator("#onboarding-next").innerText(), "Start planning");
    await onboardingPage.click("#onboarding-next");
    await onboardingPage.waitForSelector("#onboarding-dialog", { state: "hidden" });
    await onboardingPage.reload({ waitUntil: "domcontentloaded" });
    await onboardingPage.waitForFunction(
      () => document.querySelector("#onboarding-dialog")?.dataset.ready === "true",
      null,
      { timeout: 15_000 },
    );
    assert.equal(await onboardingPage.locator("#onboarding-dialog").evaluate((d) => d.open), false);
    assert.deepEqual(onboardingIssues, []);
    await onboardingContext.close();
  }

  const { context, page, issues } = await newPage();
  step("Boots, renders the shell, and does not autofocus capture");
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#onboarding-dialog[open]");
  assert.equal(await page.locator("#onboarding-progress").innerText(), "Step 1 of 3");
  assert.equal(await page.locator('[data-onboarding-step="0"]').isVisible(), true);
  await page.click("#onboarding-next");
  assert.equal(await page.locator("#onboarding-progress").innerText(), "Step 2 of 3");
  await page.click("#onboarding-skip");
  await waitForApp(page);
  assert.equal(
    await page.locator('[data-tab="game"], [data-open-game], #signal-run-panel').count(),
    0,
  );
  assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
  assert.equal(await page.locator(".mobile-nav").evaluate((el) => getComputedStyle(el).display), "none");
  assert.equal(await page.locator(".desktop-nav").isVisible(), true);
  assert.equal(await page.locator("#next-move-task").innerText(), "No open scheduled tasks");
  assert.equal(await page.locator("#dayline .dayline-empty").isVisible(), true);
  await page.screenshot({ path: path.join(ARTIFACTS, "desktop-today-empty.png"), fullPage: true });

  step("Validates capture errors, keyboard shortcut, and Escape return focus");
  await page.fill("#inbox-quick-title", "x".repeat(161));
  await page.keyboard.press("Enter");
  assert.match(await page.locator("#inbox-quick-error").innerText(), /160 characters/);
  assert.equal(await page.locator("#inbox-list .inbox-item").count(), 0);
  await page.locator("#today-heading").click();
  await page.keyboard.press("n");
  await page.waitForSelector("#task-dialog[open]");
  await page.click("#save-task");
  assert.match(await page.locator("#task-form-error").innerText(), /Enter a task title/);
  await page.fill("#task-title", "x".repeat(161));
  await page.click("#save-task");
  assert.match(await page.locator("#task-form-error").innerText(), /160 characters/);
  await page.fill("#task-title", "Partial schedule");
  await page.fill("#task-date", "2026-12-20");
  await page.click("#save-task");
  assert.match(await page.locator("#task-form-error").innerText(), /Complete the date/);
  await page.keyboard.press("Escape");
  await page.waitForSelector("#task-dialog", { state: "hidden" });
  assert.equal(
    await page.evaluate(() => document.activeElement?.id),
    "capture-button",
  );

  step("Captures, completes, and reopens an Inbox task");
  await captureInboxTask(page, "Buy paper");
  await page.waitForSelector("#inbox-list .inbox-item");
  assert.equal(await page.locator("#inbox-count").innerText(), "1 open");
  await page
    .locator("#inbox-list .inbox-item", { hasText: "Buy paper" })
    .locator(".check-button")
    .click();
  await page.waitForSelector("#inbox-list .inbox-empty");
  await page.locator('.nav-item[data-tab="review"]').click();
  await page.waitForFunction(
    () => document.querySelector("#review-task-count")?.textContent === "1",
    null,
    { timeout: 10_000 },
  );
  await page.locator(".review-task-link", { hasText: "Buy paper" }).click();
  await page.waitForSelector("#task-dialog[open]");
  assert.equal(await page.locator("#reopen-task").isVisible(), true);
  await page.click("#reopen-task");
  await page.waitForSelector("#task-dialog", { state: "hidden" });
  await page.waitForFunction(
    () => document.querySelector("#review-task-count")?.textContent === "0",
    null,
    { timeout: 10_000 },
  );
  await page.locator('.nav-item[data-tab="today"]').click();
  assert.equal(await page.locator("#inbox-list .inbox-item", { hasText: "Buy paper" }).count(), 1);

  step("Creates a future scheduled task and moves it to the Dayline and Calendar");
  await page.click("#capture-button");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "inbox-quick-title");
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowValue = localDateString(tomorrow);
  await page.locator("#today-heading").click();
  await page.keyboard.press("n");
  await page.waitForSelector("#task-dialog[open]");
  await page.fill("#task-title", "Plan tomorrow");
  await page.fill("#task-date", tomorrowValue);
  await page.fill("#task-start", "09:00");
  await page.fill("#task-end", "10:00");
  await page.click("#save-task");
  await page.waitForSelector("#task-dialog", { state: "hidden" });
  assert.equal(await page.locator("#inbox-list .inbox-item", { hasText: "Plan tomorrow" }).count(), 0);
  await page.click("#next-day");
  await page.waitForFunction(
    () => document.querySelector("#next-move-task")?.textContent.includes("Plan tomorrow"),
    null,
    { timeout: 10_000 },
  );
  assert.match(await page.locator("#next-move-task").innerText(), /09:00–10:00/);
  assert.equal(
    await page.locator("#dayline .dayline-item.is-next .task-title").innerText(),
    "Plan tomorrow",
  );
  await page.screenshot({ path: path.join(ARTIFACTS, "desktop-today-planned.png"), fullPage: true });
  await page.locator('.nav-item[data-tab="calendar"]').click();
  await page.waitForSelector(".calendar-event");
  assert.match(await page.locator(".calendar-event").innerText(), /Plan tomorrow/);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.ok(overflow <= 1, `Calendar overflows horizontally by ${overflow}px`);
  await page.screenshot({ path: path.join(ARTIFACTS, "desktop-calendar.png"), fullPage: true });

  step("Calendar slot prefill and edit stay on the same record");
  await page.locator('.calendar-slot[aria-label*="14:00"]').click();
  await page.waitForSelector("#task-dialog[open]");
  assert.equal(await page.inputValue("#task-date"), tomorrowValue);
  assert.equal(await page.inputValue("#task-start"), "14:00");
  assert.equal(await page.inputValue("#task-end"), "14:30");
  await page.keyboard.press("Escape");
  await page.waitForSelector("#task-dialog", { state: "hidden" });
  await page.locator(".calendar-event", { hasText: "Plan tomorrow" }).click();
  await page.fill("#task-title", "Plan tomorrow edited");
  await page.click("#save-task");
  await page.waitForSelector("#task-dialog", { state: "hidden" });
  assert.match(await page.locator(".calendar-event").innerText(), /Plan tomorrow edited/);
  await page.locator('.nav-item[data-tab="today"]').click();
  assert.equal(
    await page.locator("#dayline .dayline-item.is-next .task-title").innerText(),
    "Plan tomorrow edited",
  );

  step("Completes a scheduled task, moves the marker, and reopens it");
  await page.locator("#dayline .dayline-item.is-next .check-button").click();
  await page.waitForSelector("#dayline .dayline-group-heading");
  assert.match(await page.locator("#dayline-count").innerText(), /1 completed/);
  assert.equal(await page.locator("#next-move-task").innerText(), "No open scheduled tasks");
  assert.equal(
    await page.locator("#dayline .dayline-item.is-completed").count(),
    1,
  );
  await page.locator("#dayline .dayline-item.is-completed .check-button").click();
  await page.waitForSelector("#next-move-task h2");
  assert.match(await page.locator("#next-move-task").innerText(), /Plan tomorrow edited/);
  await page.locator("#dayline .dayline-item.is-next .check-button").click();
  await page.waitForSelector("#dayline .dayline-group-heading");
  assert.match(await page.locator("#dayline-count").innerText(), /1 completed/);

  step("Daily repeats create the next task only on completion");
  await page.locator("#today-heading").click();
  await page.keyboard.press("n");
  await page.waitForSelector("#task-dialog[open]");
  await page.fill("#task-title", "Daily reflection");
  await page.fill("#task-date", tomorrowValue);
  await page.fill("#task-start", "11:00");
  await page.fill("#task-end", "11:30");
  await page.selectOption("#task-repeat-pattern", "daily");
  await page.click("#save-task");
  await page.waitForSelector("#task-dialog", { state: "hidden" });
  let repeatedRow = page.locator("#dayline .dayline-item", { hasText: "Daily reflection" });
  assert.match(await repeatedRow.locator(".task-state").innerText(), /Repeats daily/);
  await repeatedRow.locator(".check-button").click();
  await page.waitForFunction(
    () => [...document.querySelectorAll("#dayline .dayline-item")]
      .some((row) => row.textContent.includes("Daily reflection") && row.classList.contains("is-completed")),
    null,
    { timeout: 5_000 },
  );
  await page.click("#next-day");
  await page.waitForFunction(
    () => [...document.querySelectorAll("#dayline .dayline-item")]
      .some((row) => row.textContent.includes("Daily reflection")),
    null,
    { timeout: 5_000 },
  );
  assert.equal(await page.locator("#dayline .dayline-item", { hasText: "Daily reflection" }).count(), 1);
  await page.click("#previous-day");
  repeatedRow = page.locator("#dayline .dayline-item", { hasText: "Daily reflection" });
  await repeatedRow.locator(".check-button").click();
  await page.waitForFunction(
    () => [...document.querySelectorAll("#dayline .dayline-item")]
      .some((row) =>
        row.textContent.includes("Daily reflection") &&
        row.querySelector(".check-button")?.getAttribute("aria-label") === "Complete: Daily reflection",
      ),
    null,
    { timeout: 5_000 },
  );
  await repeatedRow.locator(".check-button").click();
  await page.waitForFunction(
    () => [...document.querySelectorAll("#dayline .dayline-item")]
      .some((row) => row.textContent.includes("Daily reflection") && row.classList.contains("is-completed")),
    null,
    { timeout: 5_000 },
  );
  await page.click("#next-day");
  assert.equal(await page.locator("#dayline .dayline-item", { hasText: "Daily reflection" }).count(), 1);

  step("Archives from the editor, restores from Settings, and focuses the trigger");
  await captureInboxTask(page, "Archive me");
  await openTask(page, "Archive me");
  await page.click("#archive-task");
  await page.waitForSelector("#task-dialog", { state: "hidden" });
  assert.equal(await page.locator("#inbox-list .inbox-item", { hasText: "Archive me" }).count(), 0);
  await page.click("#open-settings");
  await page.waitForSelector("#settings-dialog[open]");
  assert.equal(
    await page.locator("#archived-list .archived-item", { hasText: "Archive me" }).count(),
    1,
  );
  await page
    .locator("#archived-list .archived-item", { hasText: "Archive me" })
    .getByRole("button", { name: /Restore/ })
    .click();
  await page.waitForSelector("#archived-list .archived-empty");
  assert.equal(
    await page.locator("#inbox-list .inbox-item", { hasText: "Archive me" }).count(),
    1,
  );
  await page.click("#close-settings-dialog");
  await page.waitForSelector("#settings-dialog", { state: "hidden" });
  assert.equal(await page.evaluate(() => document.activeElement?.id), "open-settings");

  step("Deletes with a short Undo and restores the task");
  await page
    .locator("#inbox-list .inbox-item", { hasText: "Archive me" })
    .locator(".row-delete-button")
    .click();
  await page.waitForSelector("#undo-toast:not([hidden])");
  assert.match(await page.locator("#undo-message").innerText(), /Archive me/);
  await page.click("#undo-delete");
  await page.waitForSelector("#undo-toast", { state: "hidden" });
  assert.equal(
    await page.locator("#inbox-list .inbox-item", { hasText: "Archive me" }).count(),
    1,
  );

  step("Focus timer renders the chronometer dial and ticks at the intended size");
  await page.locator('.nav-item[data-tab="focus"]').click();
  await page.waitForSelector("#focus-panel:not([hidden])");
  const clockBox = await page.locator("#focus-clock").boundingBox();
  assert.ok(clockBox.width >= 180 && clockBox.width <= 260, `clock width ${clockBox.width}`);
  assert.equal(await page.locator("#focus-dial-ticks line").count(), 60);
  assert.equal(
    await page.locator("#focus-progress-value").evaluate((el) => getComputedStyle(el).fill),
    "none",
  );
  assert.equal(
    await page.locator(".focus-progress-track").evaluate((el) => getComputedStyle(el).fill),
    "none",
  );
  assert.equal(await page.locator("#focus-time").innerText(), "25:00");
  await page.screenshot({ path: path.join(ARTIFACTS, "desktop-focus-ready.png"), fullPage: true });

  step("Focus timer survives a reload with its stored deadline");
  await page.fill("#custom-duration-input", "5");
  await page.click("#apply-custom-duration");
  await page.click("#focus-start");
  await page.waitForFunction(
    () => document.querySelector("#focus-state")?.textContent === "In progress",
    null,
    { timeout: 10_000 },
  );
  await page.waitForFunction(
    () => document.querySelector("#focus-time")?.textContent !== "05:00",
    null,
    { timeout: 5_000 },
  );
  assert.match(await page.locator("#focus-time").innerText(), /^(04:5[0-9]|05:00)$/);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator('.nav-item[data-tab="focus"]').click();
  await page.waitForFunction(
    () => document.querySelector("#focus-state")?.textContent === "In progress",
    null,
    { timeout: 15_000 },
  );
  assert.match(await page.locator("#focus-time").innerText(), /^0[45]:[0-9]{2}$/);
  await page.click("#focus-reset");
  await page.waitForFunction(
    () => document.querySelector("#focus-state")?.textContent.startsWith("Timer reset"),
    null,
    { timeout: 10_000 },
  );

  step("Pause/resume/finish-early records one early session");
  await page.fill("#custom-duration-input", "1");
  await page.click("#apply-custom-duration");
  await page.click("#focus-start");
  await page.waitForFunction(
    () => document.querySelector("#focus-state")?.textContent === "In progress",
    null,
    { timeout: 10_000 },
  );
  await page.waitForTimeout(1_500);
  await page.click("#focus-pause");
  await page.waitForFunction(
    () => document.querySelector("#focus-state")?.textContent === "Paused",
    null,
    { timeout: 10_000 },
  );
  const pausedTime = await page.locator("#focus-time").innerText();
  await page.waitForTimeout(1_000);
  assert.equal(await page.locator("#focus-time").innerText(), pausedTime);
  await page.click("#focus-resume");
  await page.waitForFunction(
    () => document.querySelector("#focus-state")?.textContent === "In progress",
    null,
    { timeout: 10_000 },
  );
  await page.waitForTimeout(1_000);
  await page.click("#focus-finish");
  await page.waitForFunction(
    () => document.querySelector("#focus-state")?.textContent.startsWith("Session ended early"),
    null,
    { timeout: 10_000 },
  );
  assert.match(pausedTime, /^00:5[0-9]$/);

  step("Natural completion records one finished session and offers a break");
  await page.fill("#custom-duration-input", "1");
  await page.click("#apply-custom-duration");
  await page.click("#focus-start");
  await page.waitForFunction(
    () => document.querySelector("#focus-state")?.textContent.startsWith("Session complete"),
    null,
    { timeout: 75_000, polling: 500 },
  );
  assert.match(await page.locator("#focus-state").innerText(), /Session complete/);
  assert.equal(await page.locator("#focus-take-break").isVisible(), true);

  step("Break mode survives reload and does not add focus time to Review");
  await page.click("#focus-take-break");
  await page.waitForFunction(
    () =>
      document.querySelector("#focus-clock")?.dataset.mode === "break" &&
      document.querySelector("#focus-state")?.textContent === "Break in progress",
    null,
    { timeout: 10_000 },
  );
  assert.equal(await page.locator("#focus-finish").innerText(), "End break");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator('.nav-item[data-tab="focus"]').click();
  await page.waitForFunction(
    () =>
      document.querySelector("#focus-clock")?.dataset.mode === "break" &&
      document.querySelector("#focus-state")?.textContent === "Break in progress",
    null,
    { timeout: 15_000 },
  );
  await page.click("#focus-finish");
  await page.waitForFunction(
    () => document.querySelector("#focus-state")?.textContent.startsWith("Break ended"),
    null,
    { timeout: 10_000 },
  );
  assert.equal(await page.locator("#focus-back-to-focus").isVisible(), true);
  await page.click("#focus-back-to-focus");
  assert.equal(await page.locator("#focus-clock").getAttribute("data-mode"), "focus");

  step("Review shows totals, day history, and completed task links");
  await page.locator('.nav-item[data-tab="review"]').click();
  await page.waitForFunction(
    () => document.querySelector("#review-focus-7")?.textContent === "1 min",
    null,
    { timeout: 10_000 },
  );
  assert.equal(await page.locator("#review-session-count").innerText(), "1");
  assert.equal(await page.locator("#review-task-count").innerText(), "2");
  assert.equal(await page.locator("#review-day-list .review-day").count(), 7);
  const todayRow = page.locator("#review-day-list .review-day", { hasText: "Today" });
  assert.match(await todayRow.innerText(), /1 ended early/);
  assert.match(await todayRow.innerText(), /Plan tomorrow edited/);
  await page.locator('.review-period-option[data-review-days="30"]').click();
  await page.waitForFunction(
    () => document.querySelector("#review-period-label")?.textContent === "Last 30 days",
    null,
    { timeout: 10_000 },
  );
  assert.equal(await page.locator("#review-day-list .review-day").count(), 30);
  await page.screenshot({ path: path.join(ARTIFACTS, "desktop-review.png"), fullPage: true });

  step("Theme choices update tokens and persist");
  await page.click("#open-settings");
  await page.waitForSelector("#settings-dialog[open]");
  await page.locator('.theme-option[data-theme-value="dark"]').click();
  await page.waitForFunction(
    () => document.documentElement.dataset.theme === "dark",
    null,
    { timeout: 10_000 },
  );
  assert.equal(
    await page.locator('meta[name="theme-color"]').getAttribute("content"),
    "#5DD1CF",
  );
  await page.locator('.accent-option[data-accent-value="#70B77E"]').click();
  assert.equal(await page.locator("html").getAttribute("data-accent"), "green");
  assert.equal(
    await page.locator('meta[name="theme-color"]').getAttribute("content"),
    "#70B77E",
  );
  await page.waitForFunction(
    () => document.querySelector(".brand-icon")?.src.startsWith("data:image/svg+xml"),
  );
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    "rgb(21, 25, 22)",
  );
  await page.screenshot({ path: path.join(ARTIFACTS, "desktop-settings-dark.png"), fullPage: true });
  await page.locator('.theme-option[data-theme-value="light"]').click();
  await page.waitForFunction(
    () => document.documentElement.dataset.theme === "light",
    null,
    { timeout: 10_000 },
  );
  assert.equal(
    await page.locator('meta[name="theme-color"]').getAttribute("content"),
    "#70B77E",
  );
  const accents = [
    ["#5DD1CF", "aqua"],
    ["#7C9EFF", "blue"],
    ["#F0A35A", "amber"],
    ["#C084FC", "violet"],
    ["#70B77E", "green"],
    ["#E985A8", "rose"],
    ["#EF8172", "coral"],
    ["#6E9FB7", "slate"],
  ];
  for (const [hex, token] of accents) {
    await page.locator(`.accent-option[data-accent-value="${hex}"]`).click();
    assert.equal(await page.locator("html").getAttribute("data-accent"), token);
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute("content"), hex);
  }
  await page.locator('.accent-option[data-accent-value="#70B77E"]').click();

  step("Settings and Focus sound preferences stay in sync");
  if (!(await page.locator("#settings-sound").isChecked())) {
    await page.click("#settings-sound");
  }
  await page.waitForFunction(
    () => document.querySelector("#settings-sound").checked === true,
    null,
    { timeout: 10_000 },
  );
  await page.waitForFunction(
    () => document.querySelector("#focus-sound").checked === true,
    null,
    { timeout: 10_000 },
  );
  await page.click("#settings-sound");
  await page.waitForFunction(
    () => document.querySelector("#focus-sound").checked === false,
    null,
    { timeout: 10_000 },
  );
  await page.evaluate(() => {
    const installEvent = new Event("beforeinstallprompt", { cancelable: true });
    installEvent.prompt = async () => {};
    installEvent.userChoice = Promise.resolve({ outcome: "accepted" });
    window.dispatchEvent(installEvent);
  });
  assert.equal(await page.locator("#install-app-button").isVisible(), true);
  await page.click("#install-app-button");
  await page.waitForFunction(
    () => document.querySelector("#install-app-note")?.textContent.includes("being installed"),
  );
  await page.click("#close-settings-dialog");
  await page.waitForSelector("#settings-dialog", { state: "hidden" });

  await page.click("#open-settings");
  await page.waitForSelector("#settings-dialog[open]");
  step("Exports a complete schema-2 JSON backup");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.click("#export-backup"),
  ]);
  const downloadPath = await download.path();
  const exported = JSON.parse(await readFile(downloadPath, "utf8"));
  assert.equal(exported.schemaVersion, 2);
  assert.equal(exported.app, "NextMove");
  assert.equal(exported.tasks.length, 5);
  assert.ok(exported.focusSessions.length >= 2);
  assert.deepEqual(Object.keys(exported.settings).sort(), [
    "accentColor",
    "focusSoundEnabled",
    "theme",
  ]);
  assert.equal(exported.settings.accentColor, "#70B77E");
  mkdirSync(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, "desktop-settings-light.png"), fullPage: true });

  step("Invalid import is rejected without changing current data");
  await page.setInputFiles("#import-backup-input", {
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from("{ not json"),
  });
  await page.waitForSelector("#storage-banner:not([hidden])");
  assert.match(await page.locator("#storage-banner").innerText(), /not valid JSON/);
  assert.equal(await page.locator("#import-dialog[open]").count(), 0);
  assert.match(await page.locator("#settings-dialog").evaluate((el) => el.open ? "open" : "closed"), /open/);

  step("Import confirmation can be cancelled with the X without replacing data");
  const now = Date.now();
  const importPayload = buildBackupPayload({
    tasks: [
      {
        id: "imported-task",
        title: "Imported note",
        status: "open",
        schedule: null,
        createdAt: now,
        updatedAt: now,
        completedAt: null,
      },
    ],
    focusSessions: [
      {
        id: "imported-focus",
        startedAt: now - 25 * 60_000,
        endedAt: now,
        plannedSeconds: 1500,
        actualSeconds: 1500,
        outcome: "completed",
      },
    ],
    settings: { theme: "light", focusSoundEnabled: false, accentColor: "#EF8172" },
  });
  await page.setInputFiles("#import-backup-input", {
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(importPayload)),
  });
  await page.waitForSelector("#import-dialog[open]");
  assert.match(await page.locator("#import-dialog-summary").innerText(), /1 task and 1 focus session/);
  await page.click("#cancel-import-x");
  await page.waitForSelector("#import-dialog", { state: "hidden" });

  step("Valid import replaces data after explicit confirmation");
  await page.setInputFiles("#import-backup-input", {
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(importPayload)),
  });
  await page.waitForSelector("#import-dialog[open]");
  await page.click("#replace-import");
  await page.waitForSelector("#import-dialog", { state: "hidden" });
  await page.waitForSelector("#settings-dialog", { state: "hidden" });
  await page.locator('.nav-item[data-tab="today"]').click();
  await page.waitForSelector("#inbox-list .inbox-item");
  assert.equal(
    await page.locator("#inbox-list .inbox-item", { hasText: "Imported note" }).count(),
    1,
  );
  assert.equal(await page.locator("#inbox-list .inbox-item").count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.accent), "coral");
  assert.equal(await page.locator("#focus-sound").evaluate((el) => el.checked), false);

  step("Inbox schedule action opens a suggested slot, confirms or cancels, and updates wait for open work");
  const importedInboxItem = page.locator("#inbox-list .inbox-item", { hasText: "Imported note" });
  await importedInboxItem.locator(".inbox-schedule-button").click();
  await page.waitForSelector("#task-dialog[open]");
  assert.match(await page.locator("#task-duration-note").innerText(), /suggested/);
  const suggestedMinutes = await page.evaluate(() => {
    const start = document.querySelector("#task-start").value.split(":").map(Number);
    const end = document.querySelector("#task-end").value.split(":").map(Number);
    return end[0] * 60 + end[1] - (start[0] * 60 + start[1]);
  });
  assert.equal(suggestedMinutes, 30);
  await page.click("#cancel-task");
  await page.waitForSelector("#task-dialog", { state: "hidden" });
  assert.equal(await page.locator("#inbox-list .inbox-item", { hasText: "Imported note" }).count(), 1);
  await importedInboxItem.locator(".inbox-schedule-button").click();
  await page.waitForSelector("#task-dialog[open]");
  await page.click("#save-task");
  await page.waitForSelector("#task-dialog", { state: "hidden" });
  assert.equal(await page.locator("#inbox-list .inbox-item", { hasText: "Imported note" }).count(), 0);
  await captureInboxTask(page, "Follow-up task");
  const followUpItem = page.locator("#inbox-list .inbox-item", { hasText: "Follow-up task" });
  await page.evaluate(() => {
    document.querySelector("#update-banner").hidden = false;
  });
  await followUpItem.locator(".task-title").click();
  assert.equal(await page.locator("#update-reload").isDisabled(), true);
  assert.match(await page.locator("#update-banner-message").innerText(), /close the open dialog/);
  await page.click("#cancel-task");
  await page.waitForSelector("#task-dialog", { state: "hidden" });
  assert.equal(await page.locator("#update-reload").isDisabled(), false);

  step("Legacy schema-v2 backup without accentColor imports cleanly and preserves onboarding");
  const legacyV2 = buildBackupPayload({
    tasks: [
      {
        id: "legacy-v2-task",
        title: "Imported note",
        status: "open",
        schedule: null,
        createdAt: now,
        updatedAt: now,
        completedAt: null,
      },
    ],
    focusSessions: [],
    settings: { theme: "light", focusSoundEnabled: false, accentColor: "#5DD1CF" },
  });
  delete legacyV2.settings.accentColor;
  await page.click("#open-settings");
  await page.waitForSelector("#settings-dialog[open]");
  await page.setInputFiles("#import-backup-input", {
    name: "legacy-v2.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(legacyV2)),
  });
  await page.waitForSelector("#import-dialog[open]");
  await page.click("#replace-import");
  await page.waitForSelector("#import-dialog", { state: "hidden" });
  await page.waitForSelector("#settings-dialog", { state: "hidden" });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.accent), "aqua");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () => document.querySelector("#onboarding-dialog")?.dataset.ready === "true",
    null,
    { timeout: 15_000 },
  );
  assert.equal(await page.locator("#onboarding-dialog").evaluate((d) => d.open), false);
  await page.click("#open-settings");
  await page.waitForSelector("#settings-dialog[open]");
  await page.setInputFiles("#import-backup-input", {
    name: "backup-coral.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(importPayload)),
  });
  await page.waitForSelector("#import-dialog[open]");
  await page.click("#replace-import");
  await page.waitForSelector("#import-dialog", { state: "hidden" });
  await page.waitForSelector("#settings-dialog", { state: "hidden" });

  step("Data and theme survive reload");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator('.nav-item[data-tab="today"]').click();
  await page.waitForSelector("#inbox-list .inbox-item", { timeout: 15_000 });
  assert.equal(
    await page.locator("#inbox-list .inbox-item", { hasText: "Imported note" }).count(),
    1,
  );
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.accent), "coral");

  step("Manifest and icons are served and app is controlled offline");
  const manifestResponse = await page.request.get(`${origin}/manifest.webmanifest`);
  assert.equal(manifestResponse.status(), 200);
  const manifest = await manifestResponse.json();
  assert.equal(manifest.id, "./");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.background_color, "#F5F4EF");
  for (const icon of manifest.icons) {
    const iconResponse = await page.request.get(`${origin}/${icon.src}`);
    assert.equal(iconResponse.status(), 200, icon.src);
  }
  const swText = await (await page.request.get(`${origin}/sw.js`)).text();
  const shellMatch = swText.match(/const APP_SHELL = \[([\s\S]*?)\];/);
  for (const entryMatch of shellMatch[1].matchAll(/"([^"]+)"/g)) {
    const assetPath = entryMatch[1].replace(/^\.\//, "");
    const assetResponse = await page.request.get(`${origin}/${assetPath}`);
    assert.equal(assetResponse.status(), 200, `Precache asset failed: ${entryMatch[1]}`);
  }
  await page.waitForFunction(
    () => Boolean(navigator.serviceWorker?.controller),
    null,
    { timeout: 20_000 },
  );
  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#inbox-list .inbox-item");
  assert.equal(
    await page.locator("#inbox-list .inbox-item", { hasText: "Imported note" }).count(),
    1,
  );
  await page.locator('.nav-item[data-tab="today"]').click();
  assert.ok(await page.locator("#today-panel").isVisible());
  await page.screenshot({ path: path.join(ARTIFACTS, "desktop-offline.png"), fullPage: true });
  await context.setOffline(false);

  step("No runtime, console, request, or CSP errors");
  const unexpectedIssues = issues.filter(
    (issue) =>
      !issue.includes("ERR_INTERNET_DISCONNECTED") && !issue.includes("net::ERR_INTERNET_DISCONNECTED"),
  );
  assert.deepEqual(unexpectedIssues, []);
  await context.close();

  step("Representative widths and reduced-motion layout");
  for (const width of [360, 390, 430, 768, 1024, 1280, 1440]) {
    const { context: widthContext, page: widthPage, issues: widthIssues } =
      await newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    await widthPage.goto(origin, { waitUntil: "domcontentloaded" });
    await waitForApp(widthPage);
    const overflow = await widthPage.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    assert.ok(overflow <= 1, `${width}px viewport overflows horizontally by ${overflow}px`);
    const motion = await widthPage.locator("body").evaluate((body) =>
      getComputedStyle(body).getPropertyValue("--ignored").trim(),
    );
    assert.deepEqual(widthIssues, []);
    await widthContext.close();
  }

  step("Mobile layout: bottom navigation, no horizontal overflow, touch sizing");
  const { context: mobileContext, page: mobilePage, issues: mobileIssues } = await newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  mobilePage.on("dialog", (dialog) => dialog.accept());
  await mobilePage.goto(origin, { waitUntil: "domcontentloaded" });
  await waitForApp(mobilePage);
  assert.equal(await mobilePage.locator(".desktop-nav").evaluate((el) => getComputedStyle(el).display), "none");
  assert.equal(await mobilePage.locator(".mobile-nav").evaluate((el) => getComputedStyle(el).display), "grid");
  const mobileOverflow = await mobilePage.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.ok(mobileOverflow <= 1, `Mobile overflows horizontally by ${mobileOverflow}px`);
  const captureBox = await mobilePage.locator("#capture-button").boundingBox();
  assert.ok(captureBox.width >= 54 && captureBox.height >= 54);
  await mobilePage.locator('.mobile-nav-item[data-tab="calendar"]').click();
  await mobilePage.waitForSelector("#calendar-panel:not([hidden])");
  const calendarOverflow = await mobilePage.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.ok(calendarOverflow <= 1, `Mobile calendar overflows by ${calendarOverflow}px`);
  await mobilePage.locator('.mobile-nav-item[data-tab="focus"]').click();
  await mobilePage.waitForSelector("#focus-panel:not([hidden])");
  const mobileClock = await mobilePage.locator("#focus-clock").boundingBox();
  assert.ok(mobileClock.width >= 180 && mobileClock.width <= 260);
  await mobilePage.screenshot({ path: path.join(ARTIFACTS, "mobile-focus.png"), fullPage: true });
  await mobilePage.locator('.mobile-nav-item[data-tab="today"]').click();
  await mobilePage.waitForSelector("#today-panel:not([hidden])");
  await captureInboxTask(mobilePage, "Mobile task");
  await mobilePage.screenshot({ path: path.join(ARTIFACTS, "mobile-today.png"), fullPage: true });
  assert.deepEqual(mobileIssues, []);
  await mobileContext.close();

  process.stdout.write("\nAll end-to-end checks passed.\n");
} catch (error) {
  failures.push(error);
  process.stderr.write(`\nE2E failure: ${error.stack || error.message}\n`);
  throw error;
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  if (failures.length) process.exitCode = 1;
}
