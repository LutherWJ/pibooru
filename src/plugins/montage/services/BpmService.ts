import { CONFIG } from "../../../server/util/config";
import { logger } from "../../../server/util/logger";
import type { BpmAnalysisResult } from "../types";

const SAMPLE_RATE = 22050;
const HOP_SIZE = 512;
const MIN_BPM = 60;
const MAX_BPM = 180;

export class BpmService {
  /**
   * Probes audio duration via ffprobe.
   */
  static async probeDuration(filePath: string): Promise<number> {
    const proc = Bun.spawn(
      [
        CONFIG.FFPROBE_PATH,
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        filePath,
      ],
      { stdout: "pipe", stderr: "pipe" }
    );
    const [stdout, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      proc.exited,
    ]);
    if (exitCode !== 0) {
      return 0;
    }
    const parsed = parseFloat(stdout.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }

  /**
   * Decodes an audio file to mono 22050Hz float32 PCM via FFmpeg and detects BPM.
   * Caps analysis to the first 90 seconds to keep Raspberry Pi CPU usage bounded.
   */
  static async analyze(filePath: string): Promise<BpmAnalysisResult> {
    const durationSec = await this.probeDuration(filePath);

    const proc = Bun.spawn(
      [
        CONFIG.FFMPEG_PATH,
        "-v",
        "error",
        "-t",
        "90",
        "-i",
        filePath,
        "-vn",
        "-ac",
        "1",
        "-ar",
        String(SAMPLE_RATE),
        "-f",
        "f32le",
        "pipe:1",
      ],
      { stdout: "pipe", stderr: "pipe" }
    );

    const [pcmBuf, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).arrayBuffer(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    if (exitCode !== 0 || pcmBuf.byteLength < SAMPLE_RATE * 4) {
      logger.warn(
        { domain: "MONTAGE", exitCode, stderr: stderr.slice(0, 300) },
        "FFmpeg PCM decode failed or audio too short; falling back to 120 BPM"
      );
      return {
        bpm: 120,
        confidence: 0,
        firstBeatSec: 0,
        durationSec: durationSec || 30,
      };
    }

    const samples = new Float32Array(pcmBuf);
    const detected = this.detectBpmFromPcm(samples, SAMPLE_RATE);

    return {
      ...detected,
      durationSec: durationSec || samples.length / SAMPLE_RATE,
    };
  }

  /**
   * Pure-TypeScript onset-energy + autocorrelation BPM detector.
   * Separated from FFmpeg I/O for deterministic unit testing.
   */
  static detectBpmFromPcm(
    samples: Float32Array,
    sampleRate: number = SAMPLE_RATE
  ): Omit<BpmAnalysisResult, "durationSec"> {
    const numFrames = Math.floor(samples.length / HOP_SIZE);
    if (numFrames < 32) {
      return { bpm: 120, confidence: 0, firstBeatSec: 0 };
    }

    // 1. Compute frame RMS energy
    const energy = new Float32Array(numFrames);
    for (let f = 0; f < numFrames; f++) {
      let sum = 0;
      const start = f * HOP_SIZE;
      for (let i = 0; i < HOP_SIZE; i++) {
        const s = samples[start + i] ?? 0;
        sum += s * s;
      }
      energy[f] = Math.sqrt(sum / HOP_SIZE);
    }

    // 2. Half-wave rectified onset strength (positive energy flux)
    const rawOnset = new Float32Array(numFrames);
    for (let f = 1; f < numFrames; f++) {
      const diff = (energy[f] ?? 0) - (energy[f - 1] ?? 0);
      rawOnset[f] = diff > 0 ? diff : 0;
    }

    // 3. Adaptive moving-average subtraction to isolate sharp transients
    const winRadius = 8;
    const onset = new Float32Array(numFrames);
    for (let f = 0; f < numFrames; f++) {
      let localSum = 0;
      let count = 0;
      const lo = Math.max(0, f - winRadius);
      const hi = Math.min(numFrames - 1, f + winRadius);
      for (let j = lo; j <= hi; j++) {
        localSum += rawOnset[j] ?? 0;
        count++;
      }
      const threshold = (localSum / count) * 1.1;
      onset[f] = Math.max(0, (rawOnset[f] ?? 0) - threshold);
    }

    // Smooth onset envelope slightly so sub-frame beat intervals correlate cleanly
    const smoothOnset = new Float32Array(numFrames);
    for (let f = 0; f < numFrames; f++) {
      const prev = onset[f - 1] ?? 0;
      const curr = onset[f] ?? 0;
      const next = onset[f + 1] ?? 0;
      smoothOnset[f] = 0.25 * prev + 0.5 * curr + 0.25 * next;
    }

    // 4. Autocorrelation across [MIN_BPM, MAX_BPM]
    const framesPerSec = sampleRate / HOP_SIZE;
    const minLag = Math.max(1, Math.floor((60 * framesPerSec) / MAX_BPM));
    const maxLag = Math.min(numFrames - 1, Math.ceil((60 * framesPerSec) / MIN_BPM));

    if (maxLag <= minLag) {
      return { bpm: 120, confidence: 0, firstBeatSec: 0 };
    }

    const acf = new Float32Array(maxLag + 1);
    const rawAcf = new Float32Array(maxLag + 1);
    let maxAcf = 0;
    let sumAcf = 0;
    let bestLag = minLag;

    for (let lag = minLag; lag <= maxLag; lag++) {
      let corr = 0;
      const limit = numFrames - lag;
      for (let f = 0; f < limit; f++) {
        corr += (smoothOnset[f] ?? 0) * (smoothOnset[f + lag] ?? 0);
      }
      // Normalize by overlap length
      corr /= Math.max(1, limit);
      rawAcf[lag] = corr;

      // Gentle perceptual preference around 120 BPM to reduce half/double-time ambiguity
      const candidateBpm = (60 * framesPerSec) / lag;
      const octaveWeight = 1.0 - 0.12 * Math.abs(Math.log2(candidateBpm / 120));
      const weighted = corr * Math.max(0.5, octaveWeight);

      acf[lag] = weighted;
      sumAcf += weighted;
      if (weighted > maxAcf) {
        maxAcf = weighted;
        bestLag = lag;
      }
    }

    if (maxAcf <= 0) {
      return { bpm: 120, confidence: 0, firstBeatSec: 0 };
    }

    // Check if bestLag is a 2x subharmonic (half-time) of a true faster beat
    const halfLag = Math.round(bestLag / 2);
    if (halfLag >= minLag) {
      let localPeakLag = halfLag;
      let localPeakVal = rawAcf[halfLag] ?? 0;
      for (let d = -1; d <= 1; d++) {
        const idx = halfLag + d;
        if (idx >= minLag && idx <= maxLag && (rawAcf[idx] ?? 0) > localPeakVal) {
          localPeakVal = rawAcf[idx] ?? 0;
          localPeakLag = idx;
        }
      }
      if (localPeakVal >= (rawAcf[bestLag] ?? 0) * 0.65) {
        bestLag = localPeakLag;
      }
    }

    // Parabolic interpolation around bestLag for sub-frame BPM accuracy
    let refinedLag = bestLag;
    if (bestLag > minLag && bestLag < maxLag) {
      const y0 = acf[bestLag - 1] ?? 0;
      const y1 = acf[bestLag] ?? 0;
      const y2 = acf[bestLag + 1] ?? 0;
      const denom = 2 * (y0 - 2 * y1 + y2);
      if (Math.abs(denom) > 1e-9) {
        const delta = (y0 - y2) / denom;
        if (Math.abs(delta) < 1) {
          refinedLag = bestLag + delta;
        }
      }
    }

    const bpm = Math.round(((60 * framesPerSec) / refinedLag) * 10) / 10;
    const meanAcf = sumAcf / (maxLag - minLag + 1);
    const confidence = Math.min(
      1,
      Math.max(0, (maxAcf / Math.max(1e-9, meanAcf) - 1) / 4)
    );

    // 5. Estimate firstBeatSec by phase-aligning a beat comb to onset peaks
    const periodFrames = refinedLag;
    const phaseSteps = Math.max(8, Math.round(periodFrames));
    let bestPhase = 0;
    let bestPhaseScore = -1;
    for (let p = 0; p < phaseSteps; p++) {
      const offset = (p / phaseSteps) * periodFrames;
      let score = 0;
      for (let k = 0; offset + k * periodFrames < numFrames; k++) {
        const idx = Math.round(offset + k * periodFrames);
        if (idx >= 0 && idx < numFrames) {
          score += onset[idx] ?? 0;
        }
      }
      if (score > bestPhaseScore) {
        bestPhaseScore = score;
        bestPhase = offset;
      }
    }

    const firstBeatSec = Math.round((bestPhase / framesPerSec) * 1000) / 1000;

    return {
      bpm,
      confidence: Math.round(confidence * 100) / 100,
      firstBeatSec,
    };
  }
}
