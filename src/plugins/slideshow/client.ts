import { registerClientPlugin } from "../../client/plugin-api";

registerClientPlugin({
  matchPath: (pathname) => pathname.startsWith("/viewer"),
  onKeyDown: (e, key, helpers) => {
    switch (key) {
      case "l":
      case "arrowright":
      case "d":
        helpers.navigatePage("next");
        return true;
      case "h":
      case "arrowleft":
      case "a":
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
    helpers.goBack();
    return true;
  },
  onSwipe: (dir, helpers) => {
    if (dir === "left") {
      helpers.navigatePage("next");
      return true;
    }
    if (dir === "right") {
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
