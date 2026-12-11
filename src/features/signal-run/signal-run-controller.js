import {
  comboMultiplier,
  comboGlyphStage,
  createPausedRound,
  createRoundState,
  expireTarget,
  formatGameTime,
  recordRoundResult,
  remainingRoundMs,
  remainingTargetMs,
  resolveTap,
  resumePausedRound,
  SIGNAL_RUN_ROUND_MS,
} from "../../domain/signal-run.js";
import {
  clearSignalRunSession,
  loadSignalRunGame,
  saveSignalRunSession,
  saveSignalRunSoundEnabled,
  saveSignalRunStats,
} from "../../data/game-repository.js";
import {
  playSignalRunHit,
  playSignalRunRecord,
  prepareAudio,
} from "../../services/audio-service.js";

const TICK_MS = 100;
const COUNTDOWN_MS = 3_000;
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

function createComboGlyph(combo) {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("class", "signal-glyph");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");

  const shapes = [
    ["line", { x1: 4, y1: 12, x2: 20, y2: 12 }],
    ["polyline", { points: "5 8 12 15 19 8" }],
    ["polygon", { points: "12 3 21 20 3 20" }],
    ["rect", { x: 5, y: 5, width: 14, height: 14 }],
    ["polygon", { points: "12 3 21 10 18 21 6 21 3 10" }],
    ["polygon", { points: "12 3 21 7.5 21 16.5 12 21 3 16.5 3 7.5" }],
    ["path", { d: "M3 8h6M1 12h8M3 16h6m3-10 8 6-8 6" }],
  ];
  const shapeIndex = comboGlyphStage(combo);
  const [elementName, attributes] = shapes[shapeIndex];
  const shape = document.createElementNS(SVG_NAMESPACE, elementName);
  for (const [name, value] of Object.entries(attributes)) {
    shape.setAttribute(name, String(value));
  }
  svg.append(shape);
  return svg;
}

export function createSignalRunController({
  announce = () => {},
  showStorageError = () => {},
  onExit = () => {},
  now = Date.now,
  random = Math.random,
} = {}) {
  const elements = {
    ready: document.querySelector("#signal-run-ready"),
    live: document.querySelector("#signal-run-live"),
    paused: document.querySelector("#signal-run-paused"),
    result: document.querySelector("#signal-run-result"),
    readyBest: document.querySelector("#game-ready-best"),
    readyLast: document.querySelector("#game-ready-last"),
    best: document.querySelector("#signal-run-side-best"),
    last: document.querySelector("#signal-run-side-last"),
    rounds: document.querySelector("#signal-run-side-rounds"),
    todayBest: document.querySelector("#today-game-best"),
    countdown: document.querySelector("#signal-run-countdown"),
    time: document.querySelector("#signal-run-time"),
    timeFill: document.querySelector("#signal-run-time-fill"),
    score: document.querySelector("#signal-run-score"),
    combo: document.querySelector("#signal-run-combo"),
    comboNote: document.querySelector("#signal-run-combo-note"),
    grid: document.querySelector("#signal-run-grid"),
    pausedTime: document.querySelector("#signal-run-paused-time"),
    finalScore: document.querySelector("#signal-run-final-score"),
    finalBest: document.querySelector("#signal-run-final-best"),
    finalCombo: document.querySelector("#signal-run-final-combo"),
    finalHits: document.querySelector("#signal-run-final-hits"),
    record: document.querySelector("#signal-run-record"),
    sound: document.querySelector("#signal-run-sound"),
  };
  const tiles = [...elements.grid.querySelectorAll("[data-tile-index]")];
  let phase = "ready";
  let round = null;
  let pausedSnapshot = null;
  let countdownEndsAt = 0;
  let stats = null;
  let soundEnabled = false;
  let timerId = null;
  let pendingActions = 0;
  let roundFinalized = false;
  let initialized = false;

  function reportError(error, fallback) {
    showStorageError(error?.message || fallback);
  }

  function showPhase() {
    elements.ready.hidden = phase !== "ready";
    elements.live.hidden = phase !== "countdown" && phase !== "live";
    elements.paused.hidden = phase !== "paused";
    elements.result.hidden = phase !== "result";
    const gamePanel = document.querySelector('[data-panel="game"]');
    document.body.classList.toggle("is-game-open", gamePanel?.classList.contains("is-active") === true);
  }

  function renderStats() {
    const best = stats?.bestScore;
    const last = stats?.lastScore;
    const bestText = best === null || best === undefined ? "—" : String(best);
    const lastText = last === null || last === undefined ? "—" : String(last);
    elements.readyBest.textContent = bestText;
    elements.readyLast.textContent = lastText;
    elements.best.textContent = bestText;
    elements.last.textContent = lastText;
    elements.rounds.textContent = String(stats?.roundsPlayed ?? 0);
    if (elements.todayBest) elements.todayBest.textContent = bestText;
  }

  function renderGrid() {
    const interactive = phase === "live";
    for (const tile of tiles) {
      const index = Number(tile.dataset.tileIndex);
      const active = interactive && round?.targetIndex === index;
      const row = Math.floor(index / 3) + 1;
      const column = (index % 3) + 1;
      tile.disabled = !interactive;
      tile.classList.toggle("is-target", active);
      tile.setAttribute(
        "aria-label",
        `Row ${row}, column ${column}: ${
          active
            ? `signal, tap now${round.combo > 0 ? `, ${round.combo} hit combo` : ""}`
            : "empty"
        }`,
      );
      const glyph = active ? String(comboGlyphStage(round.combo)) : "";
      if (tile.dataset.glyph !== glyph) {
        tile.replaceChildren();
        if (active) tile.append(createComboGlyph(round.combo));
        if (glyph) tile.dataset.glyph = glyph;
        else delete tile.dataset.glyph;
      }
    }
  }

  function render() {
    showPhase();
    renderStats();
    if (phase === "live" || phase === "countdown") {
      const remaining =
        phase === "countdown" ? SIGNAL_RUN_ROUND_MS : remainingRoundMs(round, now());
      const score = round?.score ?? 0;
      const combo = round?.combo ?? 0;
      elements.score.textContent = String(score);
      elements.combo.textContent = `×${comboMultiplier(combo)}`;
      elements.comboNote.textContent = `${combo} ${combo === 1 ? "hit" : "hits"}`;
      const displayedRemaining =
        phase === "countdown"
          ? Math.max(0, remaining - Math.max(0, countdownEndsAt - now()))
          : remaining;
      elements.time.textContent = formatGameTime(displayedRemaining);
      elements.timeFill.style.transform = `scaleX(${Math.max(0, displayedRemaining / SIGNAL_RUN_ROUND_MS)})`;
      const countdown = Math.max(0, Math.ceil((countdownEndsAt - now()) / 1000));
      elements.countdown.hidden = phase !== "countdown";
      elements.countdown.textContent = countdown > 0 ? String(countdown) : "Go";
      renderGrid();
    } else {
      elements.countdown.hidden = true;
      renderGrid();
    }
    if (phase === "paused" && pausedSnapshot) {
      elements.pausedTime.textContent = formatGameTime(pausedSnapshot.remainingRoundMs);
    }
  }

  function clearTimer() {
    if (timerId !== null) window.clearTimeout(timerId);
    timerId = null;
  }

  function scheduleTick() {
    clearTimer();
    if (phase !== "countdown" && phase !== "live") return;
    timerId = window.setTimeout(tick, TICK_MS);
  }

  function finishRound() {
    if (phase !== "live" || roundFinalized) return;
    roundFinalized = true;
    clearTimer();
    phase = "result";
    const result = recordRoundResult(stats, round.score, now());
    stats = result.stats;
    elements.finalScore.textContent = String(round.score);
    elements.finalBest.textContent = stats.bestScore === null ? "—" : String(stats.bestScore);
    elements.finalCombo.textContent = String(round.bestCombo);
    elements.finalHits.textContent = String(round.hits);
    elements.record.hidden = !result.isRecord;
    render();
    announce(`Glyph Shift finished. Score ${round.score}${result.isRecord ? ". New personal best." : "."}`);

    Promise.all([saveSignalRunStats(stats), clearSignalRunSession()])
      .then(() => {
        if (result.isRecord && soundEnabled) playSignalRunRecord();
      })
      .catch((error) => reportError(error, "The Glyph Shift result could not be saved."));
  }

  function tick() {
    timerId = null;
    const currentTime = now();
    if (phase === "countdown") {
      if (currentTime >= countdownEndsAt) {
        phase = "live";
        round = createRoundState({ now: currentTime, random });
        announce("Glyph Shift started. Tap the lit tile.");
      }
    } else if (phase === "live") {
      if (remainingRoundMs(round, currentTime) <= 0) {
        finishRound();
        return;
      }
      if (remainingTargetMs(round, currentTime) <= 0) {
        const expired = expireTarget(round, currentTime, random);
        if (expired.outcome === "expired") {
          round = expired.round;
        }
      }
    }
    render();
    scheduleTick();
  }

  async function beginRound() {
    if (pendingActions > 0 || !initialized) return;
    pendingActions += 1;
    clearTimer();
    round = null;
    pausedSnapshot = null;
    roundFinalized = false;
    countdownEndsAt = now() + COUNTDOWN_MS;
    phase = "countdown";
    render();
    try {
      const audioReady = soundEnabled ? prepareAudio() : null;
      await clearSignalRunSession();
      if (audioReady) void audioReady;
      if (phase === "countdown") scheduleTick();
    } catch (error) {
      if (phase === "countdown") {
        phase = "ready";
        render();
      }
      reportError(error, "The previous Glyph Shift session could not be cleared.");
    } finally {
      pendingActions -= 1;
    }
  }

  async function pause(reason = "paused") {
    if (phase !== "live" && phase !== "countdown") return;
    const currentTime = now();
    if (phase === "live" && remainingRoundMs(round, currentTime) <= 0) {
      finishRound();
      return;
    }
    clearTimer();
    if (phase === "countdown") {
      const partialRound = createRoundState({ now: currentTime, random });
      pausedSnapshot = createPausedRound(partialRound, currentTime);
      round = partialRound;
    } else {
      pausedSnapshot = createPausedRound(round, currentTime);
    }
    if (!pausedSnapshot) {
      finishRound();
      return;
    }
    phase = "paused";
    render();
    pendingActions += 1;
    try {
      await saveSignalRunSession(pausedSnapshot);
      announce(reason === "hidden" ? "Glyph Shift paused because the page is hidden." : "Glyph Shift paused.");
    } catch (error) {
      reportError(error, "The paused Glyph Shift session could not be saved.");
    } finally {
      pendingActions -= 1;
    }
  }

  async function resume() {
    if (phase !== "paused" || !pausedSnapshot || pendingActions > 0) return;
    pendingActions += 1;
    try {
      const audioReady = soundEnabled ? prepareAudio() : null;
      await clearSignalRunSession();
      if (
        document.hidden ||
        !document.querySelector('[data-panel="game"]')?.classList.contains("is-active")
      ) {
        await saveSignalRunSession(pausedSnapshot);
        return;
      }
      round = resumePausedRound(pausedSnapshot, now());
      pausedSnapshot = null;
      if (!round) {
        phase = "ready";
        render();
        return;
      }
      phase = "live";
      roundFinalized = false;
      render();
      if (audioReady) void audioReady;
      scheduleTick();
      announce("Glyph Shift resumed.");
    } catch (error) {
      reportError(error, "The paused Glyph Shift session could not be resumed.");
    } finally {
      pendingActions -= 1;
    }
  }

  async function restart() {
    if (pendingActions > 0) return;
    pendingActions += 1;
    try {
      await clearSignalRunSession();
      phase = "ready";
      round = null;
      pausedSnapshot = null;
      roundFinalized = false;
      render();
    } catch (error) {
      reportError(error, "The paused Glyph Shift session could not be cleared.");
    } finally {
      pendingActions -= 1;
    }
  }

  async function exit() {
    await pause();
    onExit();
  }

  function handleTileClick(event) {
    const tile = event.target.closest("[data-tile-index]");
    if (!tile || phase !== "live") return;
    const result = resolveTap(round, Number(tile.dataset.tileIndex), now(), random);
    if (result.outcome === "ignored") return;
    if (result.outcome === "wrong") {
      round = result.round;
      render();
      tile.classList.add("is-wrong");
      window.setTimeout(() => tile.classList.remove("is-wrong"), 180);
      announce("Not that tile. Combo reset; score kept.");
      return;
    }
    round = result.round;
    const hitTile = tiles.find((item) => Number(item.dataset.tileIndex) === Number(tile.dataset.tileIndex));
    hitTile?.classList.add("is-hit");
    window.setTimeout(() => hitTile?.classList.remove("is-hit"), 180);
    render();
    if (soundEnabled) playSignalRunHit(result.multiplier);
  }

  function handleGridKeydown(event) {
    if (phase !== "live" && phase !== "countdown") return;
    const current = Number(event.target.closest("[data-tile-index]")?.dataset.tileIndex);
    if (!Number.isInteger(current)) return;
    let next = current;
    if (event.key === "ArrowRight") next = Math.min(8, current + 1);
    else if (event.key === "ArrowLeft") next = Math.max(0, current - 1);
    else if (event.key === "ArrowDown") next = Math.min(8, current + 3);
    else if (event.key === "ArrowUp") next = Math.max(0, current - 3);
    else return;
    event.preventDefault();
    tiles[next].focus();
  }

  function handleGlobalKeydown(event) {
    if (!document.querySelector('[data-panel="game"]')?.classList.contains("is-active")) return;
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target.matches("input, textarea, select, [contenteditable='true']")) return;
    if (event.key.toLowerCase() !== "p") return;
    event.preventDefault();
    if (phase === "live" || phase === "countdown") void pause();
    else if (phase === "paused") void resume();
  }

  document.querySelector("#signal-run-play").addEventListener("click", () => void beginRound());
  document.querySelector("#signal-run-again").addEventListener("click", () => void beginRound());
  document.querySelector("#signal-run-pause").addEventListener("click", () => void pause());
  document.querySelector("#signal-run-resume").addEventListener("click", () => void resume());
  document.querySelector("#signal-run-restart").addEventListener("click", () => void restart());
  document.querySelector("#signal-run-exit").addEventListener("click", () => void exit());
  document.querySelector("#signal-run-exit-paused").addEventListener("click", () => void exit());
  document.querySelector("#signal-run-exit-top").addEventListener("click", () => void exit());
  document.querySelector("#signal-run-return").addEventListener("click", () => onExit());
  elements.grid.addEventListener("click", handleTileClick);
  elements.grid.addEventListener("keydown", handleGridKeydown);
  document.addEventListener("keydown", handleGlobalKeydown);
  elements.sound.addEventListener("change", async () => {
    const previous = soundEnabled;
    soundEnabled = elements.sound.checked;
    const audioReady = soundEnabled ? prepareAudio() : null;
    try {
      await saveSignalRunSoundEnabled(soundEnabled);
      if (audioReady) await audioReady;
    } catch (error) {
      soundEnabled = previous;
      elements.sound.checked = previous;
      reportError(error, "The Glyph Shift sound preference could not be saved.");
    }
  });

  return {
    async init() {
      try {
        const stored = await loadSignalRunGame();
        stats = stored.stats;
        soundEnabled = stored.soundEnabled;
        elements.sound.checked = soundEnabled;
        if (stored.pausedRound) {
          pausedSnapshot = stored.pausedRound;
          phase = "paused";
          announce("A paused Glyph Shift round is ready to resume.");
        }
      } catch (error) {
        stats = { bestScore: null, lastScore: null, lastPlayedAt: null, roundsPlayed: 0 };
        reportError(error, "Glyph Shift records could not be loaded.");
      }
      initialized = true;
      render();
    },
    render,
    onNavigateAway() {
      if (phase === "live" || phase === "countdown") void pause("paused");
    },
    pauseOnHidden() {
      if (phase === "live" || phase === "countdown") void pause("hidden");
    },
    pauseForOverlay() {
      if (phase === "live" || phase === "countdown") void pause("paused");
    },
  };
}
