import { getSetting, setSetting } from "../data/settings-repository.js";

const SOUND_KEY = "focusSoundEnabled";
const listeners = new Set();
let soundEnabled = true;
let loaded = false;

function notify() {
  for (const listener of listeners) {
    try {
      listener(soundEnabled);
    } catch {
      /* a broken listener must not break preference saving */
    }
  }
}

export async function loadSoundPreference() {
  if (loaded) return soundEnabled;
  const stored = await getSetting(SOUND_KEY);
  soundEnabled = stored === undefined ? true : stored === true;
  loaded = true;
  notify();
  return soundEnabled;
}

export function isSoundEnabled() {
  return soundEnabled === true;
}

export async function setSoundPreference(enabled) {
  const next = enabled === true;
  await setSetting(SOUND_KEY, next);
  soundEnabled = next;
  loaded = true;
  notify();
  return soundEnabled;
}

export function subscribeSoundPreference(listener) {
  listeners.add(listener);
  listener(soundEnabled);
  return () => listeners.delete(listener);
}
