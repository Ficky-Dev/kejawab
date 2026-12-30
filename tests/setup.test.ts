import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { open } from "../src/core/db.js";
import { core } from "../src/core/index.js";
import { localAdmin, setup } from "../src/core/local.js";

vi.stubEnv("BASE_URL", "http://localhost:3000");
let db: ReturnType<typeof open>;
const email = "admin@example.org";
beforeEach(() => {
  db = open(":memory:");
});
afterEach(() => db.close());

test("setup validates before creating any users or projects", async () => {
  await expect(setup(db, "invalid", "password")).rejects.toThrow(/email/);
  for (const pw of ["short", "x".repeat(129)])
    await expect(setup(db, email, pw)).rejects.toThrow(/Password/);
  expect(db.prepare("SELECT * FROM users").all()).toEqual([]);
  expect(db.prepare("SELECT * FROM projects").all()).toEqual([]);
});

test("only a password-enabled admin completes setup, and reruns do nothing", async () => {
  localAdmin(db);
  expect(await setup(db)).toEqual({ ready: false });
  expect(await setup(db, email, "password")).toEqual({
    ready: true,
    created: true,
  });
  expect(await setup(db)).toEqual({ ready: true });
  expect(db.prepare("SELECT slug,name,visibility FROM projects").all()).toEqual(
    [{ slug: "people", name: "People", visibility: "public" }],
  );
  const changes = db.prepare("SELECT total_changes()");
  const before = changes.get();
  expect(await setup(db, "another@example.org", "different")).toEqual({
    ready: true,
    created: false,
  });
  expect(changes.get()).toEqual(before);
});

test("resume reuses an admin and leaves existing projects alone", async () => {
  const a = localAdmin(db),
    c = core(db);
  const id = c.createUser(a, email, "Owner", "admin");
  c.createProject(a, "other", "Other", "restricted");
  await setup(db, email, "password");
  expect(db.prepare("SELECT userId FROM account").get()).toEqual({
    userId: String(id),
  });
  expect(db.prepare("SELECT slug FROM projects").all()).toEqual([
    { slug: "other" },
  ]);
  db.prepare("UPDATE users SET active=0 WHERE id=?").run(id);
  expect(await setup(db)).toEqual({ ready: false });
  await expect(setup(db, email, "password")).rejects.toThrow(
    /not an active admin/,
  );
});
