let audioContext = null;

export function supportsAudio() {
  return Boolean(globalThis.AudioContext || globalThis.webkitAudioContext);
}

/**
 * Creates or resumes the audio context from a user gesture. Returns true only
 * when the context is actually running; callers must treat false as a quiet,
 * non-blocking limitation.
 */
export async function prepareAudio() {
  const AudioContextConstructor = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AudioContextConstructor) return false;
  try {
    audioContext ??= new AudioContextConstructor();
    if (audioContext.state === "suspended") await audioContext.resume();
    return audioContext.state === "running";
  } catch {
    return false;
  }
}

export function playTone({ frequency = 440, duration = 0.1, volume = 0.06, type = "sine" } = {}) {
  if (!audioContext || audioContext.state !== "running") return false;
  try {
    const safeDuration = Math.min(0.6, Math.max(0.03, Number(duration) || 0.1));
    const safeFrequency = Math.min(2_000, Math.max(80, Number(frequency) || 440));
    const safeVolume = Math.min(0.2, Math.max(0.0001, Number(volume) || 0.06));
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.frequency.value = safeFrequency;
    oscillator.type = type;
    gain.gain.setValueAtTime(0.0001, audioContext.currentTime);
    gain.gain.exponentialRampToValueAtTime(safeVolume, audioContext.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      audioContext.currentTime + safeDuration,
    );
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start();
    oscillator.stop(audioContext.currentTime + safeDuration + 0.01);
    return true;
  } catch {
    return false;
  }
}

export function playCompletionSound() {
  const played = playTone({ frequency: 660, duration: 0.2, volume: 0.13, type: "triangle" });
  window.setTimeout(() => {
    playTone({ frequency: 880, duration: 0.3, volume: 0.12, type: "sine" });
  }, 140);
  return played;
}

export function playSignalRunHit(multiplier = 1) {
  const pitch = Math.min(1.3, 1 + Math.max(0, Math.min(4, multiplier - 1)) * 0.06);
  playTone({ frequency: 600 * pitch, duration: 0.11, volume: 0.085, type: "triangle" });
  window.setTimeout(() => {
    playTone({ frequency: 900 * pitch, duration: 0.1, volume: 0.055, type: "sine" });
  }, 55);
}

export function playSignalRunRecord() {
  [660, 830, 990].forEach((frequency, index) => {
    window.setTimeout(() => {
      playTone({ frequency, duration: 0.13, volume: 0.055, type: "triangle" });
    }, index * 75);
  });
}
