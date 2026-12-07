import { getSetting, setSetting } from "./settings-repository.js";
import {
  createEmptyGameStats,
  normalizeGameStats,
  normalizePausedRound,
} from "../domain/signal-run.js";

export const GAME_STATS_KEY = "signalRunStats";
export const GAME_SESSION_KEY = "signalRunSession";
export const GAME_SOUND_KEY = "signalRunSoundEnabled";

export async function loadSignalRunGame() {
  const [storedStats, storedSession, storedSound] = await Promise.all([
    getSetting(GAME_STATS_KEY),
    getSetting(GAME_SESSION_KEY),
    getSetting(GAME_SOUND_KEY),
  ]);
  return {
    stats: storedStats === null ? createEmptyGameStats() : normalizeGameStats(storedStats),
    pausedRound: normalizePausedRound(storedSession),
    soundEnabled: storedSound === true,
  };
}

export async function saveSignalRunStats(stats) {
  const normalized = normalizeGameStats(stats);
  await setSetting(GAME_STATS_KEY, normalized);
  return normalized;
}

export async function saveSignalRunSession(snapshot) {
  if (!normalizePausedRound(snapshot)) {
    throw new Error("The paused Glyph Shift session is invalid and was not saved.");
  }
  await setSetting(GAME_SESSION_KEY, snapshot);
}

export async function clearSignalRunSession() {
  await setSetting(GAME_SESSION_KEY, null);
}

export async function saveSignalRunSoundEnabled(enabled) {
  const next = enabled === true;
  await setSetting(GAME_SOUND_KEY, next);
  return next;
}
