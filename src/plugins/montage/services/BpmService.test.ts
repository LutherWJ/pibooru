import { describe, expect, test } from "bun:test";
import { BpmService } from "./BpmService";

function generateClickTrack(bpm: number, durationSec: number, sampleRate = 22050): Float32Array {
  const totalSamples = Math.floor(durationSec * sampleRate);
  const samples = new Float32Array(totalSamples);
  const beatIntervalSamples = (60 / bpm) * sampleRate;
  const clickLen = Math.floor(0.03 * sampleRate); // 30ms transient

  for (let beat = 0; beat * beatIntervalSamples < totalSamples; beat++) {
    const start = Math.floor(beat * beatIntervalSamples);
    for (let i = 0; i < clickLen && start + i < totalSamples; i++) {
      const env = 1 - i / clickLen;
      samples[start + i] = Math.sin((2 * Math.PI * 1000 * i) / sampleRate) * env * 0.9;
    }
  }
  return samples;
}

describe("BpmService.detectBpmFromPcm", () => {
  test("detects 120 BPM click track accurately", () => {
    const pcm = generateClickTrack(120, 12);
    const res = BpmService.detectBpmFromPcm(pcm, 22050);
    expect(Math.abs(res.bpm - 120)).toBeLessThanOrEqual(2);
    expect(res.confidence).toBeGreaterThan(0.2);
  });

  test("detects 95 BPM click track accurately", () => {
    const pcm = generateClickTrack(95, 14);
    const res = BpmService.detectBpmFromPcm(pcm, 22050);
    expect(Math.abs(res.bpm - 95)).toBeLessThanOrEqual(2);
  });

  test("detects 140 BPM click track accurately", () => {
    const pcm = generateClickTrack(140, 12);
    const res = BpmService.detectBpmFromPcm(pcm, 22050);
    expect(Math.abs(res.bpm - 140)).toBeLessThanOrEqual(2);
  });

  test("falls back gracefully on silent/short buffer", () => {
    const silent = new Float32Array(22050 * 2);
    const res = BpmService.detectBpmFromPcm(silent, 22050);
    expect(res.bpm).toBe(120);
    expect(res.confidence).toBe(0);
  });
});
