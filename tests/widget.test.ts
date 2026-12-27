import { it, expect, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { open } from "../src/core/db.js";
import { core } from "../src/core/index.js";
import { localAdmin } from "../src/core/local.js";
import { app } from "../src/http/index.js";
it("validates and exposes the configured source URL", async () => {
  try {
    vi.stubEnv("SOURCE_URL", "javascript:alert(1)");
    expect(() => setup()).toThrow(/SOURCE_URL/);
    vi.stubEnv("SOURCE_URL", "https://example.org/source");
    const { base, req } = setup();
    for (const path of [base, "/api/config"]) {
      expect(await (await req(path)).json()).toMatchObject({
        sourceUrl: "https://example.org/source",
      });
    }
  } finally {
    vi.unstubAllEnvs();
  }
});
const token = "a".repeat(64),
  other = "b".repeat(64),
  origin = "http://localhost:3000";
const config = {
  name: "Internal",
  title: "Ask us",
  enabled: true,
  articles: ["rules"],
  acknowledged_public: true,
  allowed_origins: ["https://EXAMPLE.org:443"],
};
const call = (name: string, args: unknown) => ({
  type: "function",
  id: randomUUID(),
  function: { name, arguments: JSON.stringify(args) },
});
const answer = (slug = "rules") =>
  call("answer", {
    status: "answered",
    language: "en",
    points: [
      {
        text: "Wear a badge.",
        citations: [{ slug, anchor: "security", quote: "Wear a badge" }],
      },
    ],
  });
const queue: ReturnType<typeof call>[] = [],
  requests: string[] = [];
beforeEach(() => {
  const dir = mkdtempSync("/tmp/widget-");
  queue.length = requests.length = 0;
  vi.stubEnv("UPLOADS_DIR", dir)
    .stubEnv("BASE_URL", origin)
    .stubEnv("LLM_MODEL", "mock")
    .stubEnv("LLM_API_KEY", randomUUID())
    .stubEnv("LLM_BASE_URL", "https://mock.invalid")
    .stubEnv("LLM_SUPPORT_CHECK", "off");
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    requests.push(String(init.body));
    return Response.json({
      choices: [
        {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [queue.shift() ?? answer()],
          },
        },
      ],
      usage: { total_tokens: 12 },
    });
  });
  return () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  };
});
function setup() {
  const db = open(":memory:"),
    admin = localAdmin(db),
    api = core(db),
    h = app(api, { resolve: async () => ({ actor: admin }) });
  for (const p of ["public", "restricted"]) api.createProject(admin, p, p, p);
  const upload = () =>
    api.web.upload(admin, "public", Buffer.from("89504e470d0a1a0a", "hex")).url;
  const image = upload(),
    secret = upload();
  const publish = (slug: string, tags: string[] = ["green"]) =>
    api.publish(
      admin,
      api.draft(admin, {
        slug,
        title: slug,
        tags,
        project: slug.startsWith("private") ? "restricted" : "public",
        body_md: `## Security\nWear a badge. ${slug === "rules" ? `![Badge](${image}) [visible](/a/rules#security) [hidden](/a/internal) \`${secret}\`` : `hidden-${slug} ![Secret](${secret})`}`,
      }).id,
    );
  for (const s of ["rules", "private", "private-two", "internal", "draft"])
    publish(s);
  db.exec("UPDATE articles SET status='draft' WHERE slug='draft'");
  const w = api.widget.save(admin, config),
    base = "/api/w/" + w.public_id;
  const req = async (
    path: string,
    input?: unknown,
    visitor = token,
    headers: Record<string, string> = {},
  ) =>
    h.request(path, {
      method: input === undefined ? "GET" : "POST",
      headers: {
        cookie: "admin",
        origin,
        "X-Widget-Visitor": visitor,
        ...headers,
      },
      body: JSON.stringify(input),
    });
  const ask = async (visitor = token, path = base) => {
    const res = await req(path + "/chat", { question: "badge" }, visitor);
    const text = await res.text();
    expect(res.status, text).toBe(200);
    return JSON.parse(text.split("data: ").at(-1)!);
  };
  const count = (table = "users") =>
    db.prepare(`SELECT count(*) FROM ${table}`).pluck().get();
  return { db, api, admin, req, ask, base, count, w, publish, image, secret };
}
it("evaluates live selection for scope, preview and notice", async () => {
  const { api, req, w, base, admin, db, publish, ask } = setup();
  const selection = {
    tags: ["green"],
    articles: ["private"],
    exclusions: ["internal"],
  };
  const preview = async (s: object) =>
    ((await (await req("/api/widgets/preview", s)).json()) as any[]).map(
      (r) => r.slug,
    );
  expect(await preview(selection)).toEqual(["private", "rules"]);
  expect(
    await preview({ projects: ["restricted"], exclusions: ["private"] }),
  ).toEqual(["private-two"]);
  expect(
    await preview({
      projects: ["public"],
      tags: ["green"],
      articles: ["internal"],
      exclusions: ["internal"],
    }),
  ).toEqual(["rules"]);
  expect(
    (await req("/api/widgets/" + w.id + "/update", { ...config, ...selection }))
      .status,
  ).toBe(200);
  const notice = (project: string, slug: string) =>
    req("/api/widgets/notice", { slug, project, tags: ["green"] }).then((r) =>
      r.json(),
    );
  expect(await notice("restricted", "private-two")).toEqual([]);
  expect(await notice("restricted", "private")).toEqual(["Internal"]);
  expect(await notice("public", "internal")).toEqual([]);
  const status = (s: string) =>
    req(base + "/articles/" + s).then((r) => r.status);
  expect(await status("draft")).toBe(404);
  expect(await status("private-two")).toBe(404);
  publish("new");
  expect(await status("new")).toBe(200);
  api.archive(admin, "new");
  expect(await status("new")).toBe(404);
  await ask();
  const a = api.widget.visitor(w, token)!;
  expect(api.projects(a)).toEqual([]);
  expect(() => api.read(a, "internal")).toThrow();
  expect(
    (await api.search(a, { query: "badge" })).map((x) => x.slug).sort(),
  ).toEqual(["private", "rules"]);
  db.exec(
    "DELETE FROM article_tags WHERE article_id=(SELECT id FROM articles WHERE slug='rules')",
  );
  expect(await status("rules")).toBe(404);
  expect(() => api.read(a, "rules")).toThrow();
});
it("limits article, image and chat fields; rejects attempted cross-scope reads and citations", async () => {
  const { base, req, count, image, secret, api, admin, w, ask } = setup();
  const keys = (x: object, names: string) =>
    expect(Object.keys(x).sort()).toEqual(names.split(" ").sort());
  keys(
    (await (await req(base)).json()) as object,
    "title greeting colour language examples sourceUrl",
  );
  const doc: any = await (await req(base + "/articles/rules")).json();
  keys(doc, "slug title version body_md sections linkable");
  expect(doc.linkable).toEqual(["rules"]);
  expect(doc.body_md).toContain(base + image.slice(4));
  expect((await req(base + image.slice(4))).status).toBe(200);
  expect((await req(base + secret.slice(4))).status).toBe(404);
  expect((await req(base + "/articles/internal")).status).toBe(404);
  expect(count()).toBe(1);
  queue.push(
    call("search", { query: "badge" }),
    call("read_article", { slug: "internal" }),
    answer("internal"),
    answer(),
  );
  const turn = await ask();
  expect(requests.join("")).not.toContain("hidden-internal");
  expect(turn.status).toBe("answered");
  keys(
    turn,
    "id question status points links outdated hidden feedback created_at conversation",
  );
  keys(turn.points[0], "text citations");
  const cite = turn.points[0].citations[0];
  keys(cite, "slug title anchor heading quote version pictures");
  expect(cite.slug).toBe("rules");
  expect(cite.pictures[0].src).toBe(base + image.slice(4));
  keys(cite.pictures[0], "src caption alt anchor slug");
  const history = async () =>
    (
      (await (await req(base + "/chat/" + turn.conversation)).json()) as any[]
    )[0];
  expect(await history()).toEqual(turn);
  api.publish(
    admin,
    api.edit(admin, {
      slug: "rules",
      body_md: "## Security\nWear a badge.",
      base_version: 1,
    }).id,
  );
  expect((await req(base + image.slice(4))).status).toBe(404);
  expect((await history()).points[0].citations[0].pictures).toEqual([]);
  api.widget.save(admin, { ...config, articles: [] }, w.id);
  expect(await history()).toMatchObject({ hidden: true, points: [] });
});
it("isolates visitors, widgets and staff caches, hides accounts and erases data", async () => {
  const { api, admin, req, ask, base, w, db, count } = setup();
  api.widget.save(
    admin,
    { ...config, projects: ["public", "restricted"] },
    w.id,
  );
  const turn = await ask(),
    path = base + "/chat/" + turn.conversation;
  await ask(other);
  expect(requests).toHaveLength(1);
  for (const response of [
    await req(path, undefined, other),
    await req(path + "/delete", {}, other),
    await req(base + "/feedback/" + turn.id, { feedback: "down" }, other),
    await req(
      base + "/chat",
      { conversation: turn.conversation, question: "badge" },
      other,
    ),
  ])
    expect(response.status).toBe(404);
  const second = api.widget.save(admin, {
    ...config,
    projects: ["public", "restricted"],
  });
  await ask(token, "/api/w/" + second.public_id);
  expect(requests).toHaveLength(2);
  expect(api.widget.visitor(w, token)).not.toEqual(
    api.widget.visitor(second, token),
  );
  await api.chat.prepare(admin, { question: "badge" })(
    new AbortController().signal,
    () => {},
  );
  expect(requests).toHaveLength(3);
  const actor = api.widget.visitor(w, token)!,
    id = actor.userId;
  expect(api.web.admin(admin).users).toHaveLength(1);
  expect(() =>
    api.web.updateUser(admin, id, { role: "admin", active: true }),
  ).toThrow();
  expect(() => api.member(admin, "public", id)).toThrow();
  expect(() => api.key(admin, id, "test")).toThrow();
  await expect(api.web.password(admin, id, "password")).rejects.toThrow();
  expect(
    (await req(base + "/feedback/" + turn.id, { feedback: "down" })).status,
  ).toBe(200);
  expect(api.chat.questions(admin, w.id)).toMatchObject([
    { widget: "Internal" },
  ]);
  expect(api.chat.questions(admin, "staff")).toEqual([]);
  expect(api.chat.statistics(admin, { source: "staff" }).questions).toBe(1);
  expect(api.chat.statistics(admin, { source: String(w.id) }).questions).toBe(
    2,
  );
  expect(api.chat.statistics(admin).questions).toBe(4);
  db.prepare(
    `INSERT INTO reports(chat_id,user_id,reason,note,snapshot) VALUES(?,?,'other','','{}')`,
  ).run(turn.id, id);
  db.prepare(
    `INSERT INTO chat_images(id,user_id,chat_id,mime) VALUES(?,?,?,'image/png')`,
  ).run(randomUUID(), id, turn.id);
  db.prepare(
    "INSERT INTO chat_summaries(conversation,user_id,covered,newest,summary,before,after,tokens) VALUES(?,?,1,1,'x',1,1,1)",
  ).run(turn.conversation, id);
  expect((await req("/api/widgets/" + w.id + "/delete", {})).status).toBe(200);
  expect(count("chat_logs")).toBe(2);
  expect(count("chat_summaries")).toBe(0);
  expect(count("reports")).toBe(0);
  expect(count("chat_images")).toBe(0);
  expect(count()).toBe(2);
  expect((await req(base)).status).toBe(404);
});
it("validates origins, headers, confirmation, disabled, request size and anonymous identity", async () => {
  const { api, admin, req, w, base, count } = setup();
  for (const s of [
    "https://*.org",
    "http://example.org",
    "https://one/a",
    "https://one;",
    "https://user@one",
    "https://one ",
    "https://one?x",
  ])
    expect(
      (await req("/api/widgets", { ...config, allowed_origins: [s] })).status,
    ).toBe(400);
  expect(
    (await req("/api/widgets", { ...config, acknowledged_public: false }))
      .status,
  ).toBe(400);
  const page = await req("/w/" + w.public_id);
  expect(page.headers.get("content-security-policy")).toContain(
    "frame-ancestors 'self' https://example.org;",
  );
  expect(page.headers.get("referrer-policy")).toBe("no-referrer");
  expect((await req(base)).headers.get("content-security-policy")).toContain(
    "frame-ancestors 'none'",
  );
  for (const t of ["", token.toUpperCase(), token + "0"])
    expect((await req(base + "/chat", { question: "x" }, t)).status).toBe(400);
  for (const input of [{ question: "" }, { question: "x", images: [] }])
    expect((await req(base + "/chat", input)).status).toBe(400);
  expect(
    (await req(base + "/chat", { question: "x".repeat(18000) })).status,
  ).toBe(413);
  expect(
    (
      await req(base + "/chat", { question: "ok" }, token, {
        origin: "https://example.org",
      })
    ).status,
  ).toBe(403);
  expect(count()).toBe(1);
  api.widget.save(admin, { ...config, enabled: false }, w.id);
  for (const p of [
    base,
    base + "/articles/rules",
    base + "/chat",
    "/w/" + w.public_id,
  ])
    expect((await req(p)).status).toBe(404);
});
it("keeps staff and visitor pools separate, enforces minute, IPv6 prefix and daily quotas before insert", async () => {
  const { api, admin, req, base, w, count, ask, db } = setup();
  const question = { question: "badge" };
  const prepare = (i: number) =>
    api.chat.prepareWidget(
      w.public_id,
      i.toString(16).padStart(64, "0"),
      "2001:db8::1",
      question,
    );
  const jobs = [1, 2, 3, 4].map(prepare);
  expect(() => prepare(1)).toThrow("visitor_busy");
  expect(() => prepare(5)).toThrow("widget_busy");
  expect(count()).toBe(5);
  const staff = Array.from({ length: 8 }, (_, i) =>
    api.chat.prepare(
      {
        userId: api.createUser(admin, `s${i}@example.com`, "Staff", "viewer"),
        role: "viewer",
      },
      question,
    ),
  );
  expect(() => api.chat.prepare(admin, question)).toThrow("Chat busy");
  vi.stubEnv("LLM_MODEL", "");
  const run = (job: (typeof jobs)[number] | (typeof staff)[number]) =>
    job(new AbortController().signal, () => {});
  await run(jobs.shift()!);
  await run(prepare(5));
  for (const job of [...jobs, ...staff]) await run(job);
  for (let i = 0; i < 5; i++) await ask();
  expect(await (await req(base + "/chat", question)).json()).toEqual({
    error: "visitor_limit",
  });
  for (let i = 6; i <= 60; i++) await run(prepare(i));
  const before = count();
  expect(
    await (
      await req(base + "/chat", question, other, {
        "cf-connecting-ip": "2001:db8::ffff",
        "x-forwarded-for": "127.0.0.1",
      })
    ).json(),
  ).toEqual({ error: "ip_limit" });
  api.widget.save(admin, { ...config, daily_limit: 65 }, w.id);
  expect(await (await req(base + "/chat", question, other)).json()).toEqual({
    error: "daily_limit",
  });
  expect(count()).toBe(before);
  db.exec("UPDATE users SET created_at=datetime('now','-2 days')");
  api.chat.cleanup();
  expect(count()).toBe(9);
});
it("keeps the daily counter after deletion and rejects non-session management", async () => {
  const { api, admin, w, req, base, ask } = setup();
  const real = app(api, await api.web.auth());
  expect(
    (await real.request("/api/widgets", { method: "POST", body: "{}" })).status,
  ).toBe(403);
  const key = api.key(admin, admin.userId, "admin");
  expect(
    (
      await real.request("/api/widgets", {
        headers: { Authorization: "Bearer " + key.key },
      })
    ).status,
  ).toBe(403);
  api.widget.save(admin, { ...config, daily_limit: 1 }, w.id);
  const turn = await ask();
  expect(
    (await req(base + "/chat/" + turn.conversation + "/delete", {})).status,
  ).toBe(200);
  expect(
    await (await req(base + "/chat", { question: "badge" })).json(),
  ).toEqual({ error: "daily_limit" });
});
it("upgrades v11 without changing staff", () => {
  const path = process.env.UPLOADS_DIR + "/db";
  let db = open(path);
  localAdmin(db);
  db.exec(
    `DROP INDEX visitor_identity;DROP INDEX widget_visitors;ALTER TABLE users DROP COLUMN visitor_hash;ALTER TABLE users DROP COLUMN widget_id;DROP TABLE widget_projects;DROP TABLE widget_tags;DROP TABLE widget_articles;DROP TABLE widget_exclusions;DROP TABLE widget_usage;DROP TABLE widgets;PRAGMA user_version=11`,
  );
  db.close();
  db = open(path);
  expect(db.pragma("user_version", { simple: true })).toBe(12);
  expect(
    db.prepare("SELECT name,widget_id,visitor_hash FROM users").get(),
  ).toEqual({ name: "Local CLI", widget_id: null, visitor_hash: null });
  db.close();
});
