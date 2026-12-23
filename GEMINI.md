# Project Overview: MyBooru

MyBooru is a lightweight, self-hosted Danbooru-style media board optimized for power users and resource-constrained environments (like Raspberry Pi). It features a robust tag-based organization system, support for images and video, and a highly efficient keyboard-driven interface (`hjkl`/`wasd`).

## Tech Stack
- **Runtime**: Bun
- **Web Framework**: Hono with JSX (SSR)
- **Frontend Interactivity**: HTMX (for dynamic partial updates)
- **Database**: SQLite (via `bun:sqlite`)
- **Media Processing**: FFmpeg (sole tool for images and video)
- **Client Logic**: TypeScript (compiled via Bun for keyboard management)

## Building and Running

### System Dependencies
- **FFmpeg**: Must be installed on the host system (`sudo apt install ffmpeg`).

### Installation
```bash
bun install
bun run build
```

### Development
```bash
# Start server with hot reload
bun run --hot src/server/index.tsx

# Build client-side core and plugin assets
bun run build

# Typecheck, build, and run all server + plugin tests
bun run ci
```

### Production
```bash
bun run start
```

### Environment & Startup Requirements
- `src/server/util/config.ts` validates env vars on startup (`PORT`, `DATA_DIR`, `COOKIE_SECRET` >= 32 chars in production, `FFMPEG_PATH`, `FFPROBE_PATH`) and verifies `ffmpeg` and `ffprobe` binaries exist via `Bun.which`.
- `bun run test` runs `bun test src/server src/plugins` with `DATA_DIR=./data-test`.

## Development Conventions

### Architecture & Style
- **Feature-Based Routing**: Core routes, controllers, models, and views live under `src/server/` grouped by domain (`posts`, `tags`, `upload`, `media`, `auth`, `settings`, `system`).
- **Async Components**: Use Hono's native support for `async` JSX components to fetch data directly within the view layer.
- **Validation**: Use **Zod** for all request validation and type safety.
- **Auth & CSRF**: `src/server/middleware/auth.ts` authenticates via signed `session_id` cookies or `Authorization: Bearer <api_key>`. CSRF middleware in `src/server/index.tsx` bypasses CSRF checks for `Bearer` API requests.
- **Error Handling**: Use Hono's `app.onError` and Zod-based early rejection. HTMX requests should return error partials (toasts).
- **Skill**: Strictly follow the patterns defined in the `hono-jsx-patterns` skill.

### Plugin System (`src/server/plugins/` & `src/plugins/`)
Optional and feature-rich capabilities are built as in-process plugins rather than hardcoded into core:
- **Plugin Contract**: Plugins implement `MyBooruPlugin` (`src/server/plugins/types.ts`) and live in `src/plugins/<id>/` (currently `slideshow`, `clean`, and `explorer`). Register built-in plugins in `src/server/plugins/index.ts` (`initPlugins`).
- **Runtime Toggling & RBAC**: Enabled/disabled state is persisted in the `plugins` SQLite table (`0007_plugins_table.sql`) and toggled live in `/settings` (`POST /settings/plugins/:id/toggle`), guarded by `isPluginAdmin(user)` (allows the single user today, checks `user.role === "admin"` if RBAC is added).
- **Route Guard**: `PluginRegistry.mountRouters(app)` wraps every plugin router with `pluginGuard(id)`, returning `404` immediately when disabled.
- **Plugin Migrations**: Plugins declare `migrations: PluginMigration[]` tracked in `_plugin_migrations` so plugin tables stay isolated from core `src/server/db/migrations/`. Disabling a plugin is non-destructive.
- **Lifecycle Hooks**: Plugins subscribe to typed events (`post:created`, `post:deleted`, `app:startup`) via `hooks` in `MyBooruPlugin`; `PluginRegistry.emit` isolates errors per plugin.
- **UI Extension Slots**: Core views render plugin JSX fragments via `PluginRegistry.renderSlot(slot, ctx)` for slots `nav:desktop`, `nav:mobile_drawer`, `nav:mobile_bottom`, `home:search_actions`, `post:options`, `post:modals`, `help:sections`, and `settings:sections`.
- **Client & CSS Assets**: Client page handlers register via `registerClientPlugin` (`src/client/plugin-api.ts`) for `onInit`, `onKeyDown`, `onEscape`, and `onSwipe` hooks, and are bundled to `public/dist/plugins/` by `bun run build`. Plugin CSS lives in `public/css/plugins/` and is declared via `plugin.assets.css`.

### Media & Storage
- **FFmpeg Only**: Do not add extra image processing libraries like Sharp. Use FFmpeg for all thumbnailing and metadata extraction.
- **Sharded Storage**: Files are stored in the configured `DATA_DIR` under `original/` and `thumbs/` using a 2-level cryptographic sharding strategy based on SHA256 hashes (e.g., `.../a1/b2/[hash].[ext]`).
- **WebP**: All thumbnails must be generated as `.webp`.

### Frontend
- **HTMX First**: Prefer HTMX partial swaps over client-side state management.
- **Keyboard Manager**: Core logic in `src/client/index.ts` handles navigation and focus mapping, and delegates page-specific keybinds/gestures to plugins via `src/client/plugin-api.ts`.
- **Local Assets**: All libraries (HTMX, CSS) must be served locally to ensure private network (Tailscale) compatibility.
- **Asset & Service Worker Versioning**: When modifying client logic in `src/client/` or `src/plugins/*/client*`, always rebuild assets (`bun run build`), bump the cache version in `public/sw.js` (or use Network-First for bundles), and increment asset query versions (`?v=...`) in SSR layouts to prevent browsers from executing stale service worker caches.
- **Input Focus Management in Keyboard Views**: In keyboard-driven views (`/clean`, `/viewer`), ensure parent containers have `tabIndex={-1}` to allow click-to-blur, explicitly blur search inputs upon form submission, and clear input focus on page load so hotkeys are never inadvertently blocked by input focus trapping.

## Reference Documentation
For deep dives, see the `docs/` directory:
- `01-Product-Requirements-Document.md` (Scope & Shortcuts)
- `02-Architecture-and-Tech-Stack.md` (System Design)
- `03-Database-Schema.md` (SQL & Migrations)
- `04-Routes-and-API-Spec.md` (Hono/HTMX Endpoints)
- `05-UI-UX-and-Interactions.md` (Visuals & Keyboard Logic)
- `06-Security.md` (Zod, CSP, CSRF)
- `07-Configurability-and-Storage.md` (Env Vars & Sharding)
- `08-Version-Control-and-CI-CD.md` (Git, Actions, & Releases)

## General Rules
- Ensure to always use the hono-jsx-patterns skill when writing JSX code
