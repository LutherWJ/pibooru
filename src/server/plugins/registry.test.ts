import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { app } from "../index";
import { initDb, db } from "../db";
import { UserModel } from "../models/User";
import { PluginRegistry, isPluginAdmin } from "./registry";

describe("Plugin System & Runtime Toggling", () => {
  let apiKey: string;

  beforeAll(async () => {
    await initDb();
    db.run("DELETE FROM users WHERE username = 'plugin_tester'");
    const userId = await UserModel.create("plugin_tester", "testpass123");
    apiKey = UserModel.generateApiKey(userId!);
  });

  afterAll(() => {
    // Restore all built-in plugins to enabled for other test suites
    PluginRegistry.setEnabled("slideshow", true);
    PluginRegistry.setEnabled("clean", true);
    PluginRegistry.setEnabled("explorer", true);
  });

  it("registers slideshow, clean, and explorer plugins by default", () => {
    const statuses = PluginRegistry.listStatuses();
    const ids = statuses.map((s) => s.id);
    expect(ids).toContain("slideshow");
    expect(ids).toContain("clean");
    expect(ids).toContain("explorer");
    expect(PluginRegistry.isEnabled("slideshow")).toBe(true);
    expect(PluginRegistry.isEnabled("clean")).toBe(true);
    expect(PluginRegistry.isEnabled("explorer")).toBe(true);
  });

  it("records plugin-scoped migrations in _plugin_migrations", () => {
    const rows = db
      .query("SELECT name FROM _plugin_migrations WHERE plugin_id = 'explorer'")
      .all() as Array<{ name: string }>;
    expect(rows.some((r) => r.name === "0001_explorer_schema")).toBe(true);
  });

  it("toggles plugins at runtime via POST /settings/plugins/:id/toggle and guards routes", async () => {
    // Disable explorer
    const disableRes = await app.request("/settings/plugins/explorer/toggle", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "enabled=false",
    });
    expect(disableRes.status).toBe(200);
    expect(PluginRegistry.isEnabled("explorer")).toBe(false);

    // Explorer route should now return 404
    const explorerRes = await app.request("/explorer", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    expect(explorerRes.status).toBe(404);

    // Home nav should omit Explorer link
    const homeRes = await app.request("/", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const homeHtml = await homeRes.text();
    expect(homeHtml).not.toContain('href="/explorer"');

    // Re-enable explorer
    const enableRes = await app.request("/settings/plugins/explorer/toggle", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "enabled=true",
    });
    expect(enableRes.status).toBe(200);
    expect(PluginRegistry.isEnabled("explorer")).toBe(true);

    const restoredRes = await app.request("/explorer", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    expect(restoredRes.status).toBe(200);
  });

  it("guards slideshow and clean routes when disabled", async () => {
    PluginRegistry.setEnabled("slideshow", false);
    PluginRegistry.setEnabled("clean", false);

    const viewerRes = await app.request("/viewer", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    expect(viewerRes.status).toBe(404);

    const cleanRes = await app.request("/clean", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    expect(cleanRes.status).toBe(404);

    PluginRegistry.setEnabled("slideshow", true);
    PluginRegistry.setEnabled("clean", true);
  });

  it("disabling one plugin does not block routes of other enabled plugins", async () => {
    PluginRegistry.setEnabled("slideshow", false);

    const viewerRes = await app.request("/viewer", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    expect(viewerRes.status).toBe(404);

    const explorerRes = await app.request("/explorer", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    expect(explorerRes.status).toBe(200);

    const montageRes = await app.request("/montage", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    expect(montageRes.status).toBe(200);

    PluginRegistry.setEnabled("slideshow", true);
  });

  it("checks RBAC-ready isPluginAdmin helper", () => {
    expect(isPluginAdmin(null)).toBe(false);
    expect(isPluginAdmin({ id: 1, username: "u", password_hash: "h", created_at: "" })).toBe(true);
    expect(
      isPluginAdmin({ id: 2, username: "u2", password_hash: "h", created_at: "", role: "member" } as any)
    ).toBe(false);
    expect(
      isPluginAdmin({ id: 3, username: "u3", password_hash: "h", created_at: "", role: "admin" } as any)
    ).toBe(true);
  });
});
