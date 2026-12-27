import type Database from "better-sqlite3";
import { randomUUID, createHash } from "node:crypto";
import { fromMarkdown } from "mdast-util-from-markdown";
import { z } from "zod";
import { Fault, type Actor } from "./index.js";
import { log } from "./activity.js";
import { slug, text, tags } from "./schema.js";
import { pictureIndex, localPicture } from "./pictures.js";

type Row = Record<string, any>;
const fields = {
  projects: "project",
  tags: "tag",
  articles: "slug",
  exclusions: "slug",
} as const;
const keys = Object.keys(fields) as (keyof typeof fields)[];
const selection = z.object({
  projects: z.array(slug).default([]),
  tags: z.array(text).default([]),
  articles: z.array(slug).default([]),
  exclusions: z.array(slug).default([]),
});
const origin = z
  .string()
  .max(512)
  .transform((s, ctx) => {
    const u = URL.parse(s);
    if (
      !u ||
      !/^https?:\/\/[^\s;@/?#\\%]+$/i.test(s) ||
      !/^[\x21-\x7e]+$/.test(s) ||
      u.hostname.includes("*") ||
      (u.protocol === "http:" &&
        !["localhost", "127.0.0.1"].includes(u.hostname))
    ) {
      ctx.addIssue({ code: "custom", message: "Invalid origin" });
      return z.NEVER;
    }
    return u.origin;
  });
const config = selection
  .extend({
    name: text.max(120),
    title: text.max(160),
    greeting: z.string().max(2000).default(""),
    colour: z
      .string()
      .regex(/^#[a-f\d]{6}$/i)
      .default("#2563eb"),
    language: z.enum(["id", "en", "auto"]).default("auto"),
    examples: z.array(text.max(1000)).max(4).default([]),
    allowed_origins: z.array(origin).max(50).default([]),
    daily_limit: z.number().int().positive().default(500),
    enabled: z.boolean().default(false),
    acknowledged_public: z.boolean().optional(),
  })
  .strict();
// d is either a docs row or the editor's hypothetical published article.
function matches(widget?: string) {
  const values = (k: keyof typeof fields) =>
    widget
      ? `SELECT ${fields[k]} FROM widget_${k} WHERE widget_id=${widget}`
      : `SELECT value FROM json_each(@${k})`;
  return `d.status='published' AND coalesce(d.slug,'') NOT IN (${values("exclusions")}) AND
 (d.project IN (${values("projects")}) OR d.slug IN (${values("articles")}) OR
 (p.visibility='public' AND EXISTS (SELECT 1 FROM json_each(d.tags) WHERE value IN (${values("tags")}))))`;
}
const docs = "docs d JOIN projects p ON p.id=d.project_id";
export function widgetScope(id: number) {
  return `slug IN (SELECT d.slug FROM ${docs} WHERE ${matches(String(Number(id)))})`;
}
export function widgetId(db: Database.Database, a: Actor) {
  return db
    .prepare("SELECT widget_id FROM users WHERE id=?")
    .pluck()
    .get(a.userId) as number | null;
}
function missing(): never {
  throw new Fault(404, "Not found");
}
function links(body: string) {
  const out = new Set<string>();
  function visit(node: any) {
    if (node.type === "link" || node.type === "linkReference") {
      const url = node.url ?? definitions.get(node.identifier);
      const m = /^\/a\/([a-z0-9-]+)(?:[#?].*)?$/.exec(url);
      if (m) out.add(m[1]!);
    }
    node.children?.forEach(visit);
  }
  const tree = fromMarkdown(body),
    definitions = new Map<string, string>();
  for (const node of tree.children)
    if (node.type === "definition" && !definitions.has(node.identifier))
      definitions.set(node.identifier, node.url);
  visit(tree);
  return out;
}
export function widgets(
  db: Database.Database,
  check: (a: Actor, p: "admin" | "edit") => void,
  project: (a: Actor, s: string) => Row,
) {
  function authorize(a: Actor, permission: "admin" | "edit" = "admin") {
    check(a, permission);
    if (a.apiKeyId !== undefined) throw new Fault(403, "Human only");
  }
  function get(id: number) {
    const r = db.prepare("SELECT * FROM widgets WHERE id=?").get(id) as Row;
    if (!r) missing();
    for (const k of keys)
      r[k] = db
        .prepare(`SELECT ${fields[k]} FROM widget_${k} WHERE widget_id=?`)
        .pluck()
        .all(id);
    return {
      ...r,
      enabled: !!r.enabled,
      examples: JSON.parse(r.examples),
      allowed_origins: JSON.parse(r.allowed_origins),
    } as Row;
  }
  function live(publicId: string) {
    const r = db
      .prepare(
        "SELECT id,public_id,title,greeting,colour,language,examples,allowed_origins,daily_limit FROM widgets WHERE public_id=? AND enabled=1",
      )
      .get(publicId) as Row;
    if (!r) missing();
    return {
      ...r,
      examples: JSON.parse(r.examples),
      allowed_origins: JSON.parse(r.allowed_origins),
    } as Row;
  }
  function visitor(w: Row, token: string, create = false): Actor | undefined {
    const key = createHash("sha256")
      .update(
        String(w.id) +
          z
            .string()
            .regex(/^[0-9a-f]{64}$/)
            .parse(token),
      )
      .digest("hex");
    if (create)
      db.prepare(
        "INSERT INTO users(role,widget_id,visitor_hash) VALUES('viewer',?,?) ON CONFLICT(visitor_hash) DO NOTHING",
      ).run(w.id, key);
    const userId = db
      .prepare("SELECT id FROM users WHERE widget_id=? AND visitor_hash=?")
      .pluck()
      .get(w.id, key) as number;
    if (userId) return { userId, role: "viewer", expectedWidget: w.id };
  }
  function hasImage(id: number, src: string) {
    if (
      !localPicture(src) ||
      !db
        .prepare("SELECT 1 FROM uploads WHERE name=?")
        .get(src.slice("/api/images/".length))
    )
      return false;
    for (const body of db
      .prepare(
        `SELECT body_md FROM articles WHERE ${widgetScope(id)} AND instr(body_md,?)`,
      )
      .pluck()
      .iterate(src) as Iterable<string>)
      if (pictureIndex(body).pictures.some((p) => p.src === src)) return true;
    return false;
  }
  function rewrite(w: Row, s: string) {
    return s.replaceAll("/api/images/", `/api/w/${w.public_id}/images/`);
  }
  return {
    live,
    visitor,
    hasImage,
    article(w: Row, slug: string) {
      const doc = db
        .prepare(
          `SELECT id,slug,title,version,body_md FROM articles WHERE slug=? AND ${widgetScope(w.id)}`,
        )
        .get(slug) as Row;
      if (!doc) missing();
      const { id, title, version, body_md } = doc;
      const allowed = db.prepare(
        `SELECT 1 FROM articles WHERE slug=? AND ${widgetScope(w.id)}`,
      );
      return {
        slug,
        title,
        version,
        body_md: rewrite(w, body_md),
        sections: db
          .prepare(
            "SELECT anchor,heading,heading_path FROM sections WHERE article_id=? ORDER BY position",
          )
          .all(id),
        linkable: [...links(body_md)].filter((s) => allowed.get(s)),
      };
    },
    turn(w: Row, t: Row) {
      const cite = ({
        slug,
        title,
        anchor,
        heading,
        quote,
        version,
        pictures,
      }: Row) => ({
        slug,
        title,
        anchor,
        heading,
        quote,
        version,
        pictures: pictures
          ?.filter((p: Row) => hasImage(w.id, p.src))
          .map(({ src, caption, alt, anchor, slug }: Row) => ({
            src: rewrite(w, src),
            caption,
            alt,
            anchor,
            slug,
          })),
      });
      const {
        id,
        question,
        status,
        reply,
        points,
        links,
        missing,
        outdated,
        hidden,
        feedback,
        created_at,
        conversation,
      } = t;
      return {
        id,
        question,
        status,
        reply,
        points: points?.map(({ text, citations }: Row) => ({
          text,
          citations: citations.map(cite),
        })),
        links: links?.map(cite),
        missing,
        outdated,
        hidden,
        feedback,
        created_at,
        conversation,
      };
    },
    list(a: Actor) {
      authorize(a);
      return db
        .prepare("SELECT id FROM widgets ORDER BY id")
        .pluck()
        .all()
        .map((id) => get(Number(id)));
    },
    get(a: Actor, id: number) {
      authorize(a);
      return get(id);
    },
    preview(a: Actor, input: unknown) {
      authorize(a);
      const s = selection.parse(input);
      return db
        .prepare(
          `SELECT d.slug,d.title,d.project,p.visibility FROM ${docs} WHERE ${matches()} ORDER BY d.title,d.slug`,
        )
        .all(Object.fromEntries(keys.map((k) => [k, JSON.stringify(s[k])])));
    },
    notice(a: Actor, input: unknown) {
      authorize(a, "edit");
      const x = z
        .object({ project: slug, tags, slug: slug.optional() })
        .parse(input);
      const p = project(a, x.project);
      return db
        .prepare(
          `SELECT w.name FROM widgets w JOIN projects p ON p.id=? CROSS JOIN (SELECT ? slug,? project,? tags,'published' status) d WHERE w.enabled=1 AND ${matches("w.id")} ORDER BY w.id`,
        )
        .pluck()
        .all(p.id, x.slug ?? null, x.project, JSON.stringify(x.tags));
    },
    save(a: Actor, input: unknown, id?: number) {
      authorize(a);
      const x = config.parse(input);
      if (x.enabled && keys.some((k) => x[k].length) && !x.acknowledged_public)
        throw new Fault(400, "Public acknowledgement required");
      return db
        .transaction(() => {
          const args = [
            x.name,
            x.title,
            x.greeting,
            x.colour,
            x.language,
            JSON.stringify(x.examples),
            JSON.stringify([...new Set(x.allowed_origins)]),
            x.daily_limit,
            +x.enabled,
          ];
          if (
            id &&
            !db
              .prepare(
                "UPDATE widgets SET name=?,title=?,greeting=?,colour=?,language=?,examples=?,allowed_origins=?,daily_limit=?,enabled=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
              )
              .run(...args, id).changes
          )
            missing();
          const target =
            id ??
            Number(
              db
                .prepare(
                  "INSERT INTO widgets(name,title,greeting,colour,language,examples,allowed_origins,daily_limit,enabled,public_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
                )
                .run(...args, randomUUID()).lastInsertRowid,
            );
          for (const k of keys) {
            db.prepare(`DELETE FROM widget_${k} WHERE widget_id=?`).run(target);
            const insert = db.prepare(`INSERT INTO widget_${k} VALUES(?,?)`);
            for (const value of new Set(x[k]))
              try {
                insert.run(target, value);
              } catch {
                throw new Fault(400, `Invalid ${k}`);
              }
          }
          log(
            db,
            a,
            id ? "widget_updated" : "widget_created",
            "widget",
            target,
            x.name,
          );
          return get(target);
        })
        .immediate();
    },
    remove(a: Actor, id: number) {
      authorize(a);
      db.transaction(() => {
        const w = get(id);
        for (const table of ["reports", "chat_logs", "chat_summaries"])
          db.prepare(
            `DELETE FROM ${table} WHERE user_id IN (SELECT id FROM users WHERE widget_id=?)`,
          ).run(id);
        db.prepare("DELETE FROM widgets WHERE id=?").run(id);
        log(db, a, "widget_deleted", "widget", id, w.name);
      }).immediate();
    },
  };
}
