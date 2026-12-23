import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import type { AppEnv } from "../../server/types";
import type { MyBooruPlugin } from "../../server/plugins/types";
import { ViewerController } from "./controller";

const viewerRouter = new Hono<AppEnv>();

viewerRouter.get(
  "/viewer",
  zValidator(
    "query",
    z.object({
      tags: z.string().optional().default(""),
      page: z.string().optional().default("1"),
    })
  ),
  ViewerController.showViewer
);

export const slideshowPlugin: MyBooruPlugin = {
  id: "slideshow",
  name: "Slideshow Viewer",
  version: "1.0.0",
  description: "Full-screen immersive media slideshow viewer (/viewer) with keyboard and swipe navigation.",
  defaultEnabled: true,
  router: viewerRouter,
  slots: {
    "home:search_actions": ({ searchQuery }) => (
      <a
        href={`/viewer?tags=${encodeURIComponent(searchQuery || "")}`}
        class="button"
        style="flex: 1; text-align: center; display: block;"
      >
        Slideshow
      </a>
    ),
  },
};
