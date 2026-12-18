import {
  canonicalTask,
  normalizeStoredTask,
  validateStoredTask,
} from "../domain/task.js";
import {
  canonicalFocusSession,
  isValidFocusSession,
} from "../domain/focus-session.js";
import {
  DEFAULT_ACCENT_COLOR,
  isAccentColor,
} from "../domain/appearance.js";

export const BACKUP_SCHEMA_VERSION = 2;
export const MAX_BACKUP_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_TASKS = 5000;
export const MAX_IMPORT_FOCUS_SESSIONS = 20000;

const THEMES = new Set(["system", "light", "dark"]);
const V2_FIELDS = new Set([
  "schemaVersion",
  "app",
  "exportedAt",
  "tasks",
  "focusSessions",
  "settings",
]);
const V1_FIELDS = new Set(["version", "exportedAt", "tasks"]);
const SETTINGS_FIELDS = new Set(["theme", "focusSoundEnabled", "accentColor"]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function assertUniqueIds(records, label) {
  const seen = new Set();
  for (const record of records) {
    if (seen.has(record.id)) {
      throw new Error(`The backup contains duplicate ${label} ids. Nothing was imported.`);
    }
    seen.add(record.id);
  }
}

export function buildBackupPayload({ tasks, focusSessions, settings, now = new Date() }) {
  if (!Array.isArray(tasks) || !Array.isArray(focusSessions)) {
    throw new Error("There is no complete dataset to export.");
  }
  const canonicalTasks = tasks.map((task) => canonicalTask(task));
  if (!canonicalTasks.every((task) => validateStoredTask(task, { strict: true }))) {
    throw new Error("Stored tasks contain invalid data; export was cancelled.");
  }
  const canonicalSessions = focusSessions.map((session) => canonicalFocusSession(session));
  if (!canonicalSessions.every((session) => isValidFocusSession(session, { strict: true }))) {
    throw new Error("Stored focus sessions contain invalid data; export was cancelled.");
  }
  const accentColor = settings?.accentColor ?? DEFAULT_ACCENT_COLOR;
  if (
    !settings ||
    !THEMES.has(settings.theme) ||
    typeof settings.focusSoundEnabled !== "boolean" ||
    !isAccentColor(accentColor)
  ) {
    throw new Error("Stored settings are invalid; export was cancelled.");
  }

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    app: "NextMove",
    exportedAt: now.toISOString(),
    tasks: canonicalTasks,
    focusSessions: canonicalSessions,
    settings: {
      theme: settings.theme,
      focusSoundEnabled: settings.focusSoundEnabled,
      accentColor,
    },
  };
}

function validateV2(raw) {
  if (Object.keys(raw).some((key) => !V2_FIELDS.has(key))) {
    throw new Error("The backup contains unknown top-level fields. Nothing was imported.");
  }
  if (!Array.isArray(raw.tasks) || !Array.isArray(raw.focusSessions)) {
    throw new Error("The backup is missing its task or focus-session list.");
  }
  if (raw.tasks.length > MAX_IMPORT_TASKS) {
    throw new Error(`The backup contains more than ${MAX_IMPORT_TASKS} tasks.`);
  }
  if (raw.focusSessions.length > MAX_IMPORT_FOCUS_SESSIONS) {
    throw new Error(
      `The backup contains more than ${MAX_IMPORT_FOCUS_SESSIONS} focus sessions.`,
    );
  }
  if (!isPlainObject(raw.settings)) {
    throw new Error("The backup is missing its settings record.");
  }
  if (Object.keys(raw.settings).some((key) => !SETTINGS_FIELDS.has(key))) {
    throw new Error("The backup settings contain unknown fields.");
  }
  if (!THEMES.has(raw.settings.theme)) {
    throw new Error("The backup contains an invalid theme preference.");
  }
  if (typeof raw.settings.focusSoundEnabled !== "boolean") {
    throw new Error("The backup contains an invalid sound preference.");
  }
  const accentColor = raw.settings.accentColor ?? DEFAULT_ACCENT_COLOR;
  if (!isAccentColor(accentColor)) {
    throw new Error("The backup contains an invalid accent color.");
  }

  const tasks = raw.tasks.map((task) =>
    validateStoredTask(task, { strict: true }) ? canonicalTask(task) : null,
  );
  if (tasks.some((task) => task === null)) {
    throw new Error("The backup contains an invalid task record. Nothing was imported.");
  }
  if (!raw.focusSessions.every((session) => isValidFocusSession(session, { strict: true }))) {
    throw new Error("The backup contains an invalid focus session. Nothing was imported.");
  }
  assertUniqueIds(tasks, "task");
  assertUniqueIds(raw.focusSessions, "focus session");

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    tasks,
    focusSessions: raw.focusSessions.map((session) => canonicalFocusSession(session)),
    settings: {
      theme: raw.settings.theme,
      focusSoundEnabled: raw.settings.focusSoundEnabled,
      accentColor,
    },
  };
}

function validateLegacyV1(raw) {
  if (Object.keys(raw).some((key) => !V1_FIELDS.has(key))) {
    throw new Error("The legacy backup contains unknown top-level fields.");
  }
  if (!Array.isArray(raw.tasks)) {
    throw new Error("The legacy backup is missing its task list.");
  }
  if (raw.tasks.length > MAX_IMPORT_TASKS) {
    throw new Error(`The backup contains more than ${MAX_IMPORT_TASKS} tasks.`);
  }
  const tasks = raw.tasks.map((task) => normalizeStoredTask(task));
  if (tasks.some((task) => task === null)) {
    throw new Error("The legacy backup contains an invalid task record.");
  }
  assertUniqueIds(tasks, "task");
  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    tasks,
    focusSessions: [],
    settings: {
      theme: "system",
      focusSoundEnabled: false,
      accentColor: DEFAULT_ACCENT_COLOR,
    },
  };
}

/**
 * Validates a parsed backup completely before any write occurs. Version 1
 * (tasks-only) files produced by the previous build are migrated.
 */
export function validateBackupPayload(raw) {
  if (!isPlainObject(raw)) {
    throw new Error("The backup file is not a JSON object.");
  }
  if (raw.schemaVersion === 2) return validateV2(raw);
  if (raw.schemaVersion === 1 || raw.version === 1) {
    if (raw.schemaVersion === 1 && raw.tasks && raw.focusSessions) {
      throw new Error("The backup schema version is not supported.");
    }
    return validateLegacyV1(raw);
  }
  throw new Error("The backup schema version is missing or unsupported.");
}

export function parseBackupText(text) {
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("The selected file is empty.");
  }
  if (text.length > MAX_BACKUP_BYTES) {
    throw new Error("The backup file is too large.");
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("The backup file is not valid JSON. Nothing was imported.");
  }
  return validateBackupPayload(parsed);
}

export function summarizeBackup(validated) {
  return {
    tasks: validated.tasks.length,
    focusSessions: validated.focusSessions.length,
    theme: validated.settings.theme,
    focusSoundEnabled: validated.settings.focusSoundEnabled,
    accentColor: validated.settings.accentColor,
  };
}
