import { getSetting, setSetting } from "../data/settings-repository.js";
import {
  ACCENT_PALETTES,
  DEFAULT_ACCENT_COLOR,
  isAccentColor,
} from "../domain/appearance.js";

const VALID_THEMES = new Set(["system", "light", "dark"]);

/**
 * Coordinates light/dark/system theme tokens, the eight accent palettes,
 * `<meta name="theme-color">`, and tinting of the original NextMove SVG artwork
 * in-app and in the browser tab.
 */
export function createAppearanceService({ announce, showStorageError }) {
  const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  let currentThemePreference = "system";
  let currentAccent = DEFAULT_ACCENT_COLOR;
  let originalIconMarkupPromise = null;

  function updateThemeButtons(preference) {
    document.querySelectorAll(".theme-option").forEach((button) => {
      const active = button.dataset.themeValue === preference;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  /**
   * Re-tints the original NextMove SVG artwork in memory via a data URL rather than
   * maintaining separate icon files per palette. Installed Home Screen icons remain
   * controlled by the browser/OS and may stay cached from install time.
   */
  async function updateBrandIconColor(palette) {
    try {
      originalIconMarkupPromise ??= fetch("./assets/icons/icon.svg").then((response) => {
        if (!response.ok) throw new Error("The original app icon could not be loaded.");
        return response.text();
      });
      const markup = await originalIconMarkupPromise;
      const tintedIcon = markup
        .replaceAll("#82E5DF", palette.light)
        .replaceAll("#42BDB9", palette.value)
        .replaceAll("#196F70", palette.dark)
        .replaceAll("#176C6D", palette.dark)
        .replaceAll("#5DD1CF", palette.value)
        .replaceAll("#D9F5F1", palette.pale);
      const iconUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(tintedIcon)}`;
      document.querySelectorAll(".brand-icon").forEach((image) => {
        image.src = iconUrl;
      });
      const favicon = document.querySelector('link[rel="icon"][type="image/svg+xml"]');
      if (favicon) favicon.href = iconUrl;
    } catch {
      showStorageError("The app icon color could not be updated.");
    }
  }

  function applyAccent(value) {
    const safeValue = isAccentColor(value) ? value : DEFAULT_ACCENT_COLOR;
    const palette = ACCENT_PALETTES.find((option) => option.value === safeValue);
    currentAccent = safeValue;
    document.documentElement.dataset.accent = palette.token;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", safeValue);
    document.querySelectorAll(".accent-option").forEach((button) => {
      const active = button.dataset.accentValue === safeValue;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    void updateBrandIconColor(palette);
  }

  function applyTheme(preference) {
    const safePreference = VALID_THEMES.has(preference) ? preference : "system";
    currentThemePreference = safePreference;
    const resolved =
      safePreference === "system" ? (mediaQuery.matches ? "dark" : "light") : safePreference;
    document.documentElement.dataset.theme = resolved;
    updateThemeButtons(safePreference);
    applyAccent(currentAccent);
  }

  async function init() {
    let preference = await getSetting("theme");
    if (!VALID_THEMES.has(preference)) {
      const legacy = localStorage.getItem("nextmove-theme");
      preference = legacy === "light" || legacy === "dark" ? legacy : "system";
      await setSetting("theme", preference);
      localStorage.removeItem("nextmove-theme");
    }
    applyTheme(preference);

    const accent = await getSetting("accentColor");
    applyAccent(accent);

    document.querySelector("#theme-segmented")?.addEventListener("click", async (event) => {
      const button = event.target.closest(".theme-option");
      if (!button) return;
      const next = button.dataset.themeValue;
      if (!VALID_THEMES.has(next)) return;
      const previous = currentThemePreference;
      applyTheme(next);
      try {
        await setSetting("theme", next);
        announce(`Theme set to ${next}`);
      } catch {
        applyTheme(previous);
        showStorageError("The theme changed for this session, but the preference could not be saved.");
      }
    });

    document.querySelector("#accent-segmented")?.addEventListener("click", async (event) => {
      const button = event.target.closest(".accent-option");
      if (!button) return;
      const previous = currentAccent;
      applyAccent(button.dataset.accentValue);
      try {
        await setSetting("accentColor", currentAccent);
        announce("Accent color updated");
      } catch (error) {
        applyAccent(previous);
        showStorageError(error.message || "The accent color could not be saved.");
      }
    });

    mediaQuery.addEventListener("change", () => {
      if (currentThemePreference === "system") applyTheme("system");
    });
  }

  return {
    init,
    applyTheme,
    applyAccent,
    syncControls() {
      updateThemeButtons(currentThemePreference);
    },
    getThemePreference() {
      return currentThemePreference;
    },
    getAccentColor() {
      return currentAccent;
    },
  };
}
