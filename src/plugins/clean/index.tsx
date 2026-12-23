import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import type { AppEnv } from "../../server/types";
import type { MyBooruPlugin } from "../../server/plugins/types";
import { CleanController } from "./controller";

const cleanRouter = new Hono<AppEnv>();

cleanRouter.get(
  "/clean",
  zValidator(
    "query",
    z.object({
      tags: z.string().optional().default(""),
      page: z.string().optional().default("1"),
    })
  ),
  CleanController.showClean
);

cleanRouter.delete(
  "/clean/post/:id",
  zValidator(
    "param",
    z.object({
      id: z.string().transform((v) => parseInt(v, 10)),
    })
  ),
  zValidator(
    "query",
    z.object({
      tags: z.string().optional().default(""),
      page: z.string().optional().default("1"),
    })
  ),
  CleanController.deletePost
);

cleanRouter.post(
  "/clean/post/:id/delete",
  zValidator(
    "param",
    z.object({
      id: z.string().transform((v) => parseInt(v, 10)),
    })
  ),
  zValidator(
    "query",
    z.object({
      tags: z.string().optional().default(""),
      page: z.string().optional().default("1"),
    })
  ),
  CleanController.deletePost
);

export const cleanPlugin: MyBooruPlugin = {
  id: "clean",
  name: "Clean Mode",
  version: "1.0.0",
  description: "Rapid triage slideshow (/clean) with left-handed keystrokes and swipe-to-delete.",
  defaultEnabled: true,
  router: cleanRouter,
  slots: {
    "nav:desktop": ({ currentPath }) => (
      <li>
        <a href="/clean" class={currentPath.startsWith("/clean") ? "active" : ""}>
          Clean
        </a>
      </li>
    ),
    "nav:mobile_drawer": () => (
      <a
        href="/clean"
        class="button"
        style="min-height: 44px; display: inline-flex; align-items: center; justify-content: center; padding: 0 16px;"
      >
        Clean
      </a>
    ),
    "nav:mobile_bottom": ({ currentPath }) => (
      <a href="/clean" class={`bottom-nav-item ${currentPath.startsWith("/clean") ? "active" : ""}`}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="3 6 5 6 21 6"></polyline>
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
        </svg>
        <span>Clean</span>
      </a>
    ),
    "home:search_actions": ({ searchQuery }) => (
      <a
        href={`/clean?tags=${encodeURIComponent(searchQuery || "")}`}
        class="button"
        style="flex: 1; text-align: center; display: block;"
      >
        Clean
      </a>
    ),
    "help:sections": () => (
      <section>
        <h3>Clean Mode (/clean)</h3>
        <ul>
          <li><kbd>a</kbd> / <kbd>q</kbd><span>Prev post</span></li>
          <li><kbd>d</kbd> / <kbd>Space</kbd><span>Keep & Next</span></li>
          <li><kbd>s</kbd> / <kbd>x</kbd><span>Delete & Next</span></li>
          <li><kbd>/</kbd><span>Filter tags</span></li>
          <li><kbd>Escape</kbd><span>Exit to Gallery</span></li>
        </ul>
      </section>
    ),
  },
};
