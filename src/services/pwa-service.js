/**
 * Manages service-worker registration, quiet throttled update checks,
 * dialog-safe reload guarding, storage persistence reporting, and browser
 * install prompt handling.
 */
export function createPwaService({ announce, isDialogOpen }) {
  const storageStatusEl = document.querySelector("#app-storage-status");
  const offlineStatusEl = document.querySelector("#app-offline-status");
  const updateBanner = document.querySelector("#update-banner");
  const updateReloadButton = document.querySelector("#update-reload");
  const updateBannerMessage = document.querySelector("#update-banner-message");
  const installAppButton = document.querySelector("#install-app-button");
  const installAppNote = document.querySelector("#install-app-note");

  let serviceWorkerRegistration = null;
  let updateReloadRequested = false;
  let lastUpdateCheckAt = 0;
  let deferredInstallPrompt = null;

  function setOfflineStatus(text) {
    if (offlineStatusEl) offlineStatusEl.textContent = text;
  }

  function updateReloadAvailability() {
    if (!updateReloadButton || !updateBannerMessage) return;
    const dialogOpen = isDialogOpen();
    updateReloadButton.disabled = dialogOpen;
    updateBannerMessage.textContent = dialogOpen
      ? "A new version is ready. Save or close the open dialog before reloading."
      : "A new version of NextMove is ready.";
  }

  function showUpdateBanner() {
    if (!updateBanner) return;
    updateBanner.hidden = false;
    updateReloadAvailability();
    announce("A new version of NextMove is ready. Reload when convenient.");
  }

  async function checkForAppUpdate() {
    if (!serviceWorkerRegistration || !navigator.onLine) return;
    const now = Date.now();
    if (now - lastUpdateCheckAt < 5 * 60 * 1000) return;
    lastUpdateCheckAt = now;
    try {
      await serviceWorkerRegistration.update();
    } catch {
      setOfflineStatus("Update check unavailable; the current version remains usable");
    }
  }

  async function initializeStorageInfo() {
    if (!storageStatusEl) return;
    if (!("storage" in navigator) || typeof navigator.storage.persist !== "function") {
      storageStatusEl.textContent = "Persistence API unavailable";
      return;
    }
    try {
      let persisted = false;
      if (typeof navigator.storage.persisted === "function") {
        persisted = await navigator.storage.persisted();
      }
      if (!persisted) {
        persisted = await navigator.storage.persist();
      }
      storageStatusEl.textContent = persisted
        ? "Persistent storage granted"
        : "Best effort — the browser may clear data under pressure";
    } catch {
      storageStatusEl.textContent = "Persistence status unavailable";
    }
  }

  function isAppInstalled() {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      navigator.standalone === true
    );
  }

  function initializeInstallPrompt() {
    if (!installAppNote || !installAppButton) return;
    if (isAppInstalled()) {
      installAppNote.textContent = "NextMove is installed on this device.";
      return;
    }
    if (/iPad|iPhone|iPod/.test(navigator.userAgent)) {
      installAppNote.textContent =
        "To install, open the Share menu in Safari and choose Add to Home Screen.";
    }
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator) || window.location.protocol === "file:") {
      setOfflineStatus("Unavailable — serve the app over localhost or HTTPS");
      return;
    }

    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (updateReloadRequested) {
        updateReloadRequested = false;
        window.location.reload();
      }
    });

    navigator.serviceWorker
      .register("./sw.js")
      .then((registration) => {
        serviceWorkerRegistration = registration;
        setOfflineStatus("Preparing app shell cache");
        void checkForAppUpdate();
        void navigator.serviceWorker.ready.then(() => {
          setOfflineStatus("Ready offline after this load");
        });

        if (registration.waiting) showUpdateBanner();
        registration.addEventListener("updatefound", () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              showUpdateBanner();
            }
          });
        });
      })
      .catch(() => {
        setOfflineStatus("Service worker registration failed");
      });
  }

  function init() {
    updateReloadButton?.addEventListener("click", () => {
      if (isDialogOpen()) return;
      const waiting = serviceWorkerRegistration?.waiting;
      if (!waiting) {
        window.location.reload();
        return;
      }
      updateReloadRequested = true;
      waiting.postMessage({ type: "SKIP_WAITING" });
    });

    window.addEventListener("online", () => {
      if (navigator.serviceWorker?.controller) setOfflineStatus("Ready offline after this load");
      void checkForAppUpdate();
    });
    window.addEventListener("focus", () => {
      void checkForAppUpdate();
    });
    window.addEventListener("offline", () => {
      announce("You are offline. NextMove continues to work.");
    });

    window.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      deferredInstallPrompt = event;
      if (installAppButton) installAppButton.hidden = false;
      if (installAppNote) {
        installAppNote.textContent = "Install NextMove on this device for quick access.";
      }
    });

    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      if (installAppButton) installAppButton.hidden = true;
      if (installAppNote) installAppNote.textContent = "NextMove is installed on this device.";
      announce("NextMove installed");
    });

    installAppButton?.addEventListener("click", async () => {
      if (!deferredInstallPrompt) {
        if (installAppNote) {
          installAppNote.textContent =
            "Use your browser’s menu to install NextMove or add it to your Home Screen.";
        }
        return;
      }
      const prompt = deferredInstallPrompt;
      deferredInstallPrompt = null;
      installAppButton.hidden = true;
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (installAppNote) {
        installAppNote.textContent =
          choice.outcome === "accepted"
            ? "NextMove is being installed."
            : "You can install NextMove later from your browser menu.";
      }
    });

    void initializeStorageInfo();
    initializeInstallPrompt();
    registerServiceWorker();
  }

  return {
    init,
    checkForAppUpdate,
    updateReloadAvailability,
  };
}
