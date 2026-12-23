import { z } from "zod";

export const AspectPresetSchema = z.enum(["16:9", "9:16", "1:1"]);
export type AspectPreset = z.infer<typeof AspectPresetSchema>;

export const LayoutTypeSchema = z.enum([
  "single",
  "split-2-h",
  "split-2-v",
  "triple-h",
  "triple-v",
  "pop-over",
]);
export type LayoutType = z.infer<typeof LayoutTypeSchema>;

export const TransitionTypeSchema = z.enum([
  "cut",
  "fade",
  "slideleft",
  "slideright",
  "zoom-in",
  "beat-flash",
]);
export type TransitionType = z.infer<typeof TransitionTypeSchema>;

export const ItemEffectSchema = z.enum(["none", "ken-burns", "pop-in", "pulse"]);
export type ItemEffect = z.infer<typeof ItemEffectSchema>;

export const MontageMediaItemSchema = z.object({
  postId: z.number().int().positive(),
  hash: z.string().min(1),
  extension: z.string().min(1),
  type: z.enum(["image", "video", "animated"]),
  trimStartSec: z.number().min(0).default(0),
  trimDurationSec: z.number().positive().max(60).default(4),
  effect: ItemEffectSchema.default("none"),
});
export type MontageMediaItem = z.infer<typeof MontageMediaItemSchema>;

export const MontageSceneSchema = z.object({
  id: z.string().min(1),
  beats: z.number().positive().max(32).default(4),
  layout: LayoutTypeSchema.default("single"),
  transition: TransitionTypeSchema.default("cut"),
  items: z.array(MontageMediaItemSchema).min(1).max(4),
});
export type MontageScene = z.infer<typeof MontageSceneSchema>;

export const MontageTimelineSchema = z.object({
  audio: z.object({
    audioId: z.string().min(1),
    filename: z.string().optional(),
    bpm: z.number().min(30).max(300),
    firstBeatSec: z.number().min(0).default(0),
    offsetSec: z.number().min(0).default(0),
    durationSec: z.number().positive().optional(),
    volume: z.number().min(0).max(2).default(1),
  }),
  output: z.object({
    width: z.number().int().min(320).max(1920).default(1280),
    height: z.number().int().min(320).max(1920).default(720),
    fps: z.number().int().min(15).max(60).default(30),
    aspectPreset: AspectPresetSchema.default("16:9"),
    fitMode: z.enum(["contain", "cover"]).default("contain"),
    tags: z.string().default("montage"),
  }),
  scenes: z.array(MontageSceneSchema).min(1).max(300),
});
export type MontageTimeline = z.infer<typeof MontageTimelineSchema>;

export interface BpmAnalysisResult {
  bpm: number;
  confidence: number;
  firstBeatSec: number;
  durationSec: number;
}

export type MontageJobStatus = "queued" | "rendering" | "completed" | "failed";

export interface MontageJob {
  id: string;
  project_id: number | null;
  status: MontageJobStatus;
  progress: number;
  error: string | null;
  output_post_id: number | null;
  created_at: string;
  updated_at: string;
}

export function getLayoutSlotCount(layout: LayoutType): number {
  switch (layout) {
    case "single":
      return 1;
    case "split-2-h":
    case "split-2-v":
      return 2;
    case "triple-h":
    case "triple-v":
    case "pop-over":
      return 3;
  }
}
