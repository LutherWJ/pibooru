import type { Context, Hono } from "hono";
import type { JSX } from "hono/jsx/jsx-runtime";
import type { AppEnv } from "../types";

export type PluginHookMap = {
  "post:created": { postId: number; hash: string; extension: string };
  "post:deleted": { postId: number };
  "app:startup": Record<string, never>;
};

export type UISlotName =
  | "nav:desktop"
  | "nav:mobile_drawer"
  | "nav:mobile_bottom"
  | "home:search_actions"
  | "post:options"
  | "post:modals"
  | "help:sections"
  | "settings:sections";

export interface UISlotContext {
  c?: Context<AppEnv>;
  currentPath: string;
  searchQuery?: string;
  post?: { id: number; hash: string; extension: string };
}

export interface PluginMigration {
  name: string;
  sql: string;
}

export interface MyBooruPlugin {
  id: string;
  name: string;
  version: string;
  description: string;
  defaultEnabled?: boolean;
  /** Optional Hono router mounted at `/` (automatically guarded by pluginGuard) */
  router?: Hono<AppEnv>;
  /** Optional SQLite migrations tracked in `_plugin_migrations` */
  migrations?: PluginMigration[];
  /** Optional lifecycle/domain event listeners */
  hooks?: {
    [K in keyof PluginHookMap]?: (payload: PluginHookMap[K]) => void | Promise<void>;
  };
  /** Optional server-side JSX fragments rendered into core UI slots */
  slots?: Partial<Record<UISlotName, (ctx: UISlotContext) => JSX.Element | null>>;
  /** Optional CSS/JS asset URLs injected when plugin is enabled */
  assets?: {
    css?: string[];
    js?: string[];
  };
}

export interface PluginStatus {
  id: string;
  name: string;
  version: string;
  description: string;
  enabled: boolean;
}
