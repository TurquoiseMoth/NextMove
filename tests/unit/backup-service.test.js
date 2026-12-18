import test from "node:test";
import assert from "node:assert/strict";
import {
  BACKUP_SCHEMA_VERSION,
  MAX_IMPORT_FOCUS_SESSIONS,
  MAX_IMPORT_TASKS,
  buildBackupPayload,
  parseBackupText,
  summarizeBackup,
  validateBackupPayload,
} from "../../src/services/backup-service.js";

const task = {
  id: "task-1",
  title: "Plan the day",
  status: "open",
  schedule: null,
  createdAt: 1_000,
  updatedAt: 1_000,
  completedAt: null,
};

const session = {
  id: "focus-1",
  startedAt: 10_000,
  endedAt: 10_000 + 25 * 60_000,
  plannedSeconds: 1500,
  actualSeconds: 1500,
  outcome: "completed",
};

const settings = { theme: "dark", focusSoundEnabled: true, accentColor: "#E985A8" };

test("builds and validates a schema version 2 backup", () => {
  const payload = buildBackupPayload({
    tasks: [task],
    focusSessions: [session],
    settings,
    now: new Date("2026-12-06T10:00:00.000Z"),
  });
  assert.equal(payload.schemaVersion, BACKUP_SCHEMA_VERSION);
  assert.equal(payload.app, "NextMove");
  assert.equal(payload.exportedAt, "2026-12-06T10:00:00.000Z");

  const validated = validateBackupPayload(payload);
  assert.deepEqual(validated.tasks, [task]);
  assert.deepEqual(validated.focusSessions, [session]);
  assert.deepEqual(validated.settings, settings);
  assert.deepEqual(summarizeBackup(validated), {
    tasks: 1,
    focusSessions: 1,
    theme: "dark",
    focusSoundEnabled: true,
    accentColor: "#E985A8",
  });
});

test("legacy version 2 appearance settings default the accent color", () => {
  const payload = buildBackupPayload({ tasks: [], focusSessions: [], settings });
  const legacyAppearance = { ...payload, settings: { ...settings } };
  delete legacyAppearance.settings.accentColor;
  assert.equal(validateBackupPayload(legacyAppearance).settings.accentColor, "#5DD1CF");
});

test("backup round-trips task recurrence metadata", () => {
  const recurringTask = {
    ...task,
    schedule: { startAt: 2_000, endAt: 3_000, timeZone: "UTC" },
    recurrence: {
      seriesId: "series-1",
      interval: 1,
      unit: "day",
      index: 0,
      nextIndex: 1,
    },
  };
  const payload = buildBackupPayload({
    tasks: [recurringTask],
    focusSessions: [],
    settings,
  });
  assert.deepEqual(validateBackupPayload(payload).tasks, [recurringTask]);
});

test("export rejects invalid stored records", () => {
  assert.throws(
    () =>
      buildBackupPayload({
        tasks: [{ ...task, schedule: { startAt: 2, endAt: 1, timeZone: "UTC" } }],
        focusSessions: [],
        settings,
      }),
    /invalid data/,
  );
  assert.throws(
    () => buildBackupPayload({ tasks: [], focusSessions: [{ ...session, actualSeconds: 1 }], settings }),
    /invalid data/,
  );
  assert.throws(
    () => buildBackupPayload({ tasks: [], focusSessions: [], settings: { theme: "neon" } }),
    /settings are invalid/,
  );
});

test("import rejects unknown fields at every level", () => {
  const payload = buildBackupPayload({ tasks: [task], focusSessions: [session], settings });
  assert.throws(
    () => validateBackupPayload({ ...payload, extra: true }),
    /unknown top-level fields/,
  );
  assert.throws(
    () => validateBackupPayload({ ...payload, tasks: [{ ...task, extra: true }] }),
    /invalid task record/,
  );
  assert.throws(
    () => validateBackupPayload({ ...payload, settings: { ...settings, extra: true } }),
    /settings contain unknown fields/,
  );
});

test("import rejects duplicate ids and invalid settings", () => {
  const payload = buildBackupPayload({ tasks: [task], focusSessions: [session], settings });
  assert.throws(
    () => validateBackupPayload({ ...payload, tasks: [task, { ...task }] }),
    /duplicate task ids/,
  );
  assert.throws(
    () => validateBackupPayload({ ...payload, focusSessions: [session, { ...session }] }),
    /duplicate focus session ids/,
  );
  assert.throws(
    () => validateBackupPayload({ ...payload, settings: { theme: "system", focusSoundEnabled: "yes" } }),
    /invalid sound preference/,
  );
  assert.throws(
    () =>
      validateBackupPayload({
        ...payload,
        settings: { ...settings, accentColor: "#ffffff" },
      }),
    /invalid accent color/,
  );
});

test("import enforces record-count limits before writing", () => {
  const payload = buildBackupPayload({ tasks: [task], focusSessions: [session], settings });
  assert.throws(
    () =>
      validateBackupPayload({
        ...payload,
        tasks: new Array(MAX_IMPORT_TASKS + 1).fill(task),
      }),
    /more than 5000 tasks/,
  );
  assert.throws(
    () =>
      validateBackupPayload({
        ...payload,
        focusSessions: new Array(MAX_IMPORT_FOCUS_SESSIONS + 1).fill(session),
      }),
    /more than 20000 focus sessions/,
  );
});

test("legacy version 1 backups import their tasks and default settings", () => {
  const legacy = {
    version: 1,
    exportedAt: "2026-12-01T09:00:00.000Z",
    tasks: [
      {
        ...task,
        targetDate: "2026-12-06",
        status: "completed",
        completedAt: 2_000,
      },
    ],
  };
  const validated = validateBackupPayload(legacy);
  assert.equal(validated.schemaVersion, BACKUP_SCHEMA_VERSION);
  assert.equal(validated.tasks[0].targetDate, undefined);
  assert.deepEqual(validated.settings, {
    theme: "system",
    focusSoundEnabled: false,
    accentColor: "#5DD1CF",
  });
  assert.deepEqual(validated.focusSessions, []);
});

test("legacy backups reject unknown top-level fields and schema version 1", () => {
  assert.throws(
    () =>
      validateBackupPayload({
        version: 1,
        exportedAt: "2026-12-01T09:00:00.000Z",
        tasks: [task],
        extra: true,
      }),
    /unknown top-level fields/,
  );
  assert.throws(
    () =>
      validateBackupPayload({
        schemaVersion: 1,
        tasks: [task],
        focusSessions: [],
      }),
    /not supported/,
  );
});

test("parseBackupText handles malformed, empty and unsupported files", () => {
  assert.throws(() => parseBackupText(""), /empty/);
  assert.throws(() => parseBackupText("   "), /empty/);
  assert.throws(() => parseBackupText("{"), /not valid JSON/);
  assert.throws(() => parseBackupText(JSON.stringify({ hello: "world" })), /version is missing/);
  assert.throws(
    () => parseBackupText(JSON.stringify({ schemaVersion: 99, tasks: [], focusSessions: [] })),
    /version is missing or unsupported/,
  );
});

test("parseBackupText validates a serialized backup", () => {
  const payload = buildBackupPayload({ tasks: [task], focusSessions: [session], settings });
  const parsed = parseBackupText(JSON.stringify(payload));
  assert.equal(parsed.tasks.length, 1);
  assert.equal(parsed.settings.theme, "dark");
});
