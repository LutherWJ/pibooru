import { describe, expect, test } from "bun:test";
import { MontageCompiler } from "./MontageCompiler";
import type { MontageTimeline } from "../types";

describe("MontageCompiler.buildArgs", () => {
  const sampleTimeline: MontageTimeline = {
    audio: {
      audioId: "track.mp3",
      bpm: 120,
      firstBeatSec: 0,
      offsetSec: 0,
      volume: 1,
    },
    output: {
      width: 1280,
      height: 720,
      fps: 30,
      aspectPreset: "16:9",
      fitMode: "contain",
      tags: "montage test",
    },
    scenes: [
      {
        id: "s1",
        beats: 4,
        layout: "triple-h",
        transition: "beat-flash",
        items: [
          { postId: 1, hash: "a", extension: ".jpg", type: "image", trimStartSec: 0, trimDurationSec: 4, effect: "none" },
          { postId: 2, hash: "b", extension: ".png", type: "image", trimStartSec: 0, trimDurationSec: 4, effect: "none" },
          { postId: 3, hash: "c", extension: ".mp4", type: "video", trimStartSec: 5.5, trimDurationSec: 2, effect: "none" },
        ],
      },
      {
        id: "s2",
        beats: 4,
        layout: "pop-over",
        transition: "fade",
        items: [
          { postId: 1, hash: "a", extension: ".jpg", type: "image", trimStartSec: 0, trimDurationSec: 4, effect: "ken-burns" },
          { postId: 2, hash: "b", extension: ".png", type: "image", trimStartSec: 0, trimDurationSec: 4, effect: "none" },
          { postId: 3, hash: "c", extension: ".mp4", type: "video", trimStartSec: 1, trimDurationSec: 2, effect: "none" },
        ],
      },
    ],
  };

  test("builds valid FFmpeg filter_complex with hstack, overlay, video trim, and xfade", () => {
    const compiled = MontageCompiler.buildArgs(
      sampleTimeline,
      "/tmp/track.mp3",
      "/tmp/out.mp4",
      (id) => `/tmp/media_${id}`
    );

    expect(compiled.totalDurationSec).toBeCloseTo(4, 2); // 8 beats at 120 BPM = 4s
    const fcIdx = compiled.args.indexOf("-filter_complex");
    expect(fcIdx).toBeGreaterThan(-1);
    const filterComplex = compiled.args[fcIdx + 1];

    expect(filterComplex).toContain("hstack=inputs=3");
    expect(filterComplex).toContain("overlay=x=");
    expect(filterComplex).toContain("xfade=transition=fade");
    expect(filterComplex).toContain("zoompan=");
    expect(compiled.args).toContain("5.500"); // video trimStartSec
    expect(compiled.args).toContain("/tmp/track.mp3");
    expect(compiled.args[compiled.args.length - 1]).toBe("/tmp/out.mp4");
  });
});
