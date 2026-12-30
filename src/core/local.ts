import { readFileSync, readdirSync } from "node:fs";
import { join, basename } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import type Database from "better-sqlite3";
import { core, type Actor } from "./index.js";
export function localAdmin(db: Database.Database): Actor {
  db.exec(
    `INSERT OR IGNORE INTO users(email,name,role) VALUES('local@localhost.invalid','Local CLI','admin')`,
  );
  const { id } = db
    .prepare(
      "SELECT id FROM users WHERE email='local@localhost.invalid' AND role='admin'",
    )
    .get() as { id: number };
  return { userId: id, role: "admin", via: "cli" };
}
export async function setup(
  db: Database.Database,
  email?: string,
  password?: string,
) {
  const ready =
    !!db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='account'",
      )
      .get() &&
    !!db
      .prepare(
        `SELECT 1 FROM users u JOIN account a ON a.userId=CAST(u.id AS TEXT)
    WHERE u.active=1 AND u.role='admin' AND u.widget_id IS NULL
      AND a.providerId='credential' AND length(a.password)>0`,
      )
      .get();
  if (email === undefined) return { ready };
  if (ready) return { ready, created: false };
  if (
    !z.email().safeParse(email).success ||
    email.toLowerCase() === "local@localhost.invalid"
  )
    throw Error("Invalid or reserved admin email");
  if (!password || password.length < 8 || password.length > 128)
    throw Error("Password must be 8–128 characters");
  const existing = db
    .prepare(
      `SELECT id, active AND role='admin' AND widget_id IS NULL AS eligible FROM users WHERE email=? COLLATE NOCASE`,
    )
    .get(email) as { id: number; eligible: number } | undefined;
  if (existing && !existing.eligible)
    throw Error("That email belongs to a user who is not an active admin");
  const c = core(db);
  await c.web.auth();
  const a = localAdmin(db);
  const id = existing?.id ?? c.createUser(a, email, "Site Admin", "admin");
  if (!db.prepare("SELECT 1 FROM projects").get())
    c.createProject(a, "people", "People", "public");
  await c.web.password(a, id, password);
  return { ready: true, created: true };
}

export function importFolder(db: Database.Database, a: Actor, dir: string) {
  const c = core(db);
  return db.transaction(() =>
    readdirSync(dir)
      .filter((f) => f.endsWith(".md"))
      .sort()
      .map((file) => {
        const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(
          readFileSync(join(dir, file), "utf8"),
        );
        if (!match) throw Error("Missing frontmatter: " + file);
        const p = c.draft(a, {
          ...parse(match[1]),
          slug: basename(file, ".md"),
          body_md: match[2],
          note: "Local import",
        });
        return c.publish(a, p.id).slug;
      }),
  )();
}
