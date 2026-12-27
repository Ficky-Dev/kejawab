import { it, expect, vi } from "vitest";
import { open } from "../src/core/db.js";
import { core } from "../src/core/index.js";
import { localAdmin } from "../src/core/local.js";
import { app } from "../src/http/index.js";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { Render, tree } from "../ui/shared.js";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
it("renders matching anchors without active HTML or unsafe links", () => {
  const html = renderToStaticMarkup(
    createElement(Render, {
      body: "## Same\n\n## Same\n\n<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n<img onerror=alert(1)>",
    }),
  );
  expect(html).toContain('id="same-1"');
  expect(html).not.toMatch(/<script|<img|javascript:/);
  expect(html).toContain("&lt;img onerror");
  expect(
    renderToStaticMarkup(createElement(Render, { body: "<!-- secret -->" })),
  ).toContain("&lt;!-- secret --&gt;");
  expect(tree("**bold**")).toBe(tree("__bold__"));
  expect(tree("<!-- secret -->")).not.toBe(tree(""));
});
it("lists and closes named reports through the local CLI", () => {
  const dir = mkdtempSync("/tmp/kb-reports-");
  const path = dir + "/db";
  try {
    const db = open(path);
    const admin = localAdmin(db);
    db.prepare(
      `INSERT INTO chat_logs(conversation,user_id,question,status,result,trace)
      VALUES('chat',?,'Where?','error','{"points":[],"links":[]}','{"error":"timeout"}')`,
    ).run(admin.userId);
    core(db).chat.report(admin, 1, { reason: "other" });
    db.close();
    const cli = (...args: string[]) =>
      JSON.parse(
        execFileSync(
          process.execPath,
          ["--import", "tsx", "src/cli.ts", ...args],
          {
            env: { ...process.env, DB_PATH: path, EMBED_BASE_URL: "" },
            encoding: "utf8",
          },
        ),
      );
    expect(cli("reports")[0].snapshot.turns[0].trace.error).toBe("timeout");
    expect(cli("report-close", "1", "fixed", "resolved")).toMatchObject({
      status: "fixed",
    });
    expect(cli("reports")).toEqual([]);
    expect(cli("reports", "all")[0].resolution).toBe("resolved");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 20000);
it("upgrades an existing v3 user without data loss", () => {
  const dir = mkdtempSync("/tmp/kb-v3-"),
    path = dir + "/db";
  let db = open(path);
  const admin = localAdmin(db);
  db.exec(
    "DROP TABLE chat_logs; ALTER TABLE users DROP COLUMN active; PRAGMA user_version=3",
  );
  db.close();
  db = open(path);
  expect(db.pragma("user_version", { simple: true })).toBe(12);
  db.exec("DROP TABLE import_logs; PRAGMA user_version=4");
  db.close();
  db = open(path);
  expect(
    db
      .prepare("SELECT name FROM pragma_table_info('import_logs')")
      .pluck()
      .all(),
  ).toEqual([
    "id",
    "tokens",
    "created_at",
    "model",
    "input_tokens",
    "output_tokens",
  ]);
  expect(
    db.prepare("SELECT active,role FROM users WHERE id=?").get(admin.userId),
  ).toEqual({ active: 1, role: "admin" });
  expect(core(db).chat.list(admin)).toEqual([]);
  db.exec(`DROP INDEX chat_cache; ALTER TABLE chat_logs DROP COLUMN cache_key;
    ALTER TABLE chat_logs DROP COLUMN saved; PRAGMA user_version=5`);
  db.prepare(
    "INSERT INTO chat_logs(conversation,user_id,question,status,result) VALUES('old',?,'badge','answered','{}')",
  ).run(admin.userId);
  db.close();
  db = open(path);
  db.exec(
    "DROP TABLE reports; ALTER TABLE chat_logs DROP COLUMN trace; PRAGMA user_version=6",
  );
  db.close();
  db = open(path);
  expect(db.pragma("user_version", { simple: true })).toBe(12);
  expect(core(db).chat.reports(admin)).toEqual([]);
  expect(db.prepare("SELECT trace FROM chat_logs").get()).toEqual({
    trace: null,
  });
  expect(
    db.prepare("SELECT question,cache_key,saved FROM chat_logs").get(),
  ).toEqual({ question: "badge", cache_key: null, saved: null });
  db.exec("INSERT INTO import_logs(tokens) VALUES(42); PRAGMA user_version=7");
  for (const table of ["chat_logs", "import_logs"])
    for (const column of ["model", "input_tokens", "output_tokens"])
      db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
  db.close();
  db = open(path);
  expect(db.pragma("user_version", { simple: true })).toBe(12);
  db.exec(
    "DROP TRIGGER forget_history; DROP TABLE chat_summaries; PRAGMA user_version=9",
  );
  db.close();
  db = open(path);
  expect(db.pragma("user_version", { simple: true })).toBe(12);
  expect(db.prepare("SELECT * FROM chat_summaries").all()).toEqual([]);
  const empty = { model: null, input_tokens: null, output_tokens: null };
  expect(db.prepare("SELECT * FROM chat_logs").get()).toMatchObject({
    question: "badge",
    ...empty,
  });
  expect(db.prepare("SELECT * FROM import_logs").get()).toMatchObject({
    tokens: 42,
    ...empty,
  });
  db.close();
  rmSync(dir, { recursive: true });
});
it("migrates v2 and enforces human session boundaries", async () => {
  const dir = mkdtempSync("/tmp/web-test-");
  vi.stubEnv("UPLOADS_DIR", dir);
  vi.stubEnv("BASE_URL", "http://localhost:3000");
  const path = dir + "/db";
  let db = open(path);
  const a = localAdmin(db);
  db.exec("DROP TABLE uploads; PRAGMA user_version=2");
  db.close();
  db = open(path);
  expect(db.pragma("user_version", { simple: true })).toBe(12);
  db.exec(
    "DROP TABLE chat_images; DROP TABLE discarded_images; PRAGMA user_version=10",
  );
  db.close();
  db = open(path);
  expect(db.prepare("SELECT * FROM chat_images").all()).toEqual([]);
  const c = core(db),
    h = app(c, await c.web.auth()),
    key = c.key(a, a.userId, "test").key;
  await c.web.password(a, a.userId, "test-only-pass");
  const origin = "http://localhost:3000",
    headers = { origin, "content-type": "application/json" },
    login = await h.request("/api/auth/sign-in/email", {
      method: "POST",
      headers,
      body: JSON.stringify({
        email: "local@localhost.invalid",
        password: "test-only-pass",
      }),
    });
  expect(login.status).toBe(200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  expect(login.headers.get("set-cookie")).toMatch(/HttpOnly/i);
  const post = (action: string, extra: Record<string, string>) =>
    h.request("/api/web/" + action, {
      method: "POST",
      headers: { ...headers, cookie, ...extra },
      body: '{"id":1}',
    });
  expect(
    (await post("publish", { origin: "https://bad.invalid" })).status,
  ).toBe(403);
  for (const action of [
    "publish",
    "reject",
    "archive",
    "user",
    "password",
    "project",
    "member",
    "key",
  ])
    expect(
      (await post(action, { authorization: "Bearer " + key })).status,
    ).toBe(403);
  for (const [method, path] of [
    ["POST", "report/1"],
    ["GET", "reports"],
    ["GET", "reports/1"],
    ["POST", "reports/1"],
  ]) {
    expect(
      (
        await h.request("/api/" + path, {
          method,
          headers: { ...headers, cookie, authorization: "Bearer " + key },
          body: method === "POST" ? "{}" : undefined,
        })
      ).status,
    ).toBe(403);
  }
  c.createProject(a, "secret", "Secret", "restricted");
  expect(() => c.web.upload(a, "secret", Buffer.from("<svg/>"))).toThrow();
  const image = c.web.upload(
    a,
    "secret",
    Buffer.from("89504e470d0a1a0a", "hex"),
  );
  expect((await h.request(image.url, { headers: { cookie } })).status).toBe(
    200,
  );
  const viewer = {
    userId: c.createUser(a, "viewer@example.org", "Viewer", "viewer"),
    role: "viewer" as const,
  };
  expect(() => c.web.image(viewer, image.url.split("/").pop()!)).toThrow(
    "Not found",
  );
  expect(() =>
    c.web.updateUser(a, a.userId, { active: true, role: "viewer" }),
  ).toThrow("Keep one");
  expect(() =>
    c.web.updateUser(a, a.userId, { active: false, role: "admin" }),
  ).toThrow("Keep one");
  c.web.updateUser(a, viewer.userId, { role: "admin", active: true });
  c.web.updateUser(a, a.userId, { role: "admin", active: false });
  expect(() => c.authenticate(key)).toThrow();
  const blocked = await h.request("/api/auth/sign-in/email", {
    method: "POST",
    headers,
    body: JSON.stringify({
      email: "local@localhost.invalid",
      password: "test-only-pass",
    }),
  });
  expect(blocked.ok).toBe(false);
  expect((await h.request("/api/me", { headers: { cookie } })).status).toBe(
    401,
  );
  db.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true });
});
