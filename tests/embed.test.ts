import { createServer } from "node:http";
import { once } from "node:events";
import { test, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { open } from "../src/core/db.js";
import { localAdmin } from "../src/core/local.js";
import { core } from "../src/core/index.js";
import { embeddings } from "../src/core/embed.js";

async function setup() {
  const db = open(":memory:"),
    a = localAdmin(db);
  const inputs: string[] = [];
  const state = { down: false, hang: false, onInput: () => {} };
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { input } = JSON.parse(body) as { input: string[] };
    inputs.push(...input);
    state.onInput();
    if (state.hang) return;
    if (state.down) {
      res.writeHead(503).end();
      return;
    }
    res.end(
      JSON.stringify({
        data: input
          .map((v, index) => ({
            index,
            embedding: /visitor|tamu/.test(v) ? [0, 2] : [1, 0],
          }))
          .reverse(),
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  const embed = embeddings(db, {
      EMBED_BASE_URL: `http://127.0.0.1:${port}/v1`,
    })!,
    c = core(db, embed);
  c.createProject(a, "open", "Open", "public");
  c.createProject(a, "hidden", "Hidden", "restricted");
  const viewer = {
    userId: c.createUser(a, "user@example.com", "Viewer", "viewer"),
    role: "viewer" as const,
  };
  function publish(slug: string, body_md: string, project = "open") {
    c.publish(
      a,
      c.draft(a, { slug, title: slug, project, body_md, tags: ["help"] }).id,
    );
  }
  function change(body_md: string) {
    c.publish(a, c.edit(a, { slug: "one", base_version: 1, body_md }).id);
  }
  return {
    port,
    db,
    a,
    c,
    viewer,
    embed,
    state,
    inputs,
    publish,
    change,
    close() {
      db.close();
      server.close();
      server.closeAllConnections();
    },
  };
}
let f: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  f = await setup();
});
afterEach(() => {
  f.close();
  vi.restoreAllMocks();
});
const query = "visitor";
test("semantic ranking, SQL scope and no hidden counts", async () => {
  const { publish, db, embed, c, viewer } = f;
  publish("other", "policy");
  publish("one", "tamu");
  publish("secret", "tamu", "hidden");
  publish("draft", "tamu");
  publish("archived", "tamu");
  await embed.fill();
  db.exec("UPDATE articles SET status=slug WHERE slug IN ('draft','archived')");
  expect((await c.search(viewer, { query })).map((r) => r.slug)).toEqual([
    "one",
    "other",
  ]);
  expect(await c.search(viewer, { query, project: "hidden" })).toEqual([]);
  expect(await c.search(viewer, { query, tags: ["absent"] })).toEqual([]);
});
test("offline publish, any-word pending, eventual fill, timeout and failure fallback", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { publish, embed, c, viewer, state } = f;
  state.down = true;
  publish("one", "tamu");
  await expect(embed.fill()).rejects.toThrow("503");
  const search = () => c.search(viewer, { query: "tamu unmatched" });
  expect(await search()).toHaveLength(1);
  state.down = false;
  expect(await search()).toHaveLength(1);
  expect((await embed.fill()).added).toBe(1);
  state.hang = true;
  expect(await search()).toHaveLength(1);
});
test("unchanged chunks reused, literals preserved, best chunk wins", async () => {
  const { publish, embed, c, viewer, inputs, change } = f;
  const body =
    "## Same\n" + "x".repeat(1700) + "\n\n" + "y".repeat(500) + " tamu $&";
  publish("other", "policy");
  publish("one", body + "\n## Old\nbefore");
  await embed.fill();
  expect(inputs.every((x) => x.length <= 1800)).toBe(true);
  expect(inputs.some((x) => x.endsWith("tamu $&"))).toBe(true);
  inputs.length = 0;
  change(body + "\n## New\nafter");
  expect(await embed.fill()).toEqual({ added: 1, removed: 1 });
  expect(inputs).toHaveLength(1);
  expect((await c.search(viewer, { query }))[0].anchor).toBe("same");
});
test("republish in flight cannot bind stale response to reused id", async () => {
  const { publish, embed, c, viewer, state, change } = f;
  publish("one", "tamu");
  publish("two", "tamu");
  state.onInput = () => {
    state.onInput = () => {};
    change("changed");
  };
  await embed.fill();
  expect((await c.search(viewer, { query }))[0].slug).toBe("two");
});
test("v1 upgrade preserves FTS and backfills existing sections", async () => {
  const dir = mkdtempSync(tmpdir() + "/migration-");
  const path = dir + "/db";
  try {
    let db = open(path);
    const a = localAdmin(db),
      c = core(db);
    c.createProject(a, "open", "Open", "public");
    c.publish(
      a,
      c.draft(a, {
        project: "open",
        title: "Title",
        slug: "one",
        body_md: "tamu",
      }).id,
    );
    db.exec("DROP TABLE chunks; DROP TABLE vectors; PRAGMA user_version=1");
    db.close();
    db = open(path);
    try {
      expect(db.pragma("user_version", { simple: true })).toBe(12);
      expect(await core(db).search(a, { query: "tamu" }, true)).toHaveLength(1);
      expect(core(db).revisions(a, "one")).toHaveLength(1);
      expect(
        (
          await embeddings(db, {
            EMBED_BASE_URL: `http://127.0.0.1:${f.port}`,
          })!.fill()
        ).added,
      ).toBe(1);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
});
