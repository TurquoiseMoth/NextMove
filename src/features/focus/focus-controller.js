import {
  clearActiveFocusTimer,
  finishFocusSession,
  getActiveFocusTimer,
  getFocusSessions,
  startActiveFocusTimer,
  updateActiveFocusTimer,
} from "../../data/focus-repository.js";
import {
  BREAK_MAX_MINUTES,
  FOCUS_MAX_MINUTES,
  FOCUS_MIN_MINUTES,
  FOCUS_MODE_BREAK,
  FOCUS_MODE_FOCUS,
  FOCUS_OUTCOME_COMPLETED,
  FOCUS_OUTCOME_ENDED_EARLY,
  buildFocusSession,
  currentFocusElapsedMs,
  currentFocusRemainingMs,
  formatTimerTime,
  getTimerMode,
  isValidFocusSession,
  makeFocusSessionId,
  migrateActiveFocusTimer,
} from "../../domain/focus-session.js";
import { formatLocalTime } from "../../domain/schedule.js";
import {
  isSoundEnabled,
  loadSoundPreference,
  setSoundPreference,
  subscribeSoundPreference,
} from "../../services/preferences-service.js";
import { playCompletionSound, prepareAudio } from "../../services/audio-service.js";
import { createSvgElement } from "../../ui/dom.js";

const RING_RADIUS = 88;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
const MODE_PRESETS = {
  [FOCUS_MODE_FOCUS]: [15, 25, 45],
  [FOCUS_MODE_BREAK]: [5, 10, 15],
};
const MODE_MAX_MINUTES = {
  [FOCUS_MODE_FOCUS]: FOCUS_MAX_MINUTES,
  [FOCUS_MODE_BREAK]: BREAK_MAX_MINUTES,
};

/**
 * Populates the 60 perimeter chronometer ticks once so the dial stays sharp at
 * any resolution without duplicating SVG markup in index.html.
 */
function buildDialTicks(container) {
  if (!container || container.childElementCount) return;
  for (let i = 0; i < 60; i += 1) {
    const isMajor = i % 5 === 0;
    const angle = (i / 60) * Math.PI * 2 - Math.PI / 2;
    const outer = 108;
    const inner = isMajor ? 98 : 102;
    const tick = createSvgElement("line", {
      x1: (120 + Math.cos(angle) * inner).toFixed(2),
      y1: (120 + Math.sin(angle) * inner).toFixed(2),
      x2: (120 + Math.cos(angle) * outer).toFixed(2),
      y2: (120 + Math.sin(angle) * outer).toFixed(2),
      class: isMajor ? "focus-dial-tick is-major" : "focus-dial-tick",
    });
    container.append(tick);
  }
}

export function createFocusController({ announce, showStorageError, clearStorageError }) {
  const focusClock = document.querySelector("#focus-clock");
  const focusTime = document.querySelector("#focus-time");
  const focusProgress = document.querySelector("#focus-progress-value");
  const focusDialTicks = document.querySelector("#focus-dial-ticks");
  const focusDialMarker = document.querySelector("#focus-dial-marker");
  const focusDialKicker = document.querySelector("#focus-dial-kicker");
  const focusDialMeta = document.querySelector("#focus-dial-meta");
  const focusState = document.querySelector("#focus-state");
  const focusLengthLabel = document.querySelector("#focus-length-label");
  const startButton = document.querySelector("#focus-start");
  const takeBreakButton = document.querySelector("#focus-take-break");
  const backToFocusButton = document.querySelector("#focus-back-to-focus");
  const pauseButton = document.querySelector("#focus-pause");
  const resumeButton = document.querySelector("#focus-resume");
  const finishButton = document.querySelector("#focus-finish");
  const resetButton = document.querySelector("#focus-reset");
  const customInput = document.querySelector("#custom-duration-input");
  const applyCustomButton = document.querySelector("#apply-custom-duration");
  const durationError = document.querySelector("#focus-duration-error");
  const soundCheckbox = document.querySelector("#focus-sound");
  const presetButtons = [...document.querySelectorAll(".focus-preset")];
  const modeButtons = [...document.querySelectorAll(".focus-mode-option")];

  let sessions = [];
  let activeTimer = null;
  let currentMode = FOCUS_MODE_FOCUS;
  const modeMinutes = {
    [FOCUS_MODE_FOCUS]: 25,
    [FOCUS_MODE_BREAK]: 5,
  };
  let notice = "";
  let postSessionPrompt = null; // "offer-break" | "offer-focus" | null
  let transitionPending = false;
  let retryAfter = 0;
  let initialized = false;
  let dialFrame = null;
  const reducedMotionQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

  buildDialTicks(focusDialTicks);
  focusProgress.style.strokeDasharray = String(RING_LENGTH);
  focusProgress.style.strokeDashoffset = "0";

  function paintDial(elapsedFraction) {
    const clamped = Math.min(1, Math.max(0, elapsedFraction));
    const elapsedTurn = clamped * 360;
    focusProgress.style.strokeDashoffset = String(RING_LENGTH * clamped);
    // Keep the dash start on the knob. A fixed -90° rotation draws the
    // remaining arc from 12 o'clock, which leaves the knob in the middle of it.
    focusProgress.style.transform = `rotate(${(-90 + elapsedTurn).toFixed(2)}deg)`;
    if (focusDialMarker) {
      focusDialMarker.style.transform = `rotate(${elapsedTurn.toFixed(2)}deg)`;
    }
  }

  function stopDialAnimation() {
    if (dialFrame === null) return;
    window.cancelAnimationFrame(dialFrame);
    dialFrame = null;
  }

  function runDialAnimation() {
    dialFrame = null;
    if (!activeTimer || activeTimer.state !== "running") return;
    const elapsedMs = currentFocusElapsedMs(activeTimer, Date.now());
    paintDial(activeTimer.plannedMs > 0 ? elapsedMs / activeTimer.plannedMs : 1);
    dialFrame = window.requestAnimationFrame(runDialAnimation);
  }

  function syncDialAnimation(isRunning) {
    if (!isRunning || reducedMotionQuery?.matches) {
      stopDialAnimation();
      return;
    }
    if (dialFrame === null) {
      dialFrame = window.requestAnimationFrame(runDialAnimation);
    }
  }

  function minutesLabel(seconds) {
    const minutes = Math.round(seconds / 60);
    return `${minutes} min`;
  }

  function activeMode() {
    return activeTimer ? getTimerMode(activeTimer) : currentMode;
  }

  function render() {
    const mode = activeMode();
    const isBreak = mode === FOCUS_MODE_BREAK;
    const isActive = Boolean(activeTimer);
    const isRunning = activeTimer?.state === "running";
    const selectedMinutes = modeMinutes[mode];
    const remainingMs = activeTimer
      ? currentFocusRemainingMs(activeTimer)
      : selectedMinutes * 60000;
    const plannedMs = activeTimer?.plannedMs ?? selectedMinutes * 60000;
    const fraction = plannedMs > 0 ? Math.min(1, Math.max(0, remainingMs / plannedMs)) : 1;
    const elapsedFraction = 1 - fraction;
    const remainingMinutes = Math.ceil(remainingMs / 60000);
    const plannedMinutes = Math.round(plannedMs / 60000);

    focusClock.dataset.mode = mode;
    focusClock.dataset.state = isRunning ? "running" : isActive ? "paused" : "idle";
    focusTime.textContent = formatTimerTime(remainingMs);
    focusClock.setAttribute(
      "aria-label",
      `${isBreak ? "Break, " : ""}${activeTimer?.state === "paused" ? "Paused, " : ""}${remainingMinutes} ${
        remainingMinutes === 1 ? "minute" : "minutes"
      } remaining`,
    );
    paintDial(elapsedFraction);
    syncDialAnimation(isRunning);
    if (focusDialKicker) {
      focusDialKicker.textContent = isBreak ? "Break" : "Focus";
    }
    if (focusDialMeta) {
      focusDialMeta.textContent = isRunning
        ? `Ends ${formatLocalTime(activeTimer.endsAtMs)}`
        : isActive
          ? `${plannedMinutes} min · paused`
          : `${plannedMinutes} min`;
    }
    if (remainingMs <= 0) focusClock.dataset.remaining = "0";
    else delete focusClock.dataset.remaining;

    const defaultStatus = isRunning
      ? isBreak
        ? "Break in progress"
        : "In progress"
      : isActive
        ? isBreak
          ? "Break paused"
          : "Paused"
        : isBreak
          ? "Ready for a break"
          : "Ready";
    focusState.textContent = notice || defaultStatus;

    startButton.hidden = isActive;
    startButton.textContent = isBreak ? "Start break" : "Start session";
    if (takeBreakButton) takeBreakButton.hidden = isActive || postSessionPrompt !== "offer-break";
    if (backToFocusButton) backToFocusButton.hidden = isActive || postSessionPrompt !== "offer-focus";
    pauseButton.hidden = !isRunning;
    resumeButton.hidden = !activeTimer || isRunning;
    finishButton.hidden = !isActive;
    finishButton.textContent = isBreak ? "End break" : "Finish early";
    resetButton.hidden = !isActive;

    modeButtons.forEach((button) => {
      const selected = button.dataset.focusMode === mode;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-pressed", String(selected));
      button.disabled = isActive;
    });

    if (focusLengthLabel) {
      focusLengthLabel.textContent = isBreak ? "Break length" : "Session length";
    }

    const presets = MODE_PRESETS[mode];
    presetButtons.forEach((button, index) => {
      const presetMinutes = presets[index] ?? Number(button.dataset.focusMinutes);
      button.dataset.focusMinutes = String(presetMinutes);
      button.textContent = `${presetMinutes} min`;
      const selected = presetMinutes === selectedMinutes && !isActive;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-pressed", String(selected));
      button.disabled = isActive;
    });

    customInput.max = String(MODE_MAX_MINUTES[mode]);
    if (!isActive && document.activeElement !== customInput) {
      customInput.value = String(selectedMinutes);
    }
    customInput.disabled = isActive;
    applyCustomButton.disabled = isActive;
  }

  async function loadSessions() {
    const stored = await getFocusSessions();
    const valid = stored.filter((session) => isValidFocusSession(session));
    if (valid.length !== stored.length) {
      showStorageError(
        "Some focus history records were invalid and were omitted. Run a backup export to review stored data.",
      );
    }
    sessions = valid;
  }

  async function loadActiveTimer() {
    const stored = await getActiveFocusTimer();
    if (!stored) {
      activeTimer = null;
      return;
    }
    const migrated = migrateActiveFocusTimer(stored);
    if (!migrated) {
      activeTimer = null;
      showStorageError("The saved focus timer was invalid and could not be resumed.");
      return;
    }
    activeTimer = migrated;
    currentMode = getTimerMode(migrated);
    if (migrated !== stored) {
      await updateActiveFocusTimer(migrated, migrated.sessionId);
    }
  }

  async function refreshFromStorage() {
    if (transitionPending) return;
    try {
      await loadSessions();
      await loadActiveTimer();
      render();
      tick({ allowFinalize: true });
    } catch (error) {
      showStorageError(error.message || "Focus data could not be refreshed.");
    }
  }

  async function startSession(requestedMode = currentMode) {
    if (activeTimer || transitionPending) return;
    transitionPending = true;
    currentMode = requestedMode === FOCUS_MODE_BREAK ? FOCUS_MODE_BREAK : FOCUS_MODE_FOCUS;
    notice = "";
    postSessionPrompt = null;
    const selectedMinutes = modeMinutes[currentMode];
    try {
      if (isSoundEnabled()) await prepareAudio();
      const now = Date.now();
      const timer = {
        sessionId: makeFocusSessionId(),
        mode: currentMode,
        plannedMs: selectedMinutes * 60000,
        state: "running",
        startedAtMs: now,
        runStartedAtMs: now,
        endsAtMs: now + selectedMinutes * 60000,
        elapsedBeforeCurrentRunMs: 0,
        pausedRemainingMs: null,
      };
      const started = await startActiveFocusTimer(timer);
      if (!started) {
        await loadActiveTimer();
        notice = "A focus timer is already running in another tab.";
        render();
        return;
      }
      activeTimer = timer;
      render();
      announce(
        currentMode === FOCUS_MODE_BREAK
          ? `Break started for ${selectedMinutes} minutes`
          : `Focus session started for ${selectedMinutes} minutes`,
      );
      clearStorageError();
    } catch (error) {
      showStorageError(error.message || "The focus session could not be started.");
    } finally {
      transitionPending = false;
    }
  }

  async function saveTransition(nextTimer, expectedSessionId) {
    try {
      const saved = await updateActiveFocusTimer(nextTimer, expectedSessionId);
      if (!saved) {
        await loadActiveTimer();
        notice = "The focus session changed in another tab.";
      } else {
        activeTimer = nextTimer;
        notice = "";
        clearStorageError();
      }
      render();
    } catch (error) {
      showStorageError(error.message || "The focus timer could not be updated.");
    }
  }

  async function pauseSession() {
    if (!activeTimer || activeTimer.state !== "running" || transitionPending) return;
    transitionPending = true;
    try {
      const now = Date.now();
      const remainingMs = Math.max(0, activeTimer.endsAtMs - now);
      if (remainingMs === 0) {
        transitionPending = false;
        await finalizeSession(FOCUS_OUTCOME_ENDED_EARLY);
        return;
      }
      const timer = {
        ...activeTimer,
        state: "paused",
        pausedRemainingMs: remainingMs,
        runStartedAtMs: null,
        endsAtMs: null,
        elapsedBeforeCurrentRunMs: currentFocusElapsedMs(activeTimer, now),
      };
      await saveTransition(timer, activeTimer.sessionId);
      announce(getTimerMode(timer) === FOCUS_MODE_BREAK ? "Break paused" : "Focus session paused");
    } finally {
      transitionPending = false;
    }
  }

  async function resumeSession() {
    if (!activeTimer || activeTimer.state !== "paused" || transitionPending) return;
    transitionPending = true;
    try {
      const now = Date.now();
      const timer = {
        ...activeTimer,
        state: "running",
        runStartedAtMs: now,
        endsAtMs: now + activeTimer.pausedRemainingMs,
        pausedRemainingMs: null,
      };
      await saveTransition(timer, activeTimer.sessionId);
      announce(getTimerMode(timer) === FOCUS_MODE_BREAK ? "Break resumed" : "Focus session resumed");
    } finally {
      transitionPending = false;
    }
  }

  /**
   * Finalizes focus sessions into IndexedDB Review history, whereas breaks clear
   * the active timer only so rest periods never inflate recorded Focus totals.
   */
  async function finalizeSession(requestedOutcome) {
    if (!activeTimer || transitionPending) return;
    transitionPending = true;
    const timer = activeTimer;
    const mode = getTimerMode(timer);
    try {
      if (mode === FOCUS_MODE_BREAK) {
        const remainingMs = currentFocusRemainingMs(timer, Date.now());
        const naturalComplete =
          requestedOutcome === FOCUS_OUTCOME_COMPLETED || remainingMs <= 0;
        const cleared = await clearActiveFocusTimer(timer.sessionId);
        if (cleared) {
          activeTimer = null;
          const soundPlayed = !naturalComplete || !isSoundEnabled() || playCompletionSound();
          if (naturalComplete) {
            notice = `Break complete · ${minutesLabel(Math.round(timer.plannedMs / 1000))}${
              soundPlayed ? "" : " · sound unavailable"
            }`;
            postSessionPrompt = "offer-focus";
          } else {
            notice = "Break ended. Ready when you want to focus.";
            postSessionPrompt = "offer-focus";
          }
          render();
          announce(notice);
          clearStorageError();
        } else {
          await loadActiveTimer();
          notice = "The focus session changed in another tab.";
          render();
        }
        return;
      }

      const session = buildFocusSession(timer, requestedOutcome, Date.now());
      const saved = await finishFocusSession(session, timer.sessionId);
      if (saved) {
        sessions = [session, ...sessions.filter((item) => item.id !== session.id)];
        activeTimer = null;
        const soundPlayed =
          session.outcome !== "completed" ||
          !isSoundEnabled() ||
          playCompletionSound();
        notice =
          session.outcome === "completed"
            ? `Session complete · ${minutesLabel(session.actualSeconds)}${
                soundPlayed ? "" : " · sound unavailable"
              }`
            : `Session ended early · ${minutesLabel(session.actualSeconds)}`;
        postSessionPrompt = session.outcome === "completed" ? "offer-break" : null;
        render();
        announce(notice);
        clearStorageError();
      } else {
        await loadActiveTimer();
        notice = "The focus session changed in another tab.";
        render();
      }
    } catch (error) {
      showStorageError(error.message || "The focus session could not be saved.");
    } finally {
      transitionPending = false;
    }
  }

  async function resetSession() {
    if (!activeTimer || transitionPending) return;
    transitionPending = true;
    const timer = activeTimer;
    const isBreak = getTimerMode(timer) === FOCUS_MODE_BREAK;
    try {
      const cleared = await clearActiveFocusTimer(timer.sessionId);
      if (cleared) {
        activeTimer = null;
        postSessionPrompt = null;
        notice = isBreak
          ? "Timer reset."
          : "Timer reset. This session was not added to Review.";
        render();
        announce(isBreak ? "Break timer reset" : "Focus timer reset");
        clearStorageError();
      } else {
        await loadActiveTimer();
        notice = "The focus session changed in another tab.";
        render();
      }
    } catch (error) {
      showStorageError(error.message || "The focus timer could not be reset.");
    } finally {
      transitionPending = false;
    }
  }

  function tick({ allowFinalize = true } = {}) {
    if (!activeTimer || activeTimer.state !== "running") return;
    if (currentFocusRemainingMs(activeTimer) <= 0) {
      if (allowFinalize && Date.now() >= retryAfter) {
        retryAfter = Date.now() + 5000;
        void finalizeSession(FOCUS_OUTCOME_ENDED_EARLY);
      }
      return;
    }
    render();
  }

  function selectMode(mode) {
    if (activeTimer) return;
    currentMode = mode === FOCUS_MODE_BREAK ? FOCUS_MODE_BREAK : FOCUS_MODE_FOCUS;
    notice = "";
    postSessionPrompt = null;
    durationError.textContent = "";
    render();
  }

  function selectMinutes(minutes) {
    if (activeTimer) return false;
    modeMinutes[currentMode] = minutes;
    customInput.value = String(minutes);
    notice = "";
    postSessionPrompt = null;
    durationError.textContent = "";
    render();
    return true;
  }

  modeButtons.forEach((button) => {
    button.addEventListener("click", () => selectMode(button.dataset.focusMode));
  });

  presetButtons.forEach((button) => {
    button.addEventListener("click", () => {
      if (activeTimer) return;
      selectMinutes(Number(button.dataset.focusMinutes));
    });
  });

  document.querySelector("#custom-duration-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (activeTimer) return;
    const maxMinutes = MODE_MAX_MINUTES[currentMode];
    const minutes = Number(customInput.value);
    if (
      !Number.isInteger(minutes) ||
      minutes < FOCUS_MIN_MINUTES ||
      minutes > maxMinutes
    ) {
      durationError.textContent = `Choose a whole number from ${FOCUS_MIN_MINUTES} to ${maxMinutes} minutes.`;
      customInput.focus();
      return;
    }
    durationError.textContent = "";
    selectMinutes(minutes);
  });

  startButton.addEventListener("click", () => void startSession(currentMode));
  takeBreakButton?.addEventListener("click", () => {
    modeMinutes[FOCUS_MODE_BREAK] = 5;
    void startSession(FOCUS_MODE_BREAK);
  });
  backToFocusButton?.addEventListener("click", () => {
    selectMode(FOCUS_MODE_FOCUS);
  });
  pauseButton.addEventListener("click", () => void pauseSession());
  resumeButton.addEventListener("click", () => void resumeSession());
  finishButton.addEventListener("click", () => void finalizeSession(FOCUS_OUTCOME_ENDED_EARLY));
  resetButton.addEventListener("click", () => void resetSession());

  soundCheckbox.addEventListener("change", async () => {
    const next = soundCheckbox.checked;
    const previous = !next;
    try {
      if (next) await prepareAudio();
      await setSoundPreference(next);
      if (!next) notice = "";
      clearStorageError();
    } catch (error) {
      soundCheckbox.checked = previous;
      showStorageError(error.message || "The sound preference could not be saved.");
    }
    render();
  });

  subscribeSoundPreference((enabled) => {
    soundCheckbox.checked = enabled;
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !initialized) return;
    void refreshFromStorage();
  });

  window.setInterval(() => tick({ allowFinalize: true }), 1000);

  return {
    async init() {
      try {
        await loadSoundPreference();
        await loadSessions();
        await loadActiveTimer();
        initialized = true;
        render();
        tick({ allowFinalize: true });
        clearStorageError();
      } catch (error) {
        showStorageError(error.message || "Focus data could not be loaded.");
        render();
      }
    },
    render,
    refresh: refreshFromStorage,
    getSessions() {
      return sessions;
    },
  };
}
