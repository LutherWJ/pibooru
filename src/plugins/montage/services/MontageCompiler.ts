import { PostModel } from "../../../server/models/Post";
import { MediaService } from "../../../server/services/MediaService";
import type { LayoutType, MontageMediaItem, MontageTimeline, TransitionType } from "../types";

export interface ResolvedMediaInput {
  path: string;
  item: MontageMediaItem;
}

export interface CompiledMontage {
  args: string[];
  totalDurationSec: number;
}

function mapXfadeTransition(t: TransitionType): { name: string; duration: number } {
  switch (t) {
    case "fade":
      return { name: "fade", duration: 0.35 };
    case "slideleft":
      return { name: "slideleft", duration: 0.35 };
    case "slideright":
      return { name: "slideright", duration: 0.35 };
    case "zoom-in":
      return { name: "zoomin", duration: 0.35 };
    case "beat-flash":
    case "cut":
    default:
      return { name: "fade", duration: 0.04 };
  }
}

function getLayoutCellDimensions(
  layout: LayoutType,
  width: number,
  height: number,
  slotIndex: number
): { w: number; h: number } {
  // Ensure even dimensions for yuv420p
  const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);

  switch (layout) {
    case "single":
      return { w: even(width), h: even(height) };
    case "split-2-h": {
      const w0 = even(width / 2);
      return { w: slotIndex === 0 ? w0 : even(width - w0), h: even(height) };
    }
    case "split-2-v": {
      const h0 = even(height / 2);
      return { w: even(width), h: slotIndex === 0 ? h0 : even(height - h0) };
    }
    case "triple-h": {
      const w0 = even(width / 3);
      return { w: slotIndex < 2 ? w0 : even(width - w0 * 2), h: even(height) };
    }
    case "triple-v": {
      const h0 = even(height / 3);
      return { w: even(width), h: slotIndex < 2 ? h0 : even(height - h0 * 2) };
    }
    case "pop-over":
      if (slotIndex === 0) {
        return { w: even(width), h: even(height) };
      }
      return { w: even(width * 0.44), h: even(height * 0.44) };
  }
}

export class MontageCompiler {
  /**
   * Resolves all post IDs in a timeline to their sharded original file paths.
   */
  static resolveInputs(timeline: MontageTimeline): Map<number, string> {
    const pathMap = new Map<number, string>();
    for (const scene of timeline.scenes) {
      for (const item of scene.items) {
        if (!pathMap.has(item.postId)) {
          const post = PostModel.getById(item.postId);
          if (!post) {
            throw new Error(`Post #${item.postId} not found`);
          }
          pathMap.set(
            item.postId,
            MediaService.getShardedPath("original", post.hash, post.extension)
          );
        }
      }
    }
    return pathMap;
  }

  /**
   * Compiles a MontageTimeline into bounded FFmpeg CLI arguments.
   * Accepts an explicit pathResolver for deterministic unit testing.
   */
  static buildArgs(
    timeline: MontageTimeline,
    audioPath: string,
    outputPath: string,
    pathResolver?: (postId: number) => string
  ): CompiledMontage {
    const resolvePath =
      pathResolver ??
      (() => {
        const map = this.resolveInputs(timeline);
        return (id: number) => map.get(id)!;
      })();

    const { width, height, fps } = timeline.output;
    const beatSec = 60 / timeline.audio.bpm;

    const inputArgs: string[] = [];
    const filterParts: string[] = [];
    const sceneLabels: string[] = [];
    const sceneDurations: number[] = [];

    let inputIdx = 0;

    for (let sIdx = 0; sIdx < timeline.scenes.length; sIdx++) {
      const scene = timeline.scenes[sIdx]!;
      const nextScene = timeline.scenes[sIdx + 1];
      const baseDur = Math.max(0.25, scene.beats * beatSec);
      const nextXfade = nextScene
        ? mapXfadeTransition(nextScene.transition)
        : { name: "fade", duration: 0 };

      // Pad scene duration slightly so xfade overlap doesn't shorten total beat alignment
      const sceneDur = baseDur + nextXfade.duration;
      sceneDurations.push(baseDur);

      const requiredSlots =
        scene.layout === "single"
          ? 1
          : scene.layout === "split-2-h" || scene.layout === "split-2-v"
            ? 2
            : 3;

      const slotLabels: string[] = [];
      for (let slot = 0; slot < requiredSlots; slot++) {
        const item = scene.items[slot % scene.items.length]!;
        const mediaPath = resolvePath(item.postId);
        const { w, h } = getLayoutCellDimensions(scene.layout, width, height, slot);

        if (item.type === "video") {
          const trimDur = Math.min(sceneDur, Math.max(0.25, item.trimDurationSec));
          inputArgs.push(
            "-ss",
            item.trimStartSec.toFixed(3),
            "-stream_loop",
            "-1",
            "-t",
            sceneDur.toFixed(3),
            "-i",
            mediaPath
          );
          void trimDur;
        } else if (item.type === "animated") {
          inputArgs.push("-stream_loop", "-1", "-t", sceneDur.toFixed(3), "-i", mediaPath);
        } else {
          inputArgs.push("-loop", "1", "-t", sceneDur.toFixed(3), "-i", mediaPath);
        }

        const outLabel = `s${sIdx}_p${slot}`;
        const fitMode = timeline.output.fitMode ?? "contain";
        const filters: string[] =
          fitMode === "cover"
            ? [
                `scale=${w}:${h}:force_original_aspect_ratio=increase`,
                `crop=${w}:${h}`,
                `setsar=1`,
                `fps=${fps}`,
              ]
            : [
                `scale=${w}:${h}:force_original_aspect_ratio=decrease`,
                `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black`,
                `setsar=1`,
                `fps=${fps}`,
              ];

        if (item.effect === "ken-burns" && item.type === "image") {
          const frames = Math.max(2, Math.ceil(sceneDur * fps));
          filters.push(
            `zoompan=z='min(zoom+0.0015,1.18)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${w}x${h}:fps=${fps}`
          );
        }

        filters.push("format=yuv420p", "setpts=PTS-STARTPTS");
        filterParts.push(`[${inputIdx}:v]${filters.join(",")}[${outLabel}]`);
        slotLabels.push(`[${outLabel}]`);
        inputIdx++;
      }

      const sceneOut = `scene_${sIdx}`;
      let composeFilter = "";

      switch (scene.layout) {
        case "single":
          composeFilter = `${slotLabels[0]}copy[${sceneOut}]`;
          break;
        case "split-2-h":
          composeFilter = `${slotLabels[0]}${slotLabels[1]}hstack=inputs=2[${sceneOut}]`;
          break;
        case "split-2-v":
          composeFilter = `${slotLabels[0]}${slotLabels[1]}vstack=inputs=2[${sceneOut}]`;
          break;
        case "triple-h":
          composeFilter = `${slotLabels[0]}${slotLabels[1]}${slotLabels[2]}hstack=inputs=3[${sceneOut}]`;
          break;
        case "triple-v":
          composeFilter = `${slotLabels[0]}${slotLabels[1]}${slotLabels[2]}vstack=inputs=3[${sceneOut}]`;
          break;
        case "pop-over": {
          const t1Start = (baseDur * 0.2).toFixed(3);
          const t1End = (baseDur * 0.85).toFixed(3);
          const t2Start = (baseDur * 0.45).toFixed(3);
          const t2End = (baseDur * 0.95).toFixed(3);
          const x1 = Math.round(width * 0.06);
          const y1 = Math.round(height * 0.08);
          const x2 = Math.round(width * 0.5);
          const y2 = Math.round(height * 0.48);
          const midLabel = `s${sIdx}_pop1`;
          filterParts.push(
            `${slotLabels[0]}${slotLabels[1]}overlay=x=${x1}:y=${y1}:enable='between(t,${t1Start},${t1End})'[${midLabel}]`
          );
          composeFilter = `[${midLabel}]${slotLabels[2]}overlay=x=${x2}:y=${y2}:enable='between(t,${t2Start},${t2End})'[${sceneOut}]`;
          break;
        }
      }

      if (scene.transition === "beat-flash") {
        const rawOut = `${sceneOut}_raw`;
        filterParts.push(composeFilter.replace(`[${sceneOut}]`, `[${rawOut}]`));
        filterParts.push(`[${rawOut}]fade=t=in:st=0:d=0.14:color=white[${sceneOut}]`);
      } else {
        filterParts.push(composeFilter);
      }

      sceneLabels.push(`[${sceneOut}]`);
    }

    // Chain scenes with xfade
    let finalVideoLabel = sceneLabels[0] ?? "[vout]";
    let timelineCursor = 0;

    for (let i = 1; i < sceneLabels.length; i++) {
      const prevDur = sceneDurations[i - 1] ?? 1;
      const currDur = sceneDurations[i] ?? 1;
      const currScene = timeline.scenes[i]!;
      timelineCursor += prevDur;
      const { name, duration } = mapXfadeTransition(currScene.transition);
      const safeDur = Math.min(duration, prevDur * 0.4, currDur * 0.4);
      const offset = Math.max(0, timelineCursor - safeDur);
      const nextLabel = i === sceneLabels.length - 1 ? "[vout]" : `[xf_${i}]`;
      filterParts.push(
        `${finalVideoLabel}${sceneLabels[i]}xfade=transition=${name}:duration=${safeDur.toFixed(3)}:offset=${offset.toFixed(3)}${nextLabel}`
      );
      finalVideoLabel = nextLabel;
    }

    if (sceneLabels.length === 1) {
      filterParts.push(`${finalVideoLabel}copy[vout]`);
      finalVideoLabel = "[vout]";
    }

    const totalDurationSec = sceneDurations.reduce((a, b) => a + b, 0);

    // Add audio input last
    const audioInputIdx = inputIdx;
    if (timeline.audio.offsetSec > 0) {
      inputArgs.push("-ss", timeline.audio.offsetSec.toFixed(3));
    }
    inputArgs.push("-i", audioPath);

    filterParts.push(
      `[${audioInputIdx}:a]volume=${timeline.audio.volume.toFixed(2)},atrim=0:${totalDurationSec.toFixed(3)},asetpts=PTS-STARTPTS[aout]`
    );

    const args = [
      "-y",
      ...inputArgs,
      "-filter_complex",
      filterParts.join(";"),
      "-map",
      "[vout]",
      "-map",
      "[aout]",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "22",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-shortest",
      "-movflags",
      "+faststart",
      "-progress",
      "pipe:1",
      outputPath,
    ];

    return { args, totalDurationSec };
  }
}
