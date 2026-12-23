import type { Hono } from "hono";
import type { AppEnv } from "../types";
import { PluginRegistry } from "./registry";
import { slideshowPlugin } from "../../plugins/slideshow";
import { cleanPlugin } from "../../plugins/clean";
import { explorerPlugin } from "../../plugins/explorer";
import { montagePlugin } from "../../plugins/montage";

/**
 * Registers all built-in repository plugins and mounts their guarded routers.
 * Called during server startup after database initialization.
 */
export async function initPlugins(app: Hono<AppEnv>): Promise<void> {
  PluginRegistry.register(slideshowPlugin);
  PluginRegistry.register(cleanPlugin);
  PluginRegistry.register(explorerPlugin);
  PluginRegistry.register(montagePlugin);

  PluginRegistry.mountRouters(app);
  await PluginRegistry.emit("app:startup", {});
}

export { PluginRegistry, isPluginAdmin, pluginGuard } from "./registry";
export type { MyBooruPlugin, PluginStatus, UISlotContext, UISlotName } from "./types";
