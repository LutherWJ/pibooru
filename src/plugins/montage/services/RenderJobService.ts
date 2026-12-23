import { join } from "node:path";
import { mkdir, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { db } from "../../../server/db";
import { CONFIG } from "../../../server/util/config";
import { PATHS } from "../../../server/util/paths";
import { logger } from "../../../server/util/logger";
import { MediaService } from "../../../server/services/MediaService";
import { PostModel } from "../../../server/models/Post";
import { PluginRegistry } from "../../../server/plugins";
import { MontageCompiler } from "./MontageCompiler";
import type { MontageJob, MontageTimeline } from "../types";

interface QueuedRender {
  jobId: string;
  timeline: MontageTimeline;
  userId: number | null;
}

export class RenderJobService {
  private static queue: QueuedRender[] = [];
  private static isProcessing = false;

  static getTempDir(): string {
    return join(PATHS.DATA, "montage-tmp");
  }

  static getAudioPath(audioId: string): string {
    // Sanitize audioId to prevent path traversal
    const safeId = audioId.replace(/[^a-zA-Z0-9._-]/g, "");
    return join(this.getTempDir(), "audio", safeId);
  }

  static getJob(jobId: string): MontageJob | null {
    return db
      .query("SELECT * FROM montage_jobs WHERE id = ?")
      .get(jobId) as MontageJob | null;
  }

  static createJob(
    timeline: MontageTimeline,
    userId: number | null,
    projectId: number | null = null
  ): string {
    const jobId = randomUUID();
    db.run(
      `INSERT INTO montage_jobs (id, project_id, status, progress) VALUES (?, ?, 'queued', 0)`,
      [jobId, projectId]
    );

    this.queue.push({ jobId, timeline, userId });
    void this.processNext();
    return jobId;
  }

  private static async processNext(): Promise<void> {
    if (this.isProcessing) return;
    const next = this.queue.shift();
    if (!next) return;

    this.isProcessing = true;
    const { jobId, timeline, userId } = next;
    const outDir = join(this.getTempDir(), "renders");
    const outPath = join(outDir, `${jobId}.mp4`);

    try {
      await mkdir(outDir, { recursive: true });
      db.run(
        `UPDATE montage_jobs SET status = 'rendering', progress = 5, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [jobId]
      );

      const audioPath = this.getAudioPath(timeline.audio.audioId);
      if (!(await Bun.file(audioPath).exists())) {
        throw new Error("Uploaded audio file not found or expired");
      }

      const { args, totalDurationSec } = MontageCompiler.buildArgs(
        timeline,
        audioPath,
        outPath
      );

      const proc = Bun.spawn([CONFIG.FFMPEG_PATH, ...args], {
        stdout: "pipe",
        stderr: "pipe",
      });

      // Read FFmpeg -progress output to update progress percentage
      const reader = proc.stdout.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let lastPct = 5;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (line.startsWith("out_time_us=")) {
            const us = parseInt(line.slice("out_time_us=".length), 10);
            if (Number.isFinite(us) && totalDurationSec > 0) {
              const pct = Math.min(
                92,
                Math.max(5, Math.round((us / 1_000_000 / totalDurationSec) * 90))
              );
              if (pct > lastPct) {
                lastPct = pct;
                db.run(
                  `UPDATE montage_jobs SET progress = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
                  [pct, jobId]
                );
              }
            }
          }
        }
      }

      const [stderr, exitCode] = await Promise.all([
        new Response(proc.stderr).text(),
        proc.exited,
      ]);

      if (exitCode !== 0) {
        throw new Error(`FFmpeg failed (${exitCode}): ${stderr.slice(-400)}`);
      }

      // Compute SHA-256 and publish as a new MyBooru post
      const outFile = Bun.file(outPath);
      const buf = await outFile.arrayBuffer();
      const hasher = new Bun.CryptoHasher("sha256");
      hasher.update(buf);
      const hash = hasher.digest("hex");

      const existing = PostModel.getByHash(hash);
      let postId: number;

      if (existing) {
        postId = existing.id;
      } else {
        const processed = await MediaService.processUpload(outPath, hash, ".mp4");
        const tags = timeline.output.tags?.trim() || "montage";
        postId = PostModel.create(
          {
            hash,
            extension: ".mp4",
            mime_type: "video/mp4",
            size_bytes: buf.byteLength,
            width: processed.metadata.width || timeline.output.width,
            height: processed.metadata.height || timeline.output.height,
            duration: processed.metadata.duration || totalDurationSec,
            rating: "s",
            source: null,
            parent_id: null,
            has_children: false,
            user_id: userId,
          },
          tags
        );
        await PluginRegistry.emit("post:created", {
          postId,
          hash,
          extension: ".mp4",
        });
      }

      db.run(
        `UPDATE montage_jobs SET status = 'completed', progress = 100, output_post_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [postId, jobId]
      );

      logger.info({ domain: "MONTAGE", jobId, postId }, "Montage render published");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error({ domain: "MONTAGE", jobId, err: message }, "Montage render failed");
      db.run(
        `UPDATE montage_jobs SET status = 'failed', error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [message.slice(0, 500), jobId]
      );
    } finally {
      await unlink(outPath).catch(() => {});
      this.isProcessing = false;
      if (this.queue.length > 0) {
        void this.processNext();
      }
    }
  }
}
