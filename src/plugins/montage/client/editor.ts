import { registerClientPlugin } from "../../../client/plugin-api";
import type {
  AspectPreset,
  LayoutType,
  MontageMediaItem,
  MontageScene,
  MontageTimeline,
  TransitionType,
} from "../types";

interface PoolItem extends MontageMediaItem {
  duration: number;
  thumbUrl: string;
  originalUrl: string;
}

interface MediaAssetCache {
  img?: HTMLImageElement;
  video?: HTMLVideoElement;
}

const LAYOUTS: LayoutType[] = [
  "single",
  "split-2-h",
  "triple-h",
  "pop-over",
  "split-2-v",
  "triple-v",
];

const TRANSITIONS: TransitionType[] = [
  "beat-flash",
  "fade",
  "slideleft",
  "zoom-in",
  "slideright",
  "cut",
];

function requiredSlotsForLayout(layout: LayoutType): number {
  if (layout === "single") return 1;
  if (layout === "split-2-h" || layout === "split-2-v") return 2;
  return 3;
}

function getAspectDimensions(preset: string): {
  width: number;
  height: number;
  aspectPreset: AspectPreset;
} {
  switch (preset) {
    case "16:9-hd":
      return { width: 1920, height: 1080, aspectPreset: "16:9" };
    case "9:16":
      return { width: 720, height: 1280, aspectPreset: "9:16" };
    case "1:1":
      return { width: 720, height: 720, aspectPreset: "1:1" };
    case "16:9":
    default:
      return { width: 1280, height: 720, aspectPreset: "16:9" };
  }
}

class MontageEditorApp {
  private pool: PoolItem[] = [];
  private poolLookup = new Map<number, PoolItem>();
  private mediaCache = new Map<string, MediaAssetCache>();
  private scenes: MontageScene[] = [];
  private selectedSceneIdx = 0;

  private audioId = "";
  private audioFilename = "";
  private audioDurationSec = 0;
  private audioElement: HTMLAudioElement | null = null;
  private tapTimestamps: number[] = [];
  private addSceneCursor = 0;

  private isPlaying = false;
  private playStartPerf = 0;
  private rafId = 0;

  private trimTarget: { sceneIdx: number; slotIdx: number } | null = null;

  init(): void {
    const studio = document.getElementById("montage-studio");
    if (!studio || studio.dataset.initialized === "1") return;
    studio.dataset.initialized = "1";

    this.bindEvents();
    void this.fetchPool();
  }

  private bindEvents(): void {
    const audioForm = document.getElementById("montage-audio-form") as HTMLFormElement | null;
    audioForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      void this.handleAudioUpload();
    });

    document.getElementById("montage-bpm-half")?.addEventListener("click", () => this.scaleBpm(0.5));
    document.getElementById("montage-bpm-double")?.addEventListener("click", () => this.scaleBpm(2));
    document.getElementById("montage-tap-tempo")?.addEventListener("click", () => this.handleTapTempo());

    const poolForm = document.getElementById("montage-pool-form") as HTMLFormElement | null;
    poolForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur?.();
      void this.fetchPool();
    });

    document.getElementById("montage-autogen-btn")?.addEventListener("click", () => void this.autoBuildStoryboard());
    document.getElementById("montage-add-scene-btn")?.addEventListener("click", () => this.addEmptyScene());

    const fillModeSel = document.getElementById("montage-fill-mode") as HTMLSelectElement | null;
    fillModeSel?.addEventListener("change", () => {
      const wrap = document.getElementById("montage-custom-count-wrap");
      if (wrap) {
        wrap.style.display = fillModeSel.value === "custom" ? "flex" : "none";
      }
    });

    document.getElementById("montage-play-btn")?.addEventListener("click", () => this.togglePlay());
    document.getElementById("montage-stop-btn")?.addEventListener("click", () => this.stopPreview());

    document.getElementById("montage-render-btn")?.addEventListener("click", () => void this.startRender());
    document.getElementById("montage-save-btn")?.addEventListener("click", () => void this.saveDraft());

    const projectSelect = document.getElementById("montage-project-select") as HTMLSelectElement | null;
    projectSelect?.addEventListener("change", () => {
      if (projectSelect.value) {
        void this.loadDraft(projectSelect.value);
      }
    });

    document.getElementById("montage-aspect")?.addEventListener("change", () => this.updateCanvasSize());
    document.getElementById("montage-fit-mode")?.addEventListener("change", () => this.drawFrameAt(0));

    // Trim modal events
    document.getElementById("montage-trim-close")?.addEventListener("click", () => this.closeTrimModal());
    document.getElementById("montage-trim-use-current")?.addEventListener("click", () => {
      const video = document.getElementById("montage-trim-video") as HTMLVideoElement | null;
      const startInput = document.getElementById("montage-trim-start") as HTMLInputElement | null;
      if (video && startInput) {
        startInput.value = video.currentTime.toFixed(1);
      }
    });
    document.getElementById("montage-trim-save")?.addEventListener("click", () => this.applyTrim());
  }

  private getBpm(): number {
    const input = document.getElementById("montage-bpm-input") as HTMLInputElement | null;
    const val = parseFloat(input?.value || "120");
    return Number.isFinite(val) && val >= 30 && val <= 300 ? val : 120;
  }

  private scaleBpm(factor: number): void {
    const input = document.getElementById("montage-bpm-input") as HTMLInputElement | null;
    if (!input) return;
    const next = Math.min(300, Math.max(30, Math.round(this.getBpm() * factor * 10) / 10));
    input.value = String(next);
  }

  private handleTapTempo(): void {
    const now = performance.now();
    const lastTap = this.tapTimestamps[this.tapTimestamps.length - 1];
    if (lastTap !== undefined && now - lastTap > 2000) {
      this.tapTimestamps = [];
    }
    this.tapTimestamps.push(now);
    if (this.tapTimestamps.length > 6) {
      this.tapTimestamps.shift();
    }
    if (this.tapTimestamps.length >= 2) {
      let sum = 0;
      for (let i = 1; i < this.tapTimestamps.length; i++) {
        sum += (this.tapTimestamps[i] ?? 0) - (this.tapTimestamps[i - 1] ?? 0);
      }
      const avgMs = sum / (this.tapTimestamps.length - 1);
      const bpm = Math.min(300, Math.max(30, Math.round((60000 / avgMs) * 10) / 10));
      const input = document.getElementById("montage-bpm-input") as HTMLInputElement | null;
      if (input) input.value = String(bpm);
    }
  }

  private async handleAudioUpload(): Promise<void> {
    const fileInput = document.getElementById("montage-audio-file") as HTMLInputElement | null;
    const file = fileInput?.files?.[0];
    if (!file) return;

    const formData = new FormData();
    formData.append("audio", file);

    const confEl = document.getElementById("montage-bpm-confidence");
    if (confEl) confEl.textContent = "Analyzing...";

    const res = await fetch("/montage/audio", { method: "POST", body: formData });
    const data = await res.json();
    if (!res.ok) {
      if (confEl) confEl.textContent = data.error || "Upload failed";
      return;
    }

    this.audioId = data.audioId;
    this.audioFilename = data.filename;
    this.audioDurationSec = typeof data.durationSec === "number" && data.durationSec > 0 ? data.durationSec : 0;

    const trackEl = document.getElementById("montage-track-name");
    if (trackEl) trackEl.textContent = data.filename;
    if (confEl) {
      const durText = this.audioDurationSec > 0 ? ` · ${Math.round(this.audioDurationSec)}s` : "";
      confEl.textContent = `${data.bpm} BPM (${Math.round((data.confidence || 0) * 100)}% conf)${durText}`;
    }

    const bpmInput = document.getElementById("montage-bpm-input") as HTMLInputElement | null;
    if (bpmInput) bpmInput.value = String(data.bpm);

    this.audioElement = new Audio(`/montage/audio/${encodeURIComponent(this.audioId)}`);
    this.audioElement.preload = "auto";
    this.updateRenderButton();

    // Automatically fill the song length if no storyboard exists yet
    if (this.scenes.length === 0 && this.pool.length > 0) {
      await this.autoBuildStoryboard();
    }
  }

  private async fetchPool(limit = 18): Promise<void> {
    const tagsInput = document.getElementById("montage-pool-tags") as HTMLInputElement | null;
    const tags = tagsInput?.value || "";
    const res = await fetch(`/montage/media/pool?tags=${encodeURIComponent(tags)}&limit=${limit}`);
    const data = await res.json();
    this.pool = data.items || [];
    this.addSceneCursor = 0;
    for (const item of this.pool) {
      this.poolLookup.set(item.postId, item);
      this.preloadAsset(item);
    }
    this.renderPool();
  }

  private preloadAsset(item: PoolItem): void {
    const key = `${item.postId}`;
    if (this.mediaCache.has(key)) return;
    if (item.type === "video") {
      const video = document.createElement("video");
      video.src = item.originalUrl;
      video.muted = true;
      video.playsInline = true;
      video.preload = "metadata";
      this.mediaCache.set(key, { video });
    } else {
      const img = new Image();
      img.src = item.type === "animated" ? item.originalUrl : item.thumbUrl;
      this.mediaCache.set(key, { img });
    }
  }

  private renderPool(): void {
    const grid = document.getElementById("montage-pool-grid");
    if (!grid) return;

    if (this.pool.length === 0) {
      grid.innerHTML = `<p class="montage-empty-hint">No posts matched that query.</p>`;
      return;
    }

    grid.innerHTML = "";
    this.pool.forEach((item, idx) => {
      const card = document.createElement("div");
      card.className = "montage-pool-card";
      card.title = `Post #${item.postId} (${item.type})`;

      const img = document.createElement("img");
      img.src = item.thumbUrl;
      img.alt = `Post ${item.postId}`;
      card.appendChild(img);

      if (item.type !== "image") {
        const badge = document.createElement("span");
        badge.className = "montage-pool-badge";
        badge.textContent = item.type === "video" ? "VID" : "GIF";
        card.appendChild(badge);
      }

      const rejectBtn = document.createElement("button");
      rejectBtn.type = "button";
      rejectBtn.className = "montage-pool-reject";
      rejectBtn.textContent = "✕";
      rejectBtn.title = "Replace with another random post";
      rejectBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.rerollPoolSlot(idx);
      });
      card.appendChild(rejectBtn);

      card.addEventListener("click", () => this.assignPoolItemToSelectedScene(item));
      grid.appendChild(card);
    });
  }

  private async rerollPoolSlot(idx: number): Promise<void> {
    const tagsInput = document.getElementById("montage-pool-tags") as HTMLInputElement | null;
    const excludeIds = this.pool.map((p) => p.postId);
    const res = await fetch("/montage/media/reroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tags: tagsInput?.value || "", excludeIds }),
    });
    if (!res.ok) return;
    const data = await res.json();
    if (data.item) {
      this.pool[idx] = data.item;
      this.poolLookup.set(data.item.postId, data.item);
      this.preloadAsset(data.item);
      this.renderPool();
    }
  }

  private assignPoolItemToSelectedScene(item: PoolItem): void {
    if (this.scenes.length === 0) {
      this.addEmptyScene();
    }
    const scene = this.scenes[this.selectedSceneIdx];
    if (!scene) return;
    const maxSlots = requiredSlotsForLayout(scene.layout);
    const mediaItem: MontageMediaItem = {
      postId: item.postId,
      hash: item.hash,
      extension: item.extension,
      type: item.type,
      trimStartSec: 0,
      trimDurationSec: Math.min(4, item.duration || 4),
      effect: "none",
    };

    if (scene.items.length < maxSlots) {
      scene.items.push(mediaItem);
    } else {
      scene.items[scene.items.length - 1] = mediaItem;
    }
    this.renderStoryboard();
    this.updateRenderButton();
  }

  private async autoBuildStoryboard(): Promise<void> {
    if (this.pool.length === 0) {
      await this.fetchPool(48);
    }
    if (this.pool.length === 0) return;

    const beatsSelect = document.getElementById("montage-default-beats") as HTMLSelectElement | null;
    const fillModeSel = document.getElementById("montage-fill-mode") as HTMLSelectElement | null;
    const countInput = document.getElementById("montage-scene-count") as HTMLInputElement | null;
    const offsetInput = document.getElementById("montage-audio-offset") as HTMLInputElement | null;
    const baseLayoutSel = document.getElementById("montage-base-layout") as HTMLSelectElement | null;
    const accentLayoutSel = document.getElementById("montage-accent-layout") as HTMLSelectElement | null;
    const accentEveryInput = document.getElementById("montage-accent-every") as HTMLInputElement | null;
    const transSel = document.getElementById("montage-default-transition") as HTMLSelectElement | null;

    const defaultBeats = parseInt(beatsSelect?.value || "4", 10) || 4;
    const bpm = this.getBpm();
    const beatSec = 60 / bpm;
    const sceneDur = defaultBeats * beatSec;
    const offsetSec = Math.max(0, parseFloat(offsetInput?.value || "0") || 0);

    let count = 16;
    if (fillModeSel?.value === "song" && this.audioDurationSec > offsetSec) {
      count = Math.min(240, Math.max(1, Math.ceil((this.audioDurationSec - offsetSec) / sceneDur)));
    } else if (countInput) {
      count = Math.min(240, Math.max(1, parseInt(countInput.value || "16", 10) || 16));
    }

    // If we need more items than currently in pool, pull up to 48 random items
    if (this.pool.length < Math.min(48, count * 2)) {
      await this.fetchPool(48);
    }

    const baseLayout = baseLayoutSel?.value || "single";
    const accentLayout = accentLayoutSel?.value || "none";
    const accentEvery = Math.max(2, parseInt(accentEveryInput?.value || "4", 10) || 4);
    const transMode = transSel?.value || "mix";

    // Shuffle a copy of the pool for fresh variety on each generation
    const shuffled = [...this.pool].sort(() => Math.random() - 0.5);

    this.scenes = [];
    let poolCursor = 0;

    for (let i = 0; i < count; i++) {
      let layout: LayoutType;
      if (accentLayout !== "none" && (i + 1) % accentEvery === 0) {
        layout = accentLayout as LayoutType;
      } else if (baseLayout === "mix") {
        layout = LAYOUTS[i % LAYOUTS.length] ?? "single";
      } else {
        layout = baseLayout as LayoutType;
      }

      const transition: TransitionType =
        transMode === "mix"
          ? TRANSITIONS[i % TRANSITIONS.length] ?? "cut"
          : (transMode as TransitionType);

      const slots = requiredSlotsForLayout(layout);
      const items: MontageMediaItem[] = [];

      for (let s = 0; s < slots; s++) {
        const p = shuffled[poolCursor % shuffled.length];
        poolCursor++;
        if (!p) continue;
        items.push({
          postId: p.postId,
          hash: p.hash,
          extension: p.extension,
          type: p.type,
          trimStartSec: 0,
          trimDurationSec: Math.min(4, p.duration || 4),
          effect: layout === "single" && i % 2 === 0 ? "ken-burns" : "none",
        });
      }

      this.scenes.push({
        id: `scene-${i + 1}`,
        beats: defaultBeats,
        layout,
        transition,
        items,
      });
    }

    this.selectedSceneIdx = 0;
    this.renderStoryboard();
    this.updateRenderButton();
    this.drawFrameAt(0);
  }

  private addEmptyScene(): void {
    if (this.pool.length === 0) return;
    const item = this.pool[this.addSceneCursor % this.pool.length];
    this.addSceneCursor++;
    if (!item) return;

    const beatsSelect = document.getElementById("montage-default-beats") as HTMLSelectElement | null;
    const baseLayoutSel = document.getElementById("montage-base-layout") as HTMLSelectElement | null;
    const transSel = document.getElementById("montage-default-transition") as HTMLSelectElement | null;

    const defaultBeats = parseInt(beatsSelect?.value || "4", 10) || 4;
    const rawLayout = baseLayoutSel?.value || "single";
    const layout: LayoutType = rawLayout === "mix" ? "single" : (rawLayout as LayoutType);
    const rawTrans = transSel?.value || "cut";
    const transition: TransitionType = rawTrans === "mix" ? "cut" : (rawTrans as TransitionType);
    const slots = requiredSlotsForLayout(layout);
    const items: MontageMediaItem[] = [
      {
        postId: item.postId,
        hash: item.hash,
        extension: item.extension,
        type: item.type,
        trimStartSec: 0,
        trimDurationSec: Math.min(4, item.duration || 4),
        effect: "none",
      },
    ];

    for (let s = 1; s < slots; s++) {
      const extra = this.pool[this.addSceneCursor % this.pool.length];
      this.addSceneCursor++;
      if (!extra) continue;
      items.push({
        postId: extra.postId,
        hash: extra.hash,
        extension: extra.extension,
        type: extra.type,
        trimStartSec: 0,
        trimDurationSec: Math.min(4, extra.duration || 4),
        effect: "none",
      });
    }

    this.scenes.push({
      id: `scene-${this.scenes.length + 1}`,
      beats: defaultBeats,
      layout,
      transition,
      items,
    });
    this.selectedSceneIdx = this.scenes.length - 1;
    this.renderStoryboard();
    this.updateRenderButton();
  }

  private renderStoryboard(): void {
    const container = document.getElementById("montage-storyboard");
    if (!container) return;

    if (this.scenes.length === 0) {
      container.innerHTML = `<p class="montage-empty-hint">No scenes yet.</p>`;
      return;
    }

    container.innerHTML = "";
    this.scenes.forEach((scene, sIdx) => {
      const card = document.createElement("div");
      card.className = `montage-scene-card ${sIdx === this.selectedSceneIdx ? "selected" : ""}`;
      card.addEventListener("click", () => {
        this.selectedSceneIdx = sIdx;
        this.renderStoryboard();
      });

      const controls = document.createElement("div");
      controls.className = "montage-scene-controls";

      const title = document.createElement("strong");
      title.textContent = `#${sIdx + 1}`;
      controls.appendChild(title);

      // Layout selector
      const layoutSel = document.createElement("select");
      layoutSel.className = "montage-select";
      for (const l of LAYOUTS) {
        const opt = document.createElement("option");
        opt.value = l;
        opt.textContent = l;
        opt.selected = scene.layout === l;
        layoutSel.appendChild(opt);
      }
      layoutSel.addEventListener("change", () => {
        scene.layout = layoutSel.value as LayoutType;
        const needed = requiredSlotsForLayout(scene.layout);
        while (scene.items.length < needed && this.pool.length > 0) {
          const p = this.pool[(sIdx + scene.items.length) % this.pool.length];
          if (!p) break;
          scene.items.push({
            postId: p.postId,
            hash: p.hash,
            extension: p.extension,
            type: p.type,
            trimStartSec: 0,
            trimDurationSec: Math.min(4, p.duration || 4),
            effect: "none",
          });
        }
        this.renderStoryboard();
      });
      controls.appendChild(layoutSel);

      // Transition selector
      const transSel = document.createElement("select");
      transSel.className = "montage-select";
      for (const t of TRANSITIONS) {
        const opt = document.createElement("option");
        opt.value = t;
        opt.textContent = t;
        opt.selected = scene.transition === t;
        transSel.appendChild(opt);
      }
      transSel.addEventListener("change", () => {
        scene.transition = transSel.value as TransitionType;
      });
      controls.appendChild(transSel);

      // Beats input
      const beatsInput = document.createElement("input");
      beatsInput.type = "number";
      beatsInput.className = "montage-input";
      beatsInput.style.width = "54px";
      beatsInput.min = "0.5";
      beatsInput.max = "32";
      beatsInput.step = "0.5";
      beatsInput.value = String(scene.beats);
      beatsInput.title = "Beats";
      beatsInput.addEventListener("change", () => {
        const v = parseFloat(beatsInput.value);
        if (Number.isFinite(v) && v > 0) scene.beats = v;
      });
      controls.appendChild(beatsInput);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "montage-mini-btn";
      delBtn.textContent = "Remove";
      delBtn.style.marginLeft = "auto";
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.scenes.splice(sIdx, 1);
        this.selectedSceneIdx = Math.max(0, Math.min(this.selectedSceneIdx, this.scenes.length - 1));
        this.renderStoryboard();
        this.updateRenderButton();
      });
      controls.appendChild(delBtn);

      card.appendChild(controls);

      // Media slots
      const slotsRow = document.createElement("div");
      slotsRow.className = "montage-scene-slots";

      const slotCount = requiredSlotsForLayout(scene.layout);
      for (let slotIdx = 0; slotIdx < slotCount; slotIdx++) {
        const item = scene.items[slotIdx];
        if (!item) continue;

        const slotDiv = document.createElement("div");
        slotDiv.className = "montage-slot-item";

        const img = document.createElement("img");
        const shard = `${item.hash.slice(0, 2)}/${item.hash.slice(2, 4)}`;
        img.src = `/data/thumbs/${shard}/${item.hash}.webp`;
        slotDiv.appendChild(img);

        const actions = document.createElement("div");
        actions.className = "montage-slot-actions";

        const rerollBtn = document.createElement("button");
        rerollBtn.type = "button";
        rerollBtn.className = "montage-mini-btn";
        rerollBtn.textContent = "🎲";
        rerollBtn.title = "Reroll this slot";
        rerollBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          void this.rerollSceneSlot(sIdx, slotIdx);
        });
        actions.appendChild(rerollBtn);

        if (item.type === "video") {
          const trimBtn = document.createElement("button");
          trimBtn.type = "button";
          trimBtn.className = "montage-mini-btn";
          trimBtn.textContent = `✂ ${item.trimStartSec}s`;
          trimBtn.title = "Trim video clip";
          trimBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            this.openTrimModal(sIdx, slotIdx);
          });
          actions.appendChild(trimBtn);
        }

        slotDiv.appendChild(actions);
        slotsRow.appendChild(slotDiv);
      }

      card.appendChild(slotsRow);
      container.appendChild(card);
    });
  }

  private async rerollSceneSlot(sceneIdx: number, slotIdx: number): Promise<void> {
    const tagsInput = document.getElementById("montage-pool-tags") as HTMLInputElement | null;
    const excludeIds = this.scenes.flatMap((s) => s.items.map((i) => i.postId));
    const res = await fetch("/montage/media/reroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tags: tagsInput?.value || "", excludeIds }),
    });
    if (!res.ok) return;
    const data = await res.json();
    if (data.item) {
      const p: PoolItem = data.item;
      this.poolLookup.set(p.postId, p);
      this.preloadAsset(p);
      const targetScene = this.scenes[sceneIdx];
      if (!targetScene) return;
      targetScene.items[slotIdx] = {
        postId: p.postId,
        hash: p.hash,
        extension: p.extension,
        type: p.type,
        trimStartSec: 0,
        trimDurationSec: Math.min(4, p.duration || 4),
        effect: targetScene.items[slotIdx]?.effect || "none",
      };
      this.renderStoryboard();
    }
  }

  private openTrimModal(sceneIdx: number, slotIdx: number): void {
    const item = this.scenes[sceneIdx]?.items[slotIdx];
    if (!item) return;

    this.trimTarget = { sceneIdx, slotIdx };
    const modal = document.getElementById("montage-trim-modal");
    const video = document.getElementById("montage-trim-video") as HTMLVideoElement | null;
    const startInput = document.getElementById("montage-trim-start") as HTMLInputElement | null;
    const durInput = document.getElementById("montage-trim-duration") as HTMLInputElement | null;

    if (video) {
      const shard = `${item.hash.slice(0, 2)}/${item.hash.slice(2, 4)}`;
      video.src = `/data/original/${shard}/${item.hash}${item.extension}`;
      video.currentTime = item.trimStartSec;
    }
    if (startInput) startInput.value = String(item.trimStartSec);
    if (durInput) durInput.value = String(item.trimDurationSec);
    if (modal) modal.style.display = "flex";
  }

  private closeTrimModal(): void {
    const modal = document.getElementById("montage-trim-modal");
    const video = document.getElementById("montage-trim-video") as HTMLVideoElement | null;
    if (video) video.pause();
    if (modal) modal.style.display = "none";
    this.trimTarget = null;
  }

  private applyTrim(): void {
    if (!this.trimTarget) return;
    const startInput = document.getElementById("montage-trim-start") as HTMLInputElement | null;
    const durInput = document.getElementById("montage-trim-duration") as HTMLInputElement | null;
    const item = this.scenes[this.trimTarget.sceneIdx]?.items[this.trimTarget.slotIdx];
    if (item) {
      item.trimStartSec = Math.max(0, parseFloat(startInput?.value || "0") || 0);
      item.trimDurationSec = Math.max(0.5, parseFloat(durInput?.value || "3") || 3);
    }
    this.closeTrimModal();
    this.renderStoryboard();
  }

  private updateCanvasSize(): void {
    const canvas = document.getElementById("montage-preview-canvas") as HTMLCanvasElement | null;
    const aspectSel = document.getElementById("montage-aspect") as HTMLSelectElement | null;
    if (!canvas || !aspectSel) return;

    const dims = getAspectDimensions(aspectSel.value);
    const scale = 640 / Math.max(dims.width, dims.height);
    canvas.width = Math.round(dims.width * scale);
    canvas.height = Math.round(dims.height * scale);
    this.drawFrameAt(0);
  }

  private togglePlay(): void {
    if (this.isPlaying) {
      this.stopPreview();
    } else {
      this.startPreview();
    }
  }

  private startPreview(): void {
    if (this.scenes.length === 0) return;
    this.isPlaying = true;
    const playBtn = document.getElementById("montage-play-btn");
    if (playBtn) playBtn.textContent = "⏸ Pause";

    const offsetInput = document.getElementById("montage-audio-offset") as HTMLInputElement | null;
    const offsetSec = Math.max(0, parseFloat(offsetInput?.value || "0") || 0);

    if (this.audioElement) {
      this.audioElement.currentTime = offsetSec;
      void this.audioElement.play().catch(() => {});
    }

    this.playStartPerf = performance.now();
    const tick = () => {
      if (!this.isPlaying) return;
      const elapsed = (performance.now() - this.playStartPerf) / 1000;
      const total = this.getTotalDurationSec();
      if (elapsed >= total) {
        this.stopPreview();
        return;
      }
      this.drawFrameAt(elapsed);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopPreview(): void {
    this.isPlaying = false;
    cancelAnimationFrame(this.rafId);
    if (this.audioElement) {
      this.audioElement.pause();
    }
    const playBtn = document.getElementById("montage-play-btn");
    if (playBtn) playBtn.textContent = "▶ Play Preview";
    this.drawFrameAt(0);
  }

  private getTotalDurationSec(): number {
    const beatSec = 60 / this.getBpm();
    return this.scenes.reduce((sum, s) => sum + s.beats * beatSec, 0);
  }

  private getFitMode(): "contain" | "cover" {
    const sel = document.getElementById("montage-fit-mode") as HTMLSelectElement | null;
    return sel?.value === "cover" ? "cover" : "contain";
  }

  private drawFittedImage(
    ctx: CanvasRenderingContext2D,
    src: HTMLImageElement | HTMLVideoElement,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
    zoom = 1
  ): void {
    const sw = src instanceof HTMLVideoElement ? src.videoWidth : src.width;
    const sh = src instanceof HTMLVideoElement ? src.videoHeight : src.height;
    if (!sw || !sh) return;

    ctx.save();
    ctx.beginPath();
    ctx.rect(dx, dy, dw, dh);
    ctx.clip();

    if (this.getFitMode() === "cover") {
      const srcRatio = sw / sh;
      const dstRatio = dw / dh;
      let cw = sw;
      let ch = sh;
      if (srcRatio > dstRatio) {
        cw = sh * dstRatio;
      } else {
        ch = sw / dstRatio;
      }
      cw /= zoom;
      ch /= zoom;
      const cx = (sw - cw) / 2;
      const cy = (sh - ch) / 2;
      ctx.drawImage(src, cx, cy, cw, ch, dx, dy, dw, dh);
    } else {
      const baseScale = Math.min(dw / sw, dh / sh) * zoom;
      const drawW = sw * baseScale;
      const drawH = sh * baseScale;
      const drawX = dx + (dw - drawW) / 2;
      const drawY = dy + (dh - drawH) / 2;
      ctx.drawImage(src, 0, 0, sw, sh, drawX, drawY, drawW, drawH);
    }

    ctx.restore();
  }

  private drawFrameAt(tSec: number): void {
    const canvas = document.getElementById("montage-preview-canvas") as HTMLCanvasElement | null;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const total = this.getTotalDurationSec();
    const readout = document.getElementById("montage-time-readout");
    if (readout) {
      readout.textContent = `${tSec.toFixed(1)}s / ${total.toFixed(1)}s`;
    }

    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (this.scenes.length === 0) return;

    const beatSec = 60 / this.getBpm();
    let cursor = 0;
    let activeScene = this.scenes[0]!;
    let localT = 0;
    let sceneDur = activeScene.beats * beatSec;

    for (const s of this.scenes) {
      const dur = s.beats * beatSec;
      if (tSec >= cursor && tSec < cursor + dur) {
        activeScene = s;
        localT = tSec - cursor;
        sceneDur = dur;
        break;
      }
      cursor += dur;
    }

    const progress = Math.min(1, localT / Math.max(0.01, sceneDur));
    const W = canvas.width;
    const H = canvas.height;

    const getSource = (item: MontageMediaItem) => {
      const cached = this.mediaCache.get(String(item.postId));
      if (!cached) return null;
      if (cached.video) return cached.video;
      if (cached.img && cached.img.complete) return cached.img;
      return null;
    };

    const drawSlot = (slotIdx: number, x: number, y: number, w: number, h: number) => {
      const item = activeScene.items[slotIdx % activeScene.items.length];
      if (!item) return;
      const src = getSource(item);
      if (!src) return;
      const zoom = item.effect === "ken-burns" ? 1 + progress * 0.14 : 1;
      this.drawFittedImage(ctx, src, x, y, w, h, zoom);
    };

    ctx.save();
    if (activeScene.transition === "fade" && localT < 0.35) {
      ctx.globalAlpha = Math.min(1, localT / 0.35);
    } else if (activeScene.transition === "slideleft" && localT < 0.35) {
      ctx.translate((1 - localT / 0.35) * W, 0);
    } else if (activeScene.transition === "slideright" && localT < 0.35) {
      ctx.translate(-(1 - localT / 0.35) * W, 0);
    }

    switch (activeScene.layout) {
      case "single":
        drawSlot(0, 0, 0, W, H);
        break;
      case "split-2-h":
        drawSlot(0, 0, 0, W / 2, H);
        drawSlot(1, W / 2, 0, W / 2, H);
        break;
      case "split-2-v":
        drawSlot(0, 0, 0, W, H / 2);
        drawSlot(1, 0, H / 2, W, H / 2);
        break;
      case "triple-h":
        drawSlot(0, 0, 0, W / 3, H);
        drawSlot(1, W / 3, 0, W / 3, H);
        drawSlot(2, (W * 2) / 3, 0, W / 3, H);
        break;
      case "triple-v":
        drawSlot(0, 0, 0, W, H / 3);
        drawSlot(1, 0, H / 3, W, H / 3);
        drawSlot(2, 0, (H * 2) / 3, W, H / 3);
        break;
      case "pop-over":
        drawSlot(0, 0, 0, W, H);
        if (progress >= 0.2 && progress <= 0.85) {
          drawSlot(1, W * 0.06, H * 0.08, W * 0.44, H * 0.44);
        }
        if (progress >= 0.45 && progress <= 0.95) {
          drawSlot(2, W * 0.5, H * 0.48, W * 0.44, H * 0.44);
        }
        break;
    }

    if (activeScene.transition === "beat-flash" && localT < 0.14) {
      ctx.fillStyle = `rgba(255,255,255,${(1 - localT / 0.14) * 0.75})`;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
  }

  private buildTimelinePayload(): MontageTimeline | null {
    if (!this.audioId || this.scenes.length === 0) return null;

    const aspectSel = document.getElementById("montage-aspect") as HTMLSelectElement | null;
    const tagsInput = document.getElementById("montage-output-tags") as HTMLInputElement | null;
    const offsetInput = document.getElementById("montage-audio-offset") as HTMLInputElement | null;
    const dims = getAspectDimensions(aspectSel?.value || "16:9");

    return {
      audio: {
        audioId: this.audioId,
        filename: this.audioFilename,
        bpm: this.getBpm(),
        firstBeatSec: 0,
        offsetSec: Math.max(0, parseFloat(offsetInput?.value || "0") || 0),
        volume: 1,
      },
      output: {
        width: dims.width,
        height: dims.height,
        fps: 30,
        aspectPreset: dims.aspectPreset,
        fitMode: this.getFitMode(),
        tags: tagsInput?.value || "montage",
      },
      scenes: this.scenes,
    };
  }

  private updateRenderButton(): void {
    const btn = document.getElementById("montage-render-btn") as HTMLButtonElement | null;
    if (btn) {
      btn.disabled = !(this.audioId && this.scenes.length > 0);
    }
  }

  private async saveDraft(): Promise<void> {
    const timeline = this.buildTimelinePayload();
    if (!timeline) return;
    const name = prompt("Draft name:", this.audioFilename || "My Montage");
    if (!name) return;

    const res = await fetch("/montage/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, timeline }),
    });
    if (res.ok) {
      alert("Draft saved!");
    }
  }

  private async loadDraft(id: string): Promise<void> {
    const res = await fetch(`/montage/projects/${encodeURIComponent(id)}`);
    if (!res.ok) return;
    const data = await res.json();
    const t: MontageTimeline = data.timeline;
    this.audioId = t.audio.audioId;
    this.audioFilename = t.audio.filename || "Saved Audio";
    this.scenes = t.scenes;

    const bpmInput = document.getElementById("montage-bpm-input") as HTMLInputElement | null;
    if (bpmInput) bpmInput.value = String(t.audio.bpm);

    this.audioElement = new Audio(`/montage/audio/${encodeURIComponent(this.audioId)}`);
    this.renderStoryboard();
    this.updateRenderButton();
  }

  private async startRender(): Promise<void> {
    const timeline = this.buildTimelinePayload();
    if (!timeline) return;

    const statusBanner = document.getElementById("montage-render-status");
    const statusText = document.getElementById("montage-status-text");
    const progressBar = document.getElementById("montage-progress-bar");
    const resultLink = document.getElementById("montage-result-link") as HTMLAnchorElement | null;

    if (statusBanner) statusBanner.style.display = "flex";
    if (statusText) statusText.textContent = "Queued for FFmpeg render...";
    if (progressBar) progressBar.style.width = "5%";
    if (resultLink) resultLink.style.display = "none";

    const res = await fetch("/montage/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(timeline),
    });
    const data = await res.json();
    if (!res.ok) {
      if (statusText) statusText.textContent = data.error || "Render failed to start";
      return;
    }

    this.pollJob(data.jobId);
  }

  private pollJob(jobId: string): void {
    const statusText = document.getElementById("montage-status-text");
    const progressBar = document.getElementById("montage-progress-bar");
    const resultLink = document.getElementById("montage-result-link") as HTMLAnchorElement | null;

    const timer = window.setInterval(async () => {
      const res = await fetch(`/montage/jobs/${encodeURIComponent(jobId)}`);
      if (!res.ok) {
        clearInterval(timer);
        return;
      }
      const job = await res.json();
      if (progressBar) progressBar.style.width = `${job.progress || 0}%`;

      if (job.status === "completed" && job.output_post_id) {
        clearInterval(timer);
        if (statusText) statusText.textContent = "Published as new post!";
        if (resultLink) {
          resultLink.href = `/post/${job.output_post_id}`;
          resultLink.style.display = "inline-block";
        }
      } else if (job.status === "failed") {
        clearInterval(timer);
        if (statusText) statusText.textContent = `Render failed: ${job.error || "Unknown error"}`;
      } else {
        if (statusText) statusText.textContent = `Rendering (${job.progress || 0}%)...`;
      }
    }, 1000);
  }
}

const editorApp = new MontageEditorApp();

registerClientPlugin({
  matchPath: (pathname) => pathname.startsWith("/montage"),
  onInit: () => editorApp.init(),
});
