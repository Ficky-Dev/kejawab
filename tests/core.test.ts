import { beforeEach, afterEach, test, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { serve } from "@hono/node-server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { open } from "../src/core/db.js";
import { core, type Actor, type Core } from "../src/core/index.js";
import { localAdmin } from "../src/core/local.js";
import { sections } from "../src/core/schema.js";
import { app } from "../src/http/index.js";
let dir: string,
  db: ReturnType<typeof open>,
  c: Core,
  a: Actor,
  e: Actor,
  key: string,
  p: number;
const doc = {
  slug: "classified",
  project: "hidden",
  tags: ["private"],
  title: "Hidden",
  body_md: "## Plan\nSecret secret secret",
};
beforeEach(() => {
  dir = mkdtempSync(tmpdir() + "/sop-");
  db = open(dir + "/db");
  c = core(db);
  a = localAdmin(db);
  c.createProject(a, "hidden", "Hidden", "restricted");
  c.createProject(a, "open", "Open", "public");
  e = {
    userId: c.createUser(a, "e@example.org", "E", "editor"),
    role: "editor",
  };
  key = c.key(a, a.userId, "test").key;
  p = c.draft(a, doc).id;
  c.publish(a, p);
});
test("reopened and reused answers use cited pictures only while accessible", () => {
  c.member(a, "hidden", e.userId);
  const body_md =
    doc.body_md + '\n\n![1.00](/api/images/old.png "Gambar 1: Visitor badge")';
  c.publish(a, c.propose(a, { ...doc, body_md }, 1, "add picture").id);
  c.publish(a, c.propose(a, doc, 2, "remove picture").id);
  const result = {
    points: [
      {
        text: "See figure 1",
        citations: [
          { slug: doc.slug, anchor: "plan", quote: "Secret", version: 2 },
        ],
      },
    ],
    links: [],
  };
  for (const saved of [null, 42])
    db.prepare(
      `INSERT INTO chat_logs(conversation,user_id,question,status,result,latency_ms,tokens,saved) VALUES('pictures',?,'badge','answered',?,1,0,?)`,
    ).run(e.userId, JSON.stringify(result), saved);
  for (const turn of c.chat.history(e, "pictures"))
    expect(turn.points[0].citations[0].pictures[0].src).toBe(
      "/api/images/old.png",
    );
  db.prepare("DELETE FROM project_members WHERE user_id=?").run(e.userId);
  expect(c.chat.history(e, "pictures").map((t) => t.points)).toEqual([[], []]);
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true });
});
test("project boundary and membership", async () => {
  expect(c.projects(e).map((x) => x.slug)).toEqual(["open"]);
  expect(
    [
      c.articles(e),
      c.tags(e),
      c.proposals(e),
      await c.search(e, { query: "secret" }),
    ].flat(),
  ).toEqual([]);
  for (const fn of [
    () => c.read(e, doc.slug),
    () => c.revisions(e, doc.slug),
    () => c.proposal(e, p),
  ])
    expect(fn).toThrow("Not found");
  c.member(a, "hidden", e.userId);
  expect(c.read(e, doc.slug).version).toBe(1);
});
test("keys cannot review or manage and revocation takes effect", () => {
  const actor = c.authenticate(key);
  expect(() => c.publish(actor, p)).toThrow("Human");
  expect(() => c.reject(actor, p)).toThrow("Human");
  expect(() => c.key(actor, a.userId, "new")).toThrow("Human");
  c.revoke(a, actor.apiKeyId!);
  expect(() => c.authenticate(key)).toThrow();
  expect(() => c.tags(actor)).toThrow();
});
test("literal FTS, filters and status", async () => {
  for (const query of [
    'AND NOT - * "',
    "*",
    'secret" NEAR(+)',
    "éé😃",
    "a OR b",
    '"a" '.repeat(2000),
  ])
    await expect(c.search(a, { query })).resolves.toBeInstanceOf(Array);
  expect(await c.search(a, { query: "sécr", tags: ["private"] })).toHaveLength(
    1,
  );
  expect(
    await c.search(a, { query: "secret", tags: ["private", "other"] }),
  ).toHaveLength(0);
  for (const status of ["draft", "archived"]) {
    db.prepare("UPDATE articles SET status=?").run(status);
    expect(await c.search(a, { query: "secret" })).toEqual([]);
  }
});
const base = { slug: doc.slug, base_version: 1 };
test("ambiguous and absent edits", () => {
  for (const [find, message] of [
    ["secret", "Multiple matches"],
    ["none", "Text not found"],
  ])
    expect(() =>
      c.edit(a, { ...base, edits: [{ find, replace: "x" }] }),
    ).toThrow(message);
});
test("rollback at index write and competing edits", async () => {
  const x = c.edit(a, { ...base, body_md: "changed" }),
    y = c.edit(a, { ...base, body_md: "other" });
  expect(x.diff).toContain("+changed");
  db.exec(
    `CREATE TRIGGER stop BEFORE INSERT ON sections BEGIN SELECT raise(ABORT,'forced'); END`,
  );
  expect(() => c.publish(a, x.id)).toThrow("forced");
  expect(c.proposal(a, x.id).status).toBe("pending");
  expect(c.revisions(a, base.slug)).toHaveLength(1);
  expect(c.read(a, base.slug).version).toBe(1);
  expect(await c.search(a, { query: "secret" })).toHaveLength(1);
  db.exec("DROP TRIGGER stop");
  c.publish(a, x.id);
  expect(() => c.publish(a, y.id)).toThrow("Stale");
  expect(await c.search(a, { query: "changed" })).toHaveLength(1);
});
test("section boundaries", () => {
  expect(
    sections("intro\n# Same\n```\n# ignore\n```\n## Same").map((x) => x.anchor),
  ).toEqual(["", "same", "same-1"]);
  expect(sections("only text")[0]).toMatchObject({
    body_md: "only text",
    anchor: "",
  });
});
test("REST status mapping", async () => {
  const h = app(c),
    headers = { Authorization: `Bearer ${key}` };
  expect((await h.request("/api/articles")).status).toBe(401);
  expect((await h.request("/api/search", { headers })).status).toBe(400);
  expect((await h.request("/api/articles/unknown", { headers })).status).toBe(
    404,
  );
  expect(
    (
      await h.request("/api/proposals", {
        headers,
        method: "POST",
        body: JSON.stringify({ ...base, body_md: "x", base_version: 2 }),
      })
    ).status,
  ).toBe(409);
  const viewer = c.key(a, c.createUser(a, "v@example.org", "V", "viewer"), "v");
  expect(
    (
      await h.request("/api/proposals", {
        headers: { Authorization: `Bearer ${viewer.key}` },
      })
    ).status,
  ).toBe(403);
});
test("SDK client over HTTP isolates users", async () => {
  const server = serve({ fetch: app(c).fetch, hostname: "127.0.0.1", port: 0 });
  try {
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address() as { port: number };
    for (const token of [key, c.key(a, e.userId, "client").key]) {
      const client = new Client({ name: "test", version: "1" });
      try {
        await client.connect(
          new StreamableHTTPClientTransport(
            new URL(`http://127.0.0.1:${port}/mcp`),
            { requestInit: { headers: { Authorization: `Bearer ${token}` } } },
          ),
        );
        expect((await client.listTools()).tools).toHaveLength(5);
        const result = await client.callTool({
          name: "search",
          arguments: { query: "secret" },
        });
        expect(result.isError).not.toBe(true);
        expect(JSON.stringify(result.content).includes("classified")).toBe(
          token === key,
        );
      } finally {
        await client.close();
      }
    }
  } finally {
    server.close();
  }
});
