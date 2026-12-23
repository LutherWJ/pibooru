import type { Context } from "hono";
import { extname, join } from "node:path";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { AppEnv } from "../../server/types";
import { db } from "../../server/db";
import { SearchParser } from "../../server/util/SearchParser";
import { PostModel } from "../../server/models/Post";
import { BpmService } from "./services/BpmService";
import { RenderJobService } from "./services/RenderJobService";
import { MontageTimelineSchema } from "./types";
import { Editor } from "./views/Editor";

const ALLOWED_AUDIO_EXTS = new Set([".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac", ".opus"]);

function serializePostForMontage(post: {
  id: number;
  hash: string;
  extension: string;
  mime_type: string;
  duration: number | null;
}) {
  const shard = `${post.hash.slice(0, 2)}/${post.hash.slice(2, 4)}`;
  const isVideo = post.mime_type.startsWith("video/");
  const isAnimated =
    !isVideo &&
    (post.extension.toLowerCase() === ".gif" ||
      (post.duration !== null && post.duration > 0));

  return {
    postId: post.id,
    hash: post.hash,
    extension: post.extension,
    type: isVideo ? ("video" as const) : isAnimated ? ("animated" as const) : ("image" as const),
    duration: post.duration ?? 4,
    thumbUrl: `/data/thumbs/${shard}/${post.hash}.webp`,
    originalUrl: `/data/original/${shard}/${post.hash}${post.extension}`,
  };
}

export class MontageController {
  static async showEditor(c: Context<AppEnv>) {
    const tags = c.req.query("tags") || "";
    const recentProjects = db
      .query("SELECT id, name, updated_at FROM montage_projects ORDER BY updated_at DESC LIMIT 10")
      .all() as { id: number; name: string; updated_at: string }[];

    return c.render(
      <Editor initialTags={tags} recentProjects={recentProjects} />,
      { title: "Montage Studio" }
    );
  }

  static async uploadAudio(c: Context<AppEnv>) {
    const body = await c.req.parseBody();
    const file = body["audio"];

    if (!(file instanceof File) || file.size === 0) {
      return c.json({ error: "Please select a valid audio file." }, 400);
    }

    const ext = extname(file.name).toLowerCase() || ".mp3";
    if (!ALLOWED_AUDIO_EXTS.has(ext)) {
      return c.json(
        { error: `Unsupported audio format (${ext}). Use MP3, WAV, OGG, FLAC, or M4A.` },
        400
      );
    }

    const audioId = `${randomUUID()}${ext}`;
    const audioDir = join(RenderJobService.getTempDir(), "audio");
    await mkdir(audioDir, { recursive: true });
    const audioPath = RenderJobService.getAudioPath(audioId);

    await Bun.write(audioPath, file);
    const analysis = await BpmService.analyze(audioPath);

    return c.json({
      audioId,
      filename: file.name,
      ...analysis,
    });
  }

  static async streamAudio(c: Context<AppEnv>) {
    const audioId = c.req.param("audioId") ?? "";
    const audioPath = RenderJobService.getAudioPath(audioId);
    const file = Bun.file(audioPath);

    if (!(await file.exists())) {
      return c.notFound();
    }

    const ext = extname(audioPath).toLowerCase();
    const mimeMap: Record<string, string> = {
      ".mp3": "audio/mpeg",
      ".wav": "audio/wav",
      ".ogg": "audio/ogg",
      ".flac": "audio/flac",
      ".m4a": "audio/mp4",
      ".aac": "audio/aac",
      ".opus": "audio/opus",
    };

    return new Response(file, {
      headers: {
        "Content-Type": mimeMap[ext] || "application/octet-stream",
        "Accept-Ranges": "bytes",
      },
    });
  }

  static async getMediaPool(c: Context<AppEnv>) {
    const rawTags = c.req.query("tags") || "";
    const limit = Math.min(48, Math.max(1, parseInt(c.req.query("limit") || "18", 10) || 18));
    const excludeRaw = c.req.query("exclude") || "";
    const excludeSet = new Set(
      excludeRaw
        .split(",")
        .map((s) => parseInt(s.trim(), 10))
        .filter((n) => Number.isFinite(n) && n > 0)
    );

    const parsed = SearchParser.parse(rawTags);
    parsed.order = "random";

    // Over-fetch slightly to account for excluded IDs
    const posts = PostModel.search(parsed, limit + excludeSet.size + 6, 0);
    const filtered = posts.filter((p) => !excludeSet.has(p.id)).slice(0, limit);

    return c.json({
      items: filtered.map(serializePostForMontage),
    });
  }

  static async rerollMedia(c: Context<AppEnv>) {
    const body = await c.req.json().catch(() => null);
    const rawTags = typeof body?.tags === "string" ? body.tags : "";
    const excludeIds: number[] = Array.isArray(body?.excludeIds)
      ? body.excludeIds.filter((n: unknown) => typeof n === "number" && n > 0)
      : [];

    const excludeSet = new Set(excludeIds);
    const parsed = SearchParser.parse(rawTags);
    parsed.order = "random";

    const posts = PostModel.search(parsed, Math.min(100, excludeSet.size + 12), 0);
    const candidate = posts.find((p) => !excludeSet.has(p.id)) || posts[0];

    if (!candidate) {
      return c.json({ error: "No matching posts found for reroll." }, 404);
    }

    return c.json({ item: serializePostForMontage(candidate) });
  }

  static async startRender(c: Context<AppEnv>) {
    const body = await c.req.json().catch(() => null);
    const parsed = MontageTimelineSchema.safeParse(body);

    if (!parsed.success) {
      return c.json(
        {
          error: "Invalid montage timeline.",
          issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
        },
        400
      );
    }

    const userId = c.var.user?.id ?? null;
    const jobId = RenderJobService.createJob(parsed.data, userId);

    return c.json({ jobId, status: "queued" }, 202);
  }

  static async getJobStatus(c: Context<AppEnv>) {
    const jobId = c.req.param("jobId") ?? "";
    const job = RenderJobService.getJob(jobId);

    if (!job) {
      return c.notFound();
    }

    return c.json(job);
  }

  static async saveProject(c: Context<AppEnv>) {
    const body = await c.req.json().catch(() => null);
    const name = typeof body?.name === "string" && body.name.trim() ? body.name.trim().slice(0, 80) : "Untitled Montage";
    const timelineParsed = MontageTimelineSchema.safeParse(body?.timeline);

    if (!timelineParsed.success) {
      return c.json({ error: "Invalid timeline payload." }, 400);
    }

    const json = JSON.stringify(timelineParsed.data);
    const res = db.run(
      `INSERT INTO montage_projects (name, timeline_json) VALUES (?, ?)`,
      [name, json]
    );

    return c.json({ id: Number(res.lastInsertRowid), name });
  }

  static async getProject(c: Context<AppEnv>) {
    const id = parseInt(c.req.param("id") ?? "", 10);
    if (!Number.isFinite(id) || id < 1) {
      return c.json({ error: "Invalid project ID" }, 400);
    }
    const row = db
      .query("SELECT id, name, timeline_json, updated_at FROM montage_projects WHERE id = ?")
      .get(id) as { id: number; name: string; timeline_json: string; updated_at: string } | null;

    if (!row) {
      return c.notFound();
    }

    return c.json({
      id: row.id,
      name: row.name,
      timeline: JSON.parse(row.timeline_json),
      updated_at: row.updated_at,
    });
  }
}
