import type { Context } from "hono";
import { UserModel } from "../models/User";
import { Settings, ApiKeyFragment, ContentFilterFragment, PluginsFragment } from "../views/Settings";
import { PluginRegistry, isPluginAdmin } from "../plugins/registry";
import type { AppEnv } from "../types";

export class SettingsController {
    static async showSettings(c: Context<AppEnv>) {
        const user = c.var.user;
        const plugins = PluginRegistry.listStatuses();
        return c.render(<Settings user={user} apiKey={user.api_key || null} plugins={plugins} />, { title: "Settings" });
    }

    static async rotateApiKey(c: Context<AppEnv>) {
        const user = c.var.user;
        const newKey = UserModel.generateApiKey(user.id);
        return c.html(<ApiKeyFragment apiKey={newKey} />);
    }

    static async updateContentFilter(c: Context<AppEnv>) {
        const user = c.var.user;
        const { default_rating } = c.req.valid("form" as never) as { default_rating: string };
        UserModel.updateDefaultRating(user.id, default_rating);
        user.default_rating = default_rating as any;
        return c.html(<ContentFilterFragment defaultRating={default_rating} message="Preference saved successfully!" />);
    }

    static async togglePlugin(c: Context<AppEnv>) {
        if (!isPluginAdmin(c.var.user)) {
            return c.text("Forbidden", 403);
        }
        const id = c.req.param("id") || "";
        const { enabled } = c.req.valid("form" as never) as { enabled: string };
        const nextState = enabled === "true";
        const ok = PluginRegistry.setEnabled(id, nextState);
        if (!ok) {
            return c.text("Plugin not found", 404);
        }
        c.header("HX-Refresh", "true");
        return c.html(
            <PluginsFragment
                plugins={PluginRegistry.listStatuses()}
                message={`Plugin "${id}" ${nextState ? "enabled" : "disabled"}.`}
            />
        );
    }
}
