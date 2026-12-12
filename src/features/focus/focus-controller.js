import {
  clearActiveFocusTimer,
  finishFocusSession,
  getActiveFocusTimer,
  getFocusSessions,
  startActiveFocusTimer,
  updateActiveFocusTimer,
} from "../../data/focus-repository.js";
import {
  FOCUS_MAX_MINUTES,
  FOCUS_MIN_MINUTES,
  FOCUS_OUTCOME_ENDED_EARLY,
  buildFocusSession,
  currentFocusElapsedMs,
  currentFocusRemainingMs,
  formatTimerTime,
  isValidActiveFocusTimer,
  isValidFocusSession,
  makeFocusSessionId,
  migrateActiveFocusTimer,
} from "../../domain/focus-session.js";
import {
  isSoundEnabled,
  loadSoundPreference,
  setSoundPreference,
  subscribeSoundPreference,
} from "../../services/preferences-service.js";
import { playCompletionSound, prepareAudio } from "../../services/audio-service.js";

const RING_RADIUS = 108;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

export function createFocusController({ announce, showStorageError, clearStorageError }) {
  const focusClock = document.querySelector("#focus-clock");
  const focusTime = document.querySelector("#focus-time");
  const focusProgress = document.querySelector("#focus-progress-value");
  const focusState = document.querySelector("#focus-state");
  const startButton = document.querySelector("#focus-start");
  const pauseButton = document.querySelector("#focus-pause");
  const resumeButton = document.querySelector("#focus-resume");
  const finishButton = document.querySelector("#focus-finish");
  const resetButton = document.querySelector("#focus-reset");
  const customInput = document.querySelector("#custom-duration-input");
  const applyCustomButton = document.querySelector("#apply-custom-duration");
  const durationError = document.querySelector("#focus-duration-error");
  const soundCheckbox = document.querySelector("#focus-sound");

  let sessions = [];
  let activeTimer = null;
  let selectedMinutes = 25;
  let notice = "";
  let transitionPending = false;
  let retryAfter = 0;
  let initialized = false;

  focusProgress.style.strokeDasharray = String(RING_LENGTH);
  focusProgress.style.strokeDashoffset = "0";

  function monthMinutesLabel(seconds) {
    const minutes = Math.round(seconds / 60);
    return `${minutes} min`;
  }

  function render() {
    const isActive = Boolean(activeTimer);
    const isRunning = activeTimer?.state === "running";
    const remainingMs = activeTimer
      ? currentFocusRemainingMs(activeTimer)
      : selectedMinutes * 60000;
    const plannedMs = activeTimer?.plannedMs ?? selectedMinutes * 60000;
    const fraction = plannedMs > 0 ? Math.min(1, Math.max(0, remainingMs / plannedMs)) : 1;
    const remainingMinutes = Math.ceil(remainingMs / 60000);

    focusTime.textContent = formatTimerTime(remainingMs);
    focusClock.setAttribute(
      "aria-label",
      `${activeTimer?.state === "paused" ? "Paused, " : ""}${remainingMinutes} ${
        remainingMinutes === 1 ? "minute" : "minutes"
      } remaining`,
    );
    focusProgress.style.strokeDashoffset = String(RING_LENGTH * (1 - fraction));
    if (remainingMs <= 0) focusClock.dataset.remaining = "0";
    else delete focusClock.dataset.remaining;

    focusState.textContent =
      notice ||
      (isRunning ? "In progress" : activeTimer ? "Paused" : "Ready");

    startButton.hidden = isActive;
    pauseButton.hidden = !isRunning;
    resumeButton.hidden = !activeTimer || isRunning;
    finishButton.hidden = !isActive;
    resetButton.hidden = !isActive;

    document.querySelectorAll(".focus-preset").forEach((button) => {
      const selected = Number(button.dataset.focusMinutes) === selectedMinutes && !isActive;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-pressed", String(selected));
      button.disabled = isActive;
    });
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

  async function startSession() {
    if (activeTimer || transitionPending) return;
    transitionPending = true;
    notice = "";
    try {
      if (isSoundEnabled()) await prepareAudio();
      const now = Date.now();
      const timer = {
        sessionId: makeFocusSessionId(),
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
        notice = "A focus session is already running in another tab.";
        render();
        return;
      }
      activeTimer = timer;
      render();
      announce(`Focus session started for ${selectedMinutes} minutes`);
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
      announce("Focus session paused");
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
      announce("Focus session resumed");
    } finally {
      transitionPending = false;
    }
  }

  async function finalizeSession(requestedOutcome) {
    if (!activeTimer || transitionPending) return;
    transitionPending = true;
    const timer = activeTimer;
    try {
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
            ? `Session complete · ${monthMinutesLabel(session.actualSeconds)}${
                soundPlayed ? "" : " · sound unavailable"
              }`
            : `Session ended early · ${monthMinutesLabel(session.actualSeconds)}`;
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
    try {
      const cleared = await clearActiveFocusTimer(timer.sessionId);
      if (cleared) {
        activeTimer = null;
        notice = "Timer reset. This session was not added to Review.";
        render();
        announce("Focus timer reset");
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

  function selectMinutes(minutes) {
    if (activeTimer) return false;
    selectedMinutes = minutes;
    customInput.value = String(minutes);
    notice = "";
    durationError.textContent = "";
    render();
    return true;
  }

  document.querySelectorAll(".focus-preset").forEach((button) => {
    button.addEventListener("click", () => {
      if (activeTimer) return;
      selectMinutes(Number(button.dataset.focusMinutes));
    });
  });

  document.querySelector("#custom-duration-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (activeTimer) return;
    const minutes = Number(customInput.value);
    if (
      !Number.isInteger(minutes) ||
      minutes < FOCUS_MIN_MINUTES ||
      minutes > FOCUS_MAX_MINUTES
    ) {
      durationError.textContent = `Choose a whole number from ${FOCUS_MIN_MINUTES} to ${FOCUS_MAX_MINUTES} minutes.`;
      customInput.focus();
      return;
    }
    durationError.textContent = "";
    document.querySelectorAll(".focus-preset").forEach((button) => {
      button.classList.remove("is-selected");
      button.setAttribute("aria-pressed", "false");
    });
    selectMinutes(minutes);
  });

  startButton.addEventListener("click", () => void startSession());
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
