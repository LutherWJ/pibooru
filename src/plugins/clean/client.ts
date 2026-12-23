import { registerClientPlugin } from "../../client/plugin-api";

function cleanNavigate(dir: "next" | "prev") {
  const stage = document.getElementById("clean-media-element");
  const link = document.querySelector(
    dir === "next" ? "#clean-next-btn, #clean-next-link" : "#clean-prev-btn, #clean-prev-link"
  ) as HTMLElement | null;
  if (link && !link.hasAttribute("disabled")) {
    if (stage) {
      stage.classList.add(dir === "next" ? "cleaning-next" : "cleaning-prev");
    }
    const htmx = (window as unknown as { htmx?: { trigger: (el: HTMLElement, ev: string) => void } }).htmx;
    if (htmx) {
      htmx.trigger(link, "click");
    } else {
      link.click();
    }
  }
}

function cleanDelete() {
  const deleteBtn = document.getElementById("clean-delete-btn") as HTMLElement | null;
  if (deleteBtn && !deleteBtn.hasAttribute("disabled")) {
    const stage = document.getElementById("clean-media-element");
    if (stage) {
      stage.classList.add("cleaning-delete");
    }
    const htmx = (window as unknown as { htmx?: { trigger: (el: HTMLElement, ev: string) => void } }).htmx;
    if (htmx) {
      htmx.trigger(deleteBtn, "click");
    } else {
      deleteBtn.click();
    }
  }
}

registerClientPlugin({
  matchPath: (pathname) => pathname.startsWith("/clean"),
  onInit: () => {
    const active = document.activeElement as HTMLElement | null;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) {
      active.blur();
    }
  },
  onKeyDown: (e, key, helpers) => {
    switch (key) {
      // Next / Keep
      case "d":
      case "e":
      case "w":
      case " ":
      case "arrowright":
      case "l":
      case "j":
      case "enter":
      case "n":
        e.preventDefault();
        cleanNavigate("next");
        return true;

      // Prev
      case "a":
      case "q":
      case "arrowleft":
      case "h":
      case "k":
      case "p":
        e.preventDefault();
        cleanNavigate("prev");
        return true;

      // Delete & Next
      case "s":
      case "x":
      case "delete":
      case "backspace":
        e.preventDefault();
        cleanDelete();
        return true;

      // Quick search focus
      case "/": {
        e.preventDefault();
        const searchInput = document.getElementById("clean-tags-input") as HTMLInputElement | null;
        if (searchInput) {
          searchInput.focus();
          searchInput.select();
        }
        return true;
      }

      case "?":
        e.preventDefault();
        helpers.toggleHelp();
        return true;
    }
    return false;
  },
  onEscape: () => {
    window.location.href = "/";
    return true;
  },
  onSwipe: (dir) => {
    if (dir === "left") {
      cleanNavigate("next");
      return true;
    }
    if (dir === "right") {
      cleanNavigate("prev");
      return true;
    }
    if (dir === "down") {
      cleanDelete();
      return true;
    }
    return false;
  },
});
