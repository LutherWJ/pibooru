import { Hono, type MiddlewareHandler } from "hono";
import type { JSX } from "hono/jsx/jsx-runtime";
import { db } from "../db";
import type { User } from "../db/schema";
import { logger } from "../util/logger";
import type { AppEnv } from "../types";
import type {
  MyBooruPlugin,
  PluginHookMap,
  PluginStatus,
  UISlotContext,
  UISlotName,
} from "./types";

/**
 * RBAC-ready guard for plugin administration.
 * In single-user mode, any authenticated user is an admin.
 * If a `role` field is added to User in the future, only `admin` is permitted.
 */
export function isPluginAdmin(user?: User | null): boolean {
  if (!user) return false;
  const maybeRole = (user as User & { role?: string }).role;
  if (typeof maybeRole === "string") {
    return maybeRole === "admin";
  }
  return true;
}

/**
 * Middleware that returns 404 when a plugin is disabled at runtime.
 */
export function pluginGuard(pluginId: string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!PluginRegistry.isEnabled(pluginId)) {
      return c.notFound();
    }
    return await next();
  };
}

class Registry {
  private plugins = new Map<string, MyBooruPlugin>();
  private enabledCache = new Map<string, boolean>();
  private mountedIds = new Set<string>();

  /**
   * Register a plugin, persist its default enabled state if new,
   * and execute any pending plugin-scoped migrations.
   */
  register(plugin: MyBooruPlugin): void {
    if (this.plugins.has(plugin.id)) {
      return;
    }

    this.plugins.set(plugin.id, plugin);

    const defaultEnabled = plugin.defaultEnabled !== false ? 1 : 0;
    db.run(
      "INSERT OR IGNORE INTO plugins (id, enabled) VALUES (?, ?)",
      [plugin.id, defaultEnabled]
    );

    const row = db
      .query("SELECT enabled FROM plugins WHERE id = ?")
      .get(plugin.id) as { enabled: number } | null;
    const isEnabled = row ? row.enabled === 1 : defaultEnabled === 1;
    this.enabledCache.set(plugin.id, isEnabled);

    if (plugin.migrations && plugin.migrations.length > 0) {
      this.runPluginMigrations(plugin);
    }

    logger.info(
      { domain: "PLUGINS", pluginId: plugin.id, enabled: isEnabled },
      `Registered plugin: ${plugin.name} (${plugin.version})`
    );
  }

  private runPluginMigrations(plugin: MyBooruPlugin): void {
    const executed = new Set(
      db
        .query("SELECT name FROM _plugin_migrations WHERE plugin_id = ?")
        .all(plugin.id)
        .map((r: any) => r.name as string)
    );

    const fkStatus = db.query("PRAGMA foreign_keys").get() as {
      foreign_keys: number;
    };
    db.run("PRAGMA foreign_keys = OFF;");

    try {
      for (const migration of plugin.migrations || []) {
        if (!executed.has(migration.name)) {
          logger.info(
            { domain: "DB", pluginId: plugin.id, migration: migration.name },
            "Executing plugin migration"
          );
          db.transaction(() => {
            db.run(migration.sql);
            db.run(
              "INSERT INTO _plugin_migrations (plugin_id, name) VALUES (?, ?)",
              [plugin.id, migration.name]
            );
          })();
        }
      }
    } finally {
      if (fkStatus.foreign_keys === 1) {
        db.run("PRAGMA foreign_keys = ON;");
      }
    }
  }

  isEnabled(id: string): boolean {
    if (!this.plugins.has(id)) return false;
    if (this.enabledCache.has(id)) {
      return this.enabledCache.get(id)!;
    }
    const row = db
      .query("SELECT enabled FROM plugins WHERE id = ?")
      .get(id) as { enabled: number } | null;
    const enabled = row ? row.enabled === 1 : true;
    this.enabledCache.set(id, enabled);
    return enabled;
  }

  setEnabled(id: string, enabled: boolean): boolean {
    if (!this.plugins.has(id)) return false;
    db.run(
      "INSERT INTO plugins (id, enabled, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, updated_at = CURRENT_TIMESTAMP",
      [id, enabled ? 1 : 0]
    );
    this.enabledCache.set(id, enabled);
    logger.info(
      { domain: "PLUGINS", pluginId: id, enabled },
      `Plugin ${id} ${enabled ? "enabled" : "disabled"}`
    );
    return true;
  }

  listStatuses(): PluginStatus[] {
    return Array.from(this.plugins.values()).map((p) => ({
      id: p.id,
      name: p.name,
      version: p.version,
      description: p.description,
      enabled: this.isEnabled(p.id),
    }));
  }

  mountRouters(app: Hono<AppEnv>): void {
    for (const plugin of this.plugins.values()) {
      if (!plugin.router || this.mountedIds.has(plugin.id)) continue;
      const guarded = new Hono<AppEnv>();
      const paths = new Set(plugin.router.routes.map((r) => r.path));
      for (const path of paths) {
        guarded.use(path, pluginGuard(plugin.id));
      }
      guarded.route("/", plugin.router);
      app.route("/", guarded);
      this.mountedIds.add(plugin.id);
    }
  }

  async emit<K extends keyof PluginHookMap>(
    event: K,
    payload: PluginHookMap[K]
  ): Promise<void> {
    for (const plugin of this.plugins.values()) {
      if (!this.isEnabled(plugin.id)) continue;
      const handler = plugin.hooks?.[event];
      if (!handler) continue;
      try {
        await handler(payload);
      } catch (err) {
        logger.error(
          { domain: "PLUGINS", pluginId: plugin.id, event, err },
          `Plugin hook error in ${plugin.id} for ${event}`
        );
      }
    }
  }

  renderSlot(slot: UISlotName, ctx: UISlotContext): JSX.Element[] {
    const elements: JSX.Element[] = [];
    for (const plugin of this.plugins.values()) {
      if (!this.isEnabled(plugin.id)) continue;
      const renderer = plugin.slots?.[slot];
      if (!renderer) continue;
      try {
        const el = renderer(ctx);
        if (el) elements.push(el);
      } catch (err) {
        logger.error(
          { domain: "PLUGINS", pluginId: plugin.id, slot, err },
          `Plugin slot error in ${plugin.id} for ${slot}`
        );
      }
    }
    return elements;
  }

  getEnabledCssAssets(): string[] {
    const urls: string[] = [];
    for (const plugin of this.plugins.values()) {
      if (!this.isEnabled(plugin.id)) continue;
      if (plugin.assets?.css) {
        urls.push(...plugin.assets.css);
      }
    }
    return urls;
  }

  getEnabledJsAssets(): string[] {
    const urls: string[] = [];
    for (const plugin of this.plugins.values()) {
      if (!this.isEnabled(plugin.id)) continue;
      if (plugin.assets?.js) {
        urls.push(...plugin.assets.js);
      }
    }
    return urls;
  }

  /** Reset in-memory state (useful for unit tests) */
  resetForTest(): void {
    this.plugins.clear();
    this.enabledCache.clear();
    this.mountedIds.clear();
  }
}

export const PluginRegistry = new Registry();
