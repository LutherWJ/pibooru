interface EditorProps {
  initialTags: string;
  recentProjects: { id: number; name: string; updated_at: string }[];
}

export function Editor({ initialTags, recentProjects }: EditorProps) {
  return (
    <div id="montage-studio" class="montage-studio" tabIndex={-1}>
      {/* Top Action Bar */}
      <header class="montage-topbar">
        <div class="montage-topbar-left">
          <h1 class="montage-title">🎬 Montage Studio</h1>
          {recentProjects.length > 0 && (
            <select id="montage-project-select" class="montage-select" title="Load saved project">
              <option value="">Load Draft...</option>
              {recentProjects.map((p) => (
                <option value={String(p.id)} key={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div class="montage-topbar-right">
          <label class="montage-inline-field">
            <span>Aspect</span>
            <select id="montage-aspect" class="montage-select">
              <option value="16:9">16:9 (1280×720)</option>
              <option value="16:9-hd">16:9 HD (1920×1080)</option>
              <option value="9:16">9:16 Vertical (720×1280)</option>
              <option value="1:1">1:1 Square (720×720)</option>
            </select>
          </label>

          <label class="montage-inline-field">
            <span>Tags</span>
            <input
              type="text"
              id="montage-output-tags"
              class="montage-input"
              value="montage"
              placeholder="montage tag1 tag2"
            />
          </label>

          <button type="button" id="montage-save-btn" class="button">
            Save Draft
          </button>
          <button type="button" id="montage-render-btn" class="button montage-primary-btn" disabled>
            Render &amp; Publish Post
          </button>
        </div>
      </header>

      {/* Render Status Banner */}
      <div id="montage-render-status" class="montage-render-status" style="display: none;">
        <div class="montage-progress-wrap">
          <div id="montage-progress-bar" class="montage-progress-bar" style="width: 0%;"></div>
        </div>
        <span id="montage-status-text">Queued...</span>
        <a id="montage-result-link" href="#" class="button" style="display: none;">
          View Published Post
        </a>
      </div>

      {/* Main 3-Column Studio Workspace */}
      <div class="montage-workspace">
        {/* Left: Audio & Beat Grid */}
        <aside class="montage-panel montage-audio-panel">
          <h2 class="montage-panel-title">1. Audio &amp; BPM</h2>
          <form id="montage-audio-form" class="montage-audio-form" hx-boost="false">
            <input
              type="file"
              id="montage-audio-file"
              name="audio"
              accept="audio/*"
              class="montage-file-input"
            />
            <button type="submit" class="button" style="width: 100%;">
              Upload &amp; Detect BPM
            </button>
          </form>

          <div id="montage-audio-meta" class="montage-audio-meta">
            <div class="montage-stat-row">
              <span>Track:</span>
              <strong id="montage-track-name">None</strong>
            </div>
            <div class="montage-stat-row">
              <span>Detected BPM:</span>
              <strong id="montage-bpm-confidence">—</strong>
            </div>
          </div>

          <div class="montage-bpm-controls">
            <label class="montage-field">
              <span>BPM</span>
              <div class="montage-bpm-row">
                <input
                  type="number"
                  id="montage-bpm-input"
                  class="montage-input"
                  value="120"
                  min="30"
                  max="300"
                  step="0.1"
                />
                <button type="button" id="montage-bpm-half" class="button" title="Half-time">
                  ½×
                </button>
                <button type="button" id="montage-bpm-double" class="button" title="Double-time">
                  2×
                </button>
              </div>
            </label>

            <button type="button" id="montage-tap-tempo" class="button" style="width: 100%;">
              Tap Tempo
            </button>

            <label class="montage-field">
              <span>Audio Start Offset (s)</span>
              <input
                type="number"
                id="montage-audio-offset"
                class="montage-input"
                value="0"
                min="0"
                step="0.1"
              />
            </label>
          </div>

          <hr class="montage-divider" />

          <h2 class="montage-panel-title">2. Auto-Generate</h2>
          <div class="montage-gen-controls">
            <label class="montage-field">
              <span>Scenes to Generate</span>
              <input
                type="number"
                id="montage-scene-count"
                class="montage-input"
                value="8"
                min="1"
                max="40"
              />
            </label>
            <label class="montage-field">
              <span>Default Beats / Scene</span>
              <select id="montage-default-beats" class="montage-select">
                <option value="1">1 Beat (Fast)</option>
                <option value="2">2 Beats</option>
                <option value="4" selected>4 Beats (1 Bar)</option>
                <option value="8">8 Beats (2 Bars)</option>
              </select>
            </label>
            <button type="button" id="montage-autogen-btn" class="button montage-primary-btn" style="width: 100%;">
              Auto-Build Storyboard
            </button>
          </div>
        </aside>

        {/* Center: Live Canvas Preview & Storyboard */}
        <main class="montage-center">
          <div class="montage-preview-box">
            <canvas id="montage-preview-canvas" width="640" height="360"></canvas>
            <div class="montage-player-controls">
              <button type="button" id="montage-play-btn" class="button">
                ▶ Play Preview
              </button>
              <button type="button" id="montage-stop-btn" class="button">
                ⏹ Stop
              </button>
              <span id="montage-time-readout" class="montage-time-readout">
                0.0s / 0.0s
              </span>
            </div>
          </div>

          <div class="montage-storyboard-header">
            <h2 class="montage-panel-title">Storyboard Scenes</h2>
            <button type="button" id="montage-add-scene-btn" class="button">
              + Add Scene
            </button>
          </div>

          <div id="montage-storyboard" class="montage-storyboard">
            <p class="montage-empty-hint">
              Pull media from the right panel and click <strong>Auto-Build Storyboard</strong> (or add scenes manually).
            </p>
          </div>
        </main>

        {/* Right: Media Pool & Video Trimmer */}
        <aside class="montage-panel montage-pool-panel">
          <h2 class="montage-panel-title">3. Media Pool</h2>
          <form id="montage-pool-form" class="montage-pool-form" hx-boost="false">
            <input
              type="text"
              id="montage-pool-tags"
              class="montage-input"
              value={initialTags}
              placeholder="Search tags (e.g. landscape -sketch)"
            />
            <button type="submit" class="button">
              Pull Random
            </button>
          </form>

          <p class="montage-pool-hint">
            Click a thumbnail to add to the selected scene, or ✕ to replace it with another random post.
          </p>

          <div id="montage-pool-grid" class="montage-pool-grid">
            <p class="montage-empty-hint">Loading pool...</p>
          </div>
        </aside>
      </div>

      {/* Video Trimmer Modal */}
      <div id="montage-trim-modal" class="montage-modal" style="display: none;">
        <div class="montage-modal-card">
          <div class="montage-modal-header">
            <h3>Trim Video Clip</h3>
            <button type="button" id="montage-trim-close" class="montage-close-btn">
              ✕
            </button>
          </div>
          <video id="montage-trim-video" controls muted playsInline class="montage-trim-video"></video>
          <div class="montage-trim-fields">
            <label class="montage-field">
              <span>Start Time (sec)</span>
              <div class="montage-bpm-row">
                <input type="number" id="montage-trim-start" class="montage-input" min="0" step="0.1" value="0" />
                <button type="button" id="montage-trim-use-current" class="button">
                  Use Current
                </button>
              </div>
            </label>
            <label class="montage-field">
              <span>Clip Duration (sec)</span>
              <input type="number" id="montage-trim-duration" class="montage-input" min="0.5" max="30" step="0.1" value="3" />
            </label>
          </div>
          <div class="montage-modal-actions">
            <button type="button" id="montage-trim-save" class="button montage-primary-btn">
              Apply Trim
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
