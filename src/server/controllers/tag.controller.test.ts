import { describe, it, expect, beforeAll } from "bun:test";
import { app } from "../index";
import { initDb, db } from "../db";
import { TagModel } from "../models/Tag";
import { UserModel } from "../models/User";

describe("TagController Autocomplete & Documentation", () => {
  let apiKey: string;

  beforeAll(async () => {
    await initDb();

    // Create user & API key
    const user = UserModel.findByUsername("tag_tester");
    const userId = user ? user.id : (await UserModel.create("tag_tester", "testpass123"))!;
    apiKey = UserModel.generateApiKey(userId);

    // Create some sample tags
    TagModel.getOrCreate("cat", "general");
    TagModel.getOrCreate("picasso", "artist");
  });

  it("should suggest order options when typing 'order:'", async () => {
    const res = await app.request("/partials/tags/suggestions?tags=order:", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });

    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("order:random");
    expect(html).toContain("order:newest");
    expect(html).toContain("order:oldest");
    expect(html).toContain("order:id_desc");
    expect(html).toContain("order:id_asc");
    expect(html).toContain("modifier");
  });

  it("should filter order options when typing 'order:r'", async () => {
    const res = await app.request("/partials/tags/suggestions?tags=order:r", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });

    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("order:random");
    expect(html).not.toContain("order:oldest");
  });

  it("should suggest rating options when typing 'rating:' or 'r:'", async () => {
    const res = await app.request("/partials/tags/suggestions?tags=rating:", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });

    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("rating:s");
    expect(html).toContain("rating:q");
    expect(html).toContain("rating:e");
  });

  it("should suggest type options when typing 'type:'", async () => {
    const res = await app.request("/partials/tags/suggestions?tags=type:", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });

    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("type:image");
    expect(html).toContain("type:video");
  });

  it("should suggest modifier prefix when typing before colon (e.g. 'ord')", async () => {
    const res = await app.request("/partials/tags/suggestions?tags=ord", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });

    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("order:");
    expect(html).toContain("modifier");
  });

  it("should preserve negation prefix (e.g. '-rating:')", async () => {
    const res = await app.request("/partials/tags/suggestions?tags=-rating:", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });

    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("-rating:s");
    expect(html).toContain("-rating:e");
  });

  it("should render the dedicated documentation page at /wiki_pages", async () => {
    const res = await app.request("/wiki_pages", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });

    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Search Syntax &amp; Query Engine Guide");
    expect(html).toContain("order:random");
    expect(html).toContain("Keyboard Navigation Cheat Sheet");
    expect(html).toContain("Clean Mode (/clean)");
  });

  it("should render the dedicated REST API documentation page at /wiki/api", async () => {
    const res = await app.request("/wiki/api", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });

    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("REST API &amp; Scripting Guide");
    expect(html).toContain("POST /upload");
    expect(html).toContain("POST /post/:id/rating");
    expect(html).toContain("DELETE /post/:id");
  });

  it("should render the documentation page at /help/search", async () => {
    const res = await app.request("/help/search", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });

    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Search Syntax &amp; Query Engine Guide");
  });

  it("should return authenticated user profile at GET /api/me", async () => {
    const res = await app.request("/api/me", {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.user.username).toBe("tag_tester");
  });

  it("should return 401 JSON for invalid Bearer API key instead of redirecting to /login", async () => {
    const res = await app.request("/api/me", {
      headers: { Authorization: "Bearer invalid_key_12345", Accept: "application/json" },
    });

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.success).toBe(false);
  });

  it("should return JSON tag autocomplete suggestions without search-only modifiers", async () => {
    const res1 = await app.request("/api/tags/autocomplete?q=ord", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    expect(res1.status).toBe(200);
    const body1 = await res1.json();
    // Should not include search modifier 'order:'
    expect(body1.suggestions.some((s: any) => s.value === "order:")).toBe(false);

    const res2 = await app.request("/api/tags/autocomplete?q=cat%20artist:pi", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    expect(res2.status).toBe(200);
    const body2 = await res2.json();
    expect(body2.suggestions.some((s: any) => s.value === "artist:picasso")).toBe(true);
  });

  it("should accept extensionless uploaded File names by inferring extension from MIME type", async () => {
    const pngBytes = await Bun.file("./tests/assets/test-image-1.png").arrayBuffer();
    const file = new File([pngBytes], "Gabc123XYZ_no_ext", { type: "image/png" });
    const form = new FormData();
    form.append("file", file);
    form.append("rating", "s");
    form.append("source", "https://example.com/artworks/42");
    form.append("tags", "cat artist:picasso");

    const res = await app.request("/upload", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
      body: form,
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(typeof body.postId).toBe("number");
  });
});
