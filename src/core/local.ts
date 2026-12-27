import { readFileSync, readdirSync } from "node:fs";
import { join, basename } from "node:path";
import { parse } from "yaml";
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
