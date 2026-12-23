import { Hono } from "hono";
import type { AppEnv } from "../../server/types";
import type { MyBooruPlugin } from "../../server/plugins/types";
import { MontageController } from "./controller";

const montageRouter = new Hono<AppEnv>();

montageRouter.get("/montage", MontageController.showEditor);
montageRouter.post("/montage/audio", MontageController.uploadAudio);
montageRouter.get("/montage/audio/:audioId", MontageController.streamAudio);
montageRouter.get("/montage/media/pool", MontageController.getMediaPool);
montageRouter.post("/montage/media/reroll", MontageController.rerollMedia);
montageRouter.post("/montage/render", MontageController.startRender);
montageRouter.get("/montage/jobs/:jobId", MontageController.getJobStatus);
montageRouter.post("/montage/projects", MontageController.saveProject);
montageRouter.get("/montage/projects/:id", MontageController.getProject);

const MONTAGE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS montage_projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    timeline_json TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS montage_jobs (
    id TEXT PRIMARY KEY,
    project_id INTEGER,
    status TEXT NOT NULL DEFAULT 'queued',
    progress INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    output_post_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES montage_projects(id) ON DELETE SET NULL
);
`;

export const montagePlugin: MyBooruPlugin = {
  id: "montage",
  name: "Montage Studio",
  version: "0.1.0",
  description:
    "Beat-synced image and video montage editor (/montage) with BPM detection, preset layouts/transitions, live preview, and FFmpeg MP4 publishing.",
  defaultEnabled: true,
  router: montageRouter,
  migrations: [
    {
      name: "0001_montage_schema",
      sql: MONTAGE_SCHEMA_SQL,
    },
  ],
  assets: {
    css: ["/public/css/plugins/montage.css?v=0.1.0"],
    js: ["/public/dist/plugins/montage.js?v=0.1.0"],
  },
  slots: {
    "nav:desktop": ({ currentPath }) => (
      <li>
        <a href="/montage" class={currentPath.startsWith("/montage") ? "active" : ""}>
          Montage
        </a>
      </li>
    ),
    "nav:mobile_drawer": ({ currentPath }) => (
      <li>
        <a href="/montage" class={currentPath.startsWith("/montage") ? "active" : ""}>
          Montage Studio
        </a>
      </li>
    ),
    "home:search_actions": ({ searchQuery }) => (
      <a
        href={`/montage?tags=${encodeURIComponent(searchQuery || "")}`}
        class="button"
        style="flex: 1; text-align: center; display: block;"
      >
        Montage
      </a>
    ),
  },
};
