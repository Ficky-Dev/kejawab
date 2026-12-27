import { test, expect, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { open } from "../src/core/db.js";
import { core } from "../src/core/index.js";
import { localAdmin } from "../src/core/local.js";
import { app } from "../src/http/index.js";
vi.stubEnv("BASE_URL", "http://localhost:3000");
const doc = {
  slug: "visitors",
  title: "Visitor access",
  project: "office",
  body_md: "Secret SOP content",
};
function setup(path = ":memory:") {
  const db = open(path),
    a = localAdmin(db),
    c = core(db);
  c.createProject(a, "office", "Office", "public");
  const list = () => c.activity(a, {}).entries;
  return { db, a, c, list };
}
test("migrates v8, preserves history, backfills known reviews and enforces retention", () => {
  const dir = mkdtempSync("/tmp/kb-activity-"),
    path = dir + "/db";
  try {
    const { db, c, a } = setup(path);
    const writer = {
      userId: c.createUser(a, "sari@example.org", "Sari", "editor"),
      role: "editor",
    } as const;
    c.publish(a, c.draft(writer, doc).id);
    c.reject(
      a,
      c.edit(writer, { slug: doc.slug, base_version: 1, body_md: "Edit" }).id,
    );
    db.exec("DROP TABLE activity;PRAGMA user_version=8");
    db.close();
    const upgraded = open(path);
    expect(upgraded.pragma("user_version", { simple: true })).toBe(12);
    const api = core(upgraded);
    expect(api.read(a, doc.slug).body_md).toBe(doc.body_md);
    expect(api.proposals(a)).toHaveLength(2);
    expect(api.activity(a, {}).entries).toMatchObject([
      { actor: "Local CLI", action: "rejected", via: null },
      {
        actor: "Local CLI",
        action: "published",
        via: null,
        detail: { author: "Sari", version: 1 },
      },
    ]);
    upgraded.exec(
      `INSERT INTO activity(action,created_at) VALUES('signed_out',datetime('now','-91 days')),('signed_in',datetime('now','-89 days')),('archived',datetime('now','-100 days'))`,
    );
    expect(() => upgraded.exec("UPDATE activity SET actor='other'")).toThrow(
      "immutable",
    );
    for (const action of ["signed_in", "archived"])
      expect(() =>
        upgraded.prepare("DELETE FROM activity WHERE action=?").run(action),
      ).toThrow("immutable");
    api.chat.cleanup();
    expect(api.activity(a, {}).entries.map((r) => r.action)).toEqual([
      "archived",
      "signed_in",
      "rejected",
      "published",
    ]);
    upgraded.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("one entry per change with actor and source; failed mutations and no-ops are silent", async () => {
  const { db, a, c, list } = setup();
  await c.web.auth();
  const user = c.createUser(a, "budi@example.org", "Budi", "editor");
  c.member(a, "office", user);
  c.web.remove(a, "office", user);
  c.web.remove(a, "office", user);
  const k = c.key(a, user, "Importer"),
    actor = c.authenticate(k.key);
  c.publish(a, c.draft(actor, doc).id);
  expect(list().slice(0, 2)).toMatchObject([
    {
      action: "published",
      actor: "Local CLI",
      via: "cli",
      detail: { author: "Budi", version: 1, kind: "new" },
    },
    {
      action: "submitted",
      actor: "Budi",
      via: "api_key",
      key_name: "Importer",
    },
  ]);
  c.publish(
    a,
    c.edit(actor, {
      slug: doc.slug,
      base_version: 1,
      body_md: "new",
      note: "Update",
    }).id,
  );
  expect(list()[0].detail).toMatchObject({
    kind: "updated",
    version: 2,
    note: "Update",
  });
  const n = list().length;
  c.restore(a, doc.slug, 1, 2);
  expect(list()).toHaveLength(n + 1);
  expect(list()[0]).toMatchObject({
    action: "restored",
    detail: { restored: 1, version: 3 },
  });
  c.archive(a, doc.slug);
  c.web.updateUser(a, user, { role: "editor", active: true });
  expect(list()).toHaveLength(n + 2);
  c.web.updateUser(a, user, { role: "viewer", active: false });
  expect(list().slice(0, 3)).toMatchObject([
    { action: "key_revoked", detail: { automatic: true } },
    { action: "disabled" },
    { action: "role_changed", detail: { from: "editor", to: "viewer" } },
  ]);
  c.web.updateUser(a, user, { role: "viewer", active: true });
  c.revoke(a, c.key(a, user, "Second").id);
  expect(
    list()
      .reverse()
      .map((r) => r.action),
  ).toEqual([
    "project_created",
    "user_created",
    "member_added",
    "member_removed",
    "key_created",
    "submitted",
    "published",
    "submitted",
    "published",
    "restored",
    "archived",
    "role_changed",
    "disabled",
    "key_revoked",
    "enabled",
    "key_created",
    "key_revoked",
  ]);
  expect(() =>
    db.transaction(() => {
      c.createProject(a, "another", "Another", "public");
      throw Error("rollback");
    })(),
  ).toThrow("rollback");
  expect(list()[0].action).toBe("key_revoked");
  db.exec(
    "CREATE TRIGGER broken BEFORE INSERT ON activity BEGIN SELECT raise(ABORT,'no log'); END",
  );
  expect(() => c.createProject(a, "another", "Another", "public")).toThrow(
    "no log",
  );
  expect(c.projects(a)).toHaveLength(1);
  expect(JSON.stringify(list())).not.toContain(doc.body_md);
  db.close();
});
test("authentication privacy, session-only access, password changes and exports", async () => {
  const { db, a, c, list } = setup();
  const h = app(c, await c.web.auth());
  const email = "user@example.org",
    password = "demo-test-password",
    next = "new-test-password",
    id = c.createUser(a, email, "Sari", "viewer"),
    key = c.key(a, a.userId, "Local").key;
  await c.web.password(a, id, password);
  const headers = {
    origin: "http://localhost:3000",
    "content-type": "application/json",
  };
  const post = (path: string, data: object, cookie = "") =>
    h.request("/api/auth/" + path, {
      method: "POST",
      headers: { ...headers, cookie },
      body: JSON.stringify(data),
    });
  await post("sign-in/email", { email: "typed-secret@example.org", password });
  expect(list()[0]).toMatchObject({
    user_id: null,
    target_label: "unknown account",
    action: "sign_in_failed",
  });
  await post("sign-in/email", { email, password: next });
  expect(list()[0]).toMatchObject({
    user_id: id,
    actor: "Sari",
    action: "sign_in_failed",
  });
  const login = await post("sign-in/email", { email, password }),
    cookie = login.headers.get("set-cookie")!.split(";")[0];
  expect(list()[0]).toMatchObject({
    action: "signed_in",
    actor: "Sari",
    via: "web",
  });
  for (const path of ["/api/activity", "/api/activity.csv"])
    for (const auth of [
      new Headers({ cookie }),
      new Headers({ authorization: "Bearer " + key }),
    ])
      expect((await h.request(path, { headers: auth })).status).toBe(403);
  const changed = await post(
    "change-password",
    { currentPassword: password, newPassword: next, revokeOtherSessions: true },
    cookie,
  );
  expect(changed.status).toBe(200);
  expect(
    list()
      .slice(0, 2)
      .map((r) => r.action),
  ).toEqual(["password_changed", "signed_in"]);
  await post("sign-out", {}, changed.headers.get("set-cookie")!.split(";")[0]);
  expect(list()[0].action).toBe("signed_out");
  const dump = JSON.stringify(db.prepare("SELECT * FROM activity").all());
  for (const secret of [
    key,
    key.slice(0, 11),
    password,
    next,
    "typed-secret",
    email,
    db.prepare("SELECT key_hash FROM api_keys").pluck().get(),
    db.prepare("SELECT password FROM account").pluck().get(),
    cookie.split("=")[1],
  ])
    expect(dump).not.toContain(secret);
  for (let i = 0; i < 35; i++)
    await post("sign-in/email", { email: "bad", password });
  expect(list().filter((r) => r.detail.limited)).toHaveLength(1);
  db.close();
});
test("only report status changes, never reporter or conversation content", () => {
  const { db, a, c, list } = setup();
  const userId = c.createUser(a, "user@example.org", "Reporter", "viewer");
  db.prepare(
    `INSERT INTO chat_logs(conversation,user_id,question,status,result) VALUES('chat',?,'Sensitive question','error','{"points":[],"links":[]}')`,
  ).run(userId);
  c.chat.report({ userId, role: "viewer" }, 1, { reason: "other" });
  expect(list()[0].action).toBe("user_created");
  c.chat.resolveReport(a, 1, {
    status: "fixed",
    resolution: "Sensitive answer",
  });
  c.chat.resolveReport(a, 1, { status: "new" });
  const reports = c.activity(a, { type: "reports" }).entries;
  expect(reports).toMatchObject([
    { action: "report_reopened", actor: "Local CLI" },
    { action: "report_closed", actor: "Local CLI" },
  ]);
  expect(JSON.stringify(reports)).not.toMatch(/Reporter|Sensitive/);
  db.close();
});
test("local dates, filters, stable cursors and safe CSV", () => {
  const { db, a, c } = setup();
  const add = db.prepare(
    "INSERT INTO activity(user_id,created_at,action,target_label) VALUES(?,?,?,?)",
  );
  for (const [i, time] of [
    "2026-05-01 16:59:59",
    "2026-05-01 17:00:00",
    "2026-05-02 16:59:59",
    "2026-05-02 17:00:00",
  ].entries())
    add.run(a.userId, time, "published", "Visit " + i);
  const filters = {
    person: a.userId,
    type: "sops",
    q: "visit",
    from: "2026-05-02",
    to: "2026-05-02",
    offset: 420,
  };
  expect(c.activity(a, filters).entries.map((r) => r.target_label)).toEqual([
    "Visit 2",
    "Visit 1",
  ]);
  expect(c.activity(a, { ...filters, person: 99 }).entries).toHaveLength(0);
  expect(c.activity(a, { ...filters, type: "keys" }).entries).toHaveLength(0);
  expect(() => c.activity(a, { from: "invalid" })).toThrow();
  for (let i = 0; i < 103; i++)
    add.run(1, "2026-05-01", "user_created", "User " + i);
  const first = c.activity(a, {});
  c.createUser(a, "new@example.org", "New", "viewer");
  const second = c.activity(a, { before: first.next }),
    third = c.activity(a, { before: second.next });
  expect(
    [...first.entries, ...second.entries, ...third.entries].map((r) => r.id),
  ).toEqual(Array.from({ length: 108 }, (_, i) => 108 - i));
  expect(third.next).toBeNull();
  for (const prefix of "=+-@\t\r")
    add.run(1, "2026-05-01", "user_created", prefix + 'hello,"world"');
  const csv = c.exportActivity(a, { type: "users" });
  expect(csv.startsWith("\uFEFF")).toBe(true);
  for (const prefix of "=+-@\t\r")
    expect(csv).toContain(`"'${prefix}hello,""world"""`);
  expect(csv).not.toContain("Visit 2");
  expect(c.activity(a, {}).entries[0].action).toBe("exported");
  db.close();
});
