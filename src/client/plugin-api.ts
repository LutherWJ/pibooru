export interface ClientHelpers {
  navigatePage: (dir: "next" | "prev") => void;
  toggleHelp: () => void;
  goBack: () => void;
}

export interface ClientPagePlugin {
  matchPath: (pathname: string) => boolean;
  onInit?: () => void;
  onKeyDown?: (e: KeyboardEvent, key: string, helpers: ClientHelpers) => boolean | void;
  onEscape?: (helpers: ClientHelpers) => boolean | void;
  onSwipe?: (dir: "left" | "right" | "down" | "tap", helpers: ClientHelpers) => boolean | void;
}

type PluginWindow = Window & { __mybooruPlugins?: ClientPagePlugin[] };

export function registerClientPlugin(plugin: ClientPagePlugin): void {
  const win = window as unknown as PluginWindow;
  if (!win.__mybooruPlugins) {
    win.__mybooruPlugins = [];
  }
  win.__mybooruPlugins.push(plugin);
  if (plugin.matchPath(window.location.pathname)) {
    plugin.onInit?.();
  }
}

export function getMatchingClientPlugins(pathname = window.location.pathname): ClientPagePlugin[] {
  const win = window as unknown as PluginWindow;
  return (win.__mybooruPlugins || []).filter((p) => p.matchPath(pathname));
}
