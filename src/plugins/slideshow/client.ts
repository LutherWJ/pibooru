import { registerClientPlugin, type ClientHelpers } from "../../client/plugin-api";

const STORAGE_ENABLED_KEY = "mybooru_slideshow_autoscroll";
const STORAGE_SPEED_KEY = "mybooru_slideshow_speed";

let autoScrollTimer: number | null = null;
let initializedListeners = false;

function isAutoScrollEnabled(): boolean {
  return localStorage.getItem(STORAGE_ENABLED_KEY) === "1";
}

function getAutoScrollSpeedSec(): number {
  const raw = parseFloat(localStorage.getItem(STORAGE_SPEED_KEY) || "5");
  return Number.isFinite(raw) && raw >= 1 && raw <= 120 ? raw : 5;
}

function clearAutoScrollTimer(): void {
  if (autoScrollTimer !== null) {
    window.clearTimeout(autoScrollTimer);
    autoScrollTimer = null;
  }
}

function syncControls(): void {
  const toggleBtn = document.getElementById("viewer-autoscroll-toggle");
  const speedSelect = document.getElementById("viewer-autoscroll-speed") as HTMLSelectElement | null;
  const enabled = isAutoScrollEnabled();
  const speed = getAutoScrollSpeedSec();

  if (toggleBtn) {
    toggleBtn.textContent = enabled ? "Auto: On" : "Auto: Off";
    toggleBtn.classList.toggle("active", enabled);
    toggleBtn.setAttribute("aria-pressed", enabled ? "true" : "false");
  }
  if (speedSelect) {
    speedSelect.value = String(speed);
  }
}

function scheduleNext(helpers?: ClientHelpers): void {
  clearAutoScrollTimer();
  if (!window.location.pathname.startsWith("/viewer")) return;
  if (!isAutoScrollEnabled()) return;

  const hasNext = Boolean(document.querySelector('a[rel="next"]'));
  if (!hasNext) return;

  const delayMs = getAutoScrollSpeedSec() * 1000;
  autoScrollTimer = window.setTimeout(() => {
    // Pause advance while user is typing in the tag search box
    if (document.activeElement?.id === "viewer-tags-input") {
      scheduleNext(helpers);
      return;
    }
    if (helpers) {
      helpers.navigatePage("next");
    } else {
      const nextLink = document.querySelector('a[rel="next"]') as HTMLElement | null;
      nextLink?.click();
    }
  }, delayMs);
}

function bindDocumentListeners(): void {
  if (initializedListeners) return;
  initializedListeners = true;

  document.addEventListener("click", (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest("#viewer-autoscroll-toggle")) {
      const nextState = !isAutoScrollEnabled();
      localStorage.setItem(STORAGE_ENABLED_KEY, nextState ? "1" : "0");
      syncControls();
      scheduleNext();
    }
  });

  document.addEventListener("change", (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.id === "viewer-autoscroll-speed") {
      const select = target as HTMLSelectElement;
      localStorage.setItem(STORAGE_SPEED_KEY, select.value);
      scheduleNext();
    }
  });

  document.addEventListener("htmx:afterSwap", () => {
    if (window.location.pathname.startsWith("/viewer")) {
      syncControls();
      scheduleNext();
    } else {
      clearAutoScrollTimer();
    }
  });
}

registerClientPlugin({
  matchPath: (pathname) => pathname.startsWith("/viewer"),
  onInit: () => {
    bindDocumentListeners();
    syncControls();
    scheduleNext();
  },
  onKeyDown: (e, key, helpers) => {
    switch (key) {
      case "l":
      case "arrowright":
      case "d":
        clearAutoScrollTimer();
        helpers.navigatePage("next");
        return true;
      case "h":
      case "arrowleft":
      case "a":
        clearAutoScrollTimer();
        helpers.navigatePage("prev");
        return true;
      case "/":
      case "s":
      case "q": {
        e.preventDefault();
        const searchInput = document.getElementById("viewer-tags-input");
        if (searchInput) searchInput.focus();
        return true;
      }
      case "?":
        e.preventDefault();
        helpers.toggleHelp();
        return true;
    }
    return false;
  },
  onEscape: (helpers) => {
    clearAutoScrollTimer();
    helpers.goBack();
    return true;
  },
  onSwipe: (dir, helpers) => {
    if (dir === "left") {
      clearAutoScrollTimer();
      helpers.navigatePage("next");
      return true;
    }
    if (dir === "right") {
      clearAutoScrollTimer();
      helpers.navigatePage("prev");
      return true;
    }
    if (dir === "tap") {
      const overlay = document.getElementById("viewer-overlay");
      if (overlay) {
        overlay.classList.toggle("visible");
      }
      return true;
    }
    return false;
  },
});
