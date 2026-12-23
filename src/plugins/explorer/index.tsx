import { Hono } from "hono";
import type { AppEnv } from "../../server/types";
import type { MyBooruPlugin } from "../../server/plugins/types";
import { ExplorerController } from "./controller";
import { DirectoryModel } from "./Directory";

const explorerRouter = new Hono<AppEnv>();

explorerRouter.get("/explorer", ExplorerController.showExplorer);
explorerRouter.get("/explorer/items-chunk", ExplorerController.getItemsChunk);
explorerRouter.post("/explorer/folders", ExplorerController.createFolder);
explorerRouter.post("/explorer/folders/:id/rename", ExplorerController.renameFolder);
explorerRouter.delete("/explorer/folders/:id", ExplorerController.deleteFolder);
explorerRouter.post("/explorer/items/:id/rename", ExplorerController.renameItem);
explorerRouter.delete("/explorer/items/:id", ExplorerController.removeItem);
explorerRouter.post("/explorer/paste", ExplorerController.pasteItems);
explorerRouter.post("/explorer/batch-delete", ExplorerController.batchDelete);
explorerRouter.get("/explorer/post-locations/:postId", ExplorerController.getPostLocations);

const EXPLORER_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS directories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parent_id INTEGER,
    name TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (parent_id) REFERENCES directories(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_directories_parent_id ON directories(parent_id);

INSERT OR IGNORE INTO directories (id, parent_id, name) VALUES (1, NULL, 'Root');

CREATE TABLE IF NOT EXISTS directory_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    directory_id INTEGER NOT NULL DEFAULT 1,
    post_id INTEGER NOT NULL,
    custom_name TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (directory_id) REFERENCES directories(id) ON DELETE CASCADE,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    UNIQUE(directory_id, post_id)
);

CREATE INDEX IF NOT EXISTS idx_directory_items_directory_id ON directory_items(directory_id);
CREATE INDEX IF NOT EXISTS idx_directory_items_post_id ON directory_items(post_id);
`;

export const explorerPlugin: MyBooruPlugin = {
  id: "explorer",
  name: "Virtual Directory Explorer",
  version: "1.0.0",
  description: "Organize posts into virtual folders (/explorer) with drag-and-drop, cut/copy/paste, and grid/list views.",
  defaultEnabled: true,
  router: explorerRouter,
  migrations: [
    {
      name: "0001_explorer_schema",
      sql: EXPLORER_SCHEMA_SQL,
    },
  ],
  assets: {
    css: ["/public/css/plugins/explorer.css?v=0.6.3"],
  },
  hooks: {
    "post:created": ({ postId, hash, extension }) => {
      DirectoryModel.addToRoot(postId, `${hash}${extension}`);
    },
  },
  slots: {
    "nav:desktop": ({ currentPath }) => (
      <li>
        <a href="/explorer" class={currentPath.startsWith("/explorer") ? "active" : ""}>
          Explorer
        </a>
      </li>
    ),
    "post:options": ({ post }) => {
      if (!post) return null;
      return (
        <li>
          <a
            href={`/explorer/post-locations/${post.id}`}
            id="open-directory-btn"
            class="option-btn"
            hx-get={`/explorer/post-locations/${post.id}`}
            hx-target="#directory-locations-modal-body"
            hx-swap="innerHTML"
            onclick="document.getElementById('directory-locations-modal').style.display = 'flex';"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align: -2px; margin-right: 6px;">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
            </svg>
            Open in Directory
          </a>
        </li>
      );
    },
    "post:modals": () => (
      <div
        id="directory-locations-modal"
        style="display:none; position:fixed; inset:0; background:rgba(0,0,0,0.75); z-index:9999; align-items:center; justify-content:center;"
        onclick="if (event.target === this) this.style.display = 'none';"
      >
        <div style="background:#1e1e1e; border:1px solid #444; border-radius:8px; padding:20px; max-width:440px; width:90%; box-shadow:0 10px 25px rgba(0,0,0,0.5);">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
            <h3 style="margin:0; font-size:16px;">📁 Choose Directory</h3>
            <button
              type="button"
              style="background:none; border:none; color:#aaa; font-size:18px; cursor:pointer;"
              onclick="document.getElementById('directory-locations-modal').style.display = 'none';"
            >
              ✕
            </button>
          </div>
          <div id="directory-locations-modal-body">
            <p style="color:#aaa; font-size:13px;">Checking directory locations...</p>
          </div>
        </div>
      </div>
    ),
  },
};
