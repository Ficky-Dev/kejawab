import type Database from "better-sqlite3";
import { createHash, randomBytes } from "node:crypto";
import { createPatch } from "diff";
import { z } from "zod";
import * as s from "./schema.js";
import { activity, exportActivity, log, userName } from "./activity.js";
export type Actor = {
  via?: "cli";
  // Reject an in-flight visitor if SQLite reused its deleted user id.
  expectedWidget?: number;
  userId: number;
  role: "admin" | "viewer" | "editor";
  apiKeyId?: number;
};
export class Fault extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 409 | 429 | 500,
    msg: string,
  ) {
    super(msg);
  }
}
function fail(status: Fault["status"], msg: string): never {
  throw new Fault(status, msg);
}
const hash = (key: string) => createHash("sha256").update(key).digest("hex");
type Row = Record<string, any>;
const unpack = (r: Row) => ({ ...r, tags: JSON.parse(r.tags) }) as Row;
import { widgets, widgetScope, widgetId } from "./widgets.js";
import { chatCore } from "./chat.js";
import { webCore } from "./web.js";
import { embeddings } from "./embed.js";
export function core(db: Database.Database, embed = embeddings(db)) {
  const all = (sql: string, ...args: unknown[]) =>
    db.prepare(sql).all(...args) as Row[];
  const one = (sql: string, ...args: unknown[]): Row =>
    (db.prepare(sql).get(...args) as Row) || fail(404, "Not found");
  const run = (sql: string, ...args: unknown[]) =>
    Number(db.prepare(sql).run(...args).lastInsertRowid);
  function authenticate(key: string): Actor {
    const [row] = all(
      "SELECT u.id userId,u.role,k.id apiKeyId FROM api_keys k JOIN users u ON u.id=k.user_id WHERE u.widget_id IS NULL AND u.active=1 AND key_hash=? AND revoked_at IS NULL",
      hash(key),
    );
    if (!row) fail(401, "Invalid key");
    run(
      "UPDATE api_keys SET last_used_at=CURRENT_TIMESTAMP WHERE id=?",
      row.apiKeyId,
    );
    return row as Actor;
  }
  function check(
    a: Actor,
    permission: "read" | "edit" | "review" | "admin" = "read",
  ) {
    if (
      (a.expectedWidget !== undefined &&
        widgetId(db, a) !== a.expectedWidget) ||
      !all(
        "SELECT 1 FROM users WHERE active=1 AND id=? AND role=? AND (widget_id IS NULL OR widget_id IN (SELECT id FROM widgets WHERE enabled=1))",
        a.userId,
        a.role,
      ).length
    )
      fail(401, "Invalid user");
    if (a.apiKeyId !== undefined) {
      if (
        !all(
          "SELECT 1 FROM api_keys WHERE id=? AND user_id=? AND revoked_at IS NULL",
          a.apiKeyId,
          a.userId,
        ).length
      )
        fail(401, "Invalid key");
      if (permission === "admin" || permission === "review")
        fail(403, "Human only");
    }
    if (
      (permission === "admin" && a.role !== "admin") ||
      (permission !== "read" && a.role === "viewer")
    )
      fail(403, "Forbidden");
  }
  // Only database-verified numeric user IDs enter this SQL fragment.
  function scope(a: Actor) {
    check(a);
    const widget = widgetId(db, a);
    if (widget != null) return widgetScope(widget);
    return a.role === "admin"
      ? "1"
      : `project_id IN (SELECT id FROM projects WHERE visibility='public' UNION SELECT project_id FROM project_members WHERE user_id=${Number(a.userId)})`;
  }
  const visible = (a: Actor) =>
    `${scope(a)} AND status ${a.role === "viewer" ? "='published'" : a.role === "admin" ? "IS NOT NULL" : "!='archived'"}`;
  function projects(a: Actor) {
    if (widgetId(db, a) != null) return [];
    return all(
      `SELECT * FROM (SELECT *,id project_id FROM projects) WHERE ${scope(a)}`,
    );
  }
  function project(a: Actor, slug: string) {
    return projects(a).find((p) => p.slug === slug) ?? fail(404, "Not found");
  }
  function articles(a: Actor) {
    return all(
      `SELECT id,slug,title,project,status,tags,version,owner,effective_date FROM docs WHERE ${visible(a)}`,
    ).map(unpack);
  }
  function tags(a: Actor) {
    return [...new Set(articles(a).flatMap((r) => r.tags))].sort();
  }
  function read(a: Actor, slug: string): Row {
    const r = one(`SELECT * FROM docs WHERE slug=? AND ${visible(a)}`, slug);
    return {
      ...unpack(r),
      sections: all(
        "SELECT anchor,heading,heading_path FROM sections WHERE article_id=? ORDER BY position",
        r.id,
      ),
    };
  }
  const revisionFields = `r.id,r.version,r.created_at,r.title,r.note,r.api_key_id,r.author_user_id,u.name author,d.slug,d.project`;
  const revisionFrom = `FROM revisions r JOIN docs d ON d.id=r.article_id JOIN users u ON u.id=r.author_user_id`;
  function revisions(a: Actor, slug: string) {
    if (widgetId(db, a) != null) return [];
    one(`SELECT id FROM docs WHERE slug=? AND ${visible(a)}`, slug);
    return all(
      `SELECT ${revisionFields}, (SELECT reviewer.name FROM proposals p JOIN users reviewer ON reviewer.id=p.reviewed_by WHERE p.status='published' AND p.base_version=r.version-1 AND (p.article_id=r.article_id OR (r.version=1 AND p.article_id IS NULL AND json_extract(p.content,'$.slug')=d.slug))) reviewer ${revisionFrom} WHERE d.slug=? AND ${visible(a)} ORDER BY r.version DESC`,
      slug,
    );
  }
  function revision(a: Actor, slug: string, version: number): Row {
    if (widgetId(db, a) != null) fail(404, "Not found");
    const r = one(
      `SELECT r.*,d.slug ${revisionFrom} WHERE d.slug=? AND r.version=? AND ${visible(a)}`,
      slug,
      version,
    );
    return { ...unpack(r), ...JSON.parse(r.metadata) };
  }
  function recent(a: Actor) {
    if (widgetId(db, a) != null) return [];
    return all(
      `SELECT ${revisionFields} ${revisionFrom} WHERE d.status='published' AND ${scope(a)} ORDER BY r.created_at DESC,r.id DESC LIMIT 50`,
    );
  }
  function restore(a: Actor, slug: string, version: number, base: number) {
    check(a, "review");
    return db
      .transaction(() => {
        const current = read(a, slug);
        if (current.status !== "published" || current.version !== base)
          fail(409, "Stale base_version");
        const { title, body_md, tags, owner, effective_date } = revision(
          a,
          slug,
          version,
        );
        const doc = {
          slug,
          project: current.project,
          title,
          body_md,
          tags,
          owner,
          effective_date,
        };
        if (
          Object.entries(doc).every(([k, v]) =>
            k === "tags"
              ? JSON.stringify([...new Set(tags)].sort()) ===
                JSON.stringify([...current.tags].sort())
              : v === (current[k] ?? undefined),
          )
        )
          fail(409, "Nothing to restore");
        return publish(
          a,
          submit(a, doc, `Restored version ${version}`, current, true).id,
          version,
        );
      })
      .immediate();
  }
  async function search(
    a: Actor,
    input: z.input<typeof s.search>,
    keywordOnly = false,
  ) {
    const { query, project, tags, limit } = s.search.parse(input);
    check(a);
    const terms = [...new Set(query.match(/[\p{L}\p{N}]+/gu))]
      .slice(0, 32)
      .map((t) => `"${t.slice(0, 100)}"*`);
    if (!terms.length) return [];
    let vector: Buffer | undefined;
    if (embed && !keywordOnly)
      try {
        vector = await embed.query(query);
      } catch (e) {
        console.warn("Using keyword search", e);
      }
    return db.transaction(() => {
      const fields = `s.id sid,d.id article_id,d.slug,d.title,d.project,d.tags,s.heading_path,s.anchor`,
        filter = `${scope(a)} AND d.status='published' AND (? IS NULL OR d.project=?) AND NOT EXISTS(SELECT 1 FROM json_each(?) wanted WHERE wanted.value NOT IN (SELECT value FROM json_each(d.tags)))`,
        args = [project ?? null, project ?? null, JSON.stringify(tags)],
        depth = vector ? Math.max(50, limit) : limit;
      const keyword = (or: boolean) =>
        all(
          `SELECT ${fields},snippet(sections_fts,2,'','','…',24) snippet FROM sections_fts f JOIN sections s ON s.id=f.rowid JOIN docs d ON d.id=s.article_id WHERE sections_fts MATCH ? AND ${filter} ${or && vector ? `AND NOT EXISTS(SELECT 1 FROM chunks LEFT JOIN vectors USING(key) WHERE section_id=s.id AND config=? GROUP BY section_id HAVING count(*)=count(embedding))` : ""} ORDER BY bm25(sections_fts,10,5,1),f.rowid LIMIT ?`,
          terms.join(or ? " OR " : " AND "),
          ...args,
          ...(or && vector ? [embed!.config] : []),
          depth,
        );
      const hits = new Map<number, Row>(),
        scores = new Map<number, number>();
      function add(rows: Row[], offset = 0) {
        rows.forEach(({ sid, ...r }, i) => {
          if (offset && hits.has(sid)) return;
          if (!hits.has(sid))
            hits.set(sid, { ...unpack(r), url: `/a/${r.slug}#${r.anchor}` });
          scores.set(sid, (scores.get(sid) ?? 0) + 1 / (61 + offset + i));
        });
      }
      const strict = keyword(false);
      add(strict);
      if (strict.length < depth && terms.length > 1)
        add(keyword(true), strict.length);
      if (vector)
        add(
          all(
            `SELECT ${fields},substr(s.body_md,1,200) snippet FROM sections s JOIN docs d ON d.id=s.article_id JOIN chunks c ON c.section_id=s.id JOIN vectors v USING(key) WHERE ${filter} AND c.config=? GROUP BY s.id ORDER BY min(vec_distance_cosine(v.embedding,?)),s.id LIMIT ?`,
            ...args,
            embed!.config,
            vector,
            depth,
          ),
        );
      return [...hits.keys()]
        .sort((x, y) => scores.get(y)! - scores.get(x)!)
        .slice(0, limit)
        .map((id) => hits.get(id)!);
    })();
  }
  function index(a: Actor, id: number) {
    check(a, "review");
    const r = one(`SELECT * FROM docs WHERE id=? AND ${scope(a)}`, id);
    run(
      "DELETE FROM sections_fts WHERE rowid IN (SELECT id FROM sections WHERE article_id=?)",
      id,
    );
    run("DELETE FROM sections WHERE article_id=?", id);
    if (r.status === "published")
      s.sections(r.body_md).forEach((section, i) => {
        const key = run(
          "INSERT INTO sections(article_id,anchor,heading,heading_path,position,body_md) VALUES(?,?,?,?,?,?)",
          id,
          section.anchor,
          section.heading,
          section.heading_path,
          i,
          section.body_md,
        );
        run(
          "INSERT INTO sections_fts(rowid,title,heading_path,body) VALUES(?,?,?,?)",
          key,
          r.title,
          section.heading_path,
          section.body_md,
        );
      });
  }
  function archive(a: Actor, slug: string) {
    check(a, "admin");
    db.transaction(() => {
      const article = read(a, slug);
      run(
        "UPDATE articles SET status='archived',updated_at=CURRENT_TIMESTAMP WHERE id=?",
        article.id,
      );
      index(a, article.id);
      if (article.status !== "archived")
        log(db, a, "archived", "sop", article.id, article.title, { slug });
    }).immediate();
  }
  function rebuild(a: Actor) {
    check(a, "admin");
    db.transaction(() => {
      run("DELETE FROM sections_fts");
      for (const r of articles(a)) index(a, r.id);
    })();
  }
  function proposals(a: Actor) {
    check(a, "edit");
    return all(
      `SELECT id,article_id,base_version,api_key_id,(SELECT name FROM users WHERE id=author_user_id) author,json_extract(content,'$.title') title,note,status FROM proposals WHERE ${scope(a)} ORDER BY id DESC`,
    );
  }
  function proposal(a: Actor, id: number): Row {
    check(a, "edit");
    const r = one(`SELECT * FROM proposals WHERE id=? AND ${scope(a)}`, id),
      content = s.doc.parse(JSON.parse(r.content));
    const before = r.article_id ? read(a, content.slug).body_md : "";
    return {
      ...r,
      content,
      diff: createPatch(content.slug, before, content.body_md),
    };
  }
  function submit(
    a: Actor,
    raw: unknown,
    note: string,
    current?: Row,
    restoring = false,
  ) {
    check(a, "edit");
    const d = s.doc.parse(raw),
      p = project(a, d.project);
    if (
      !current &&
      all(`SELECT 1 FROM articles WHERE slug=? AND ${visible(a)}`, d.slug)
        .length
    )
      fail(409, "Slug unavailable");
    return db
      .transaction(() => {
        const result = proposal(
          a,
          run(
            "INSERT INTO proposals(article_id,project_id,base_version,content,note,author_user_id,api_key_id) VALUES(?,?,?,?,?,?,?)",
            current?.id ?? null,
            p.id,
            current?.version ?? 0,
            JSON.stringify(d),
            note,
            a.userId,
            a.apiKeyId ?? null,
          ),
        );
        if (!restoring)
          log(db, a, "submitted", "proposal", result.id, d.title, {
            slug: current?.slug,
          });
        return result;
      })
      .immediate();
  }
  function draft(a: Actor, input: z.input<typeof s.draft>) {
    const { note, ...d } = s.draft.parse(input);
    return submit(a, d, note);
  }
  function edit(a: Actor, input: z.input<typeof s.edit>) {
    check(a, "edit");
    const x = s.edit.parse(input),
      r = read(a, x.slug);
    if (r.version !== x.base_version) fail(409, "Stale base_version");
    let body: string = x.body_md ?? r.body_md;
    for (const { find, replace } of x.edits ?? []) {
      const i = body.indexOf(find);
      if (i < 0) fail(400, "Text not found");
      if (i !== body.lastIndexOf(find)) fail(400, "Multiple matches");
      body = body.slice(0, i) + replace + body.slice(i + find.length);
    }
    return submit(
      a,
      {
        slug: r.slug,
        title: r.title,
        body_md: body,
        project: r.project,
        tags: r.tags,
        owner: r.owner ?? undefined,
        effective_date: r.effective_date ?? undefined,
      },
      x.note,
      r,
    );
  }
  function review(a: Actor, id: number, status: "published" | "rejected") {
    check(a, "review");
    const r = proposal(a, id);
    if (r.status !== "pending") fail(409, "Already reviewed");
    run(
      "UPDATE proposals SET status=?,reviewed_by=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=?",
      status,
      a.userId,
      id,
    );
    return r;
  }
  function reject(a: Actor, id: number) {
    db.transaction(() => {
      const r = review(a, id, "rejected");
      log(db, a, "rejected", "proposal", id, r.content.title, {
        slug: r.article_id ? r.content.slug : undefined,
      });
    }).immediate();
  }
  function publish(a: Actor, id: number, restored?: number) {
    return db
      .transaction(() => {
        const r = review(a, id, "published"),
          d = s.doc.parse(r.content),
          v = r.base_version + 1;
        let article = r.article_id;
        if (article) {
          const old = read(a, d.slug);
          if (old.version !== r.base_version || old.status === "archived")
            fail(409, "Stale base_version");
          run(
            "UPDATE articles SET title=?,body_md=?,owner=?,effective_date=?,version=?,status='published',updated_at=CURRENT_TIMESTAMP WHERE id=?",
            d.title,
            d.body_md,
            d.owner ?? null,
            d.effective_date ?? null,
            v,
            article,
          );
        } else {
          if (all("SELECT 1 FROM articles WHERE slug=?", d.slug).length)
            fail(409, "Slug unavailable");
          article = run(
            "INSERT INTO articles(project_id,slug,title,body_md,owner,effective_date,status,version) VALUES(?,?,?,?,?,?,'published',1)",
            r.project_id,
            d.slug,
            d.title,
            d.body_md,
            d.owner ?? null,
            d.effective_date ?? null,
          );
        }
        run("DELETE FROM article_tags WHERE article_id=?", article);
        for (const tag of new Set(d.tags)) {
          run("INSERT OR IGNORE INTO tags(name) VALUES(?)", tag);
          run(
            "INSERT INTO article_tags SELECT ?,id FROM tags WHERE name=?",
            article,
            tag,
          );
        }
        run(
          "INSERT INTO revisions(article_id,version,title,body_md,tags,metadata,author_user_id,api_key_id,note) VALUES(?,?,?,?,?,?,?,?,?)",
          article,
          v,
          d.title,
          d.body_md,
          JSON.stringify(d.tags),
          JSON.stringify({
            project: d.project,
            owner: d.owner,
            effective_date: d.effective_date,
          }),
          r.author_user_id,
          r.api_key_id,
          r.note,
        );
        index(a, article);
        log(
          db,
          a,
          restored ? "restored" : "published",
          "sop",
          article,
          d.title,
          {
            slug: d.slug,
            version: v,
            kind: v === 1 ? "new" : "updated",
            note: r.note,
            authorId: r.author_user_id,
            author: userName(db, r.author_user_id),
            restored,
          },
        );
        return read(a, d.slug);
      })
      .immediate();
  }
  const widget = widgets(db, check, project);
  return {
    widget,
    authenticate,
    activity(a: Actor, input: unknown) {
      check(a, "admin");
      return activity(db, input);
    },
    exportActivity(a: Actor, input: unknown) {
      check(a, "admin");
      return exportActivity(db, a, input);
    },
    web: webCore(db, check, scope, project, widget),
    chat: chatCore(db, check, scope, { read, search }, widget),
    propose(a: Actor, input: unknown, base: number, note: string) {
      check(a, "edit");
      const d = s.doc.parse(input),
        old = read(a, d.slug);
      if (old.project !== d.project) fail(400, "Cannot move projects");
      if (old.version !== base) fail(409, "Stale base_version");
      return submit(a, d, note, old);
    },
    projects,
    articles,
    tags,
    read,
    revisions,
    revision,
    restore,
    recent,
    search,
    rebuild,
    archive,
    proposals,
    proposal,
    draft,
    edit,
    publish,
    reject,
    createUser(a: Actor, email: string, name: string, role: string) {
      check(a, "admin");
      return db
        .transaction(() => {
          const id = run(
            "INSERT INTO users(email,name,role) VALUES(?,?,?)",
            z.email().parse(email),
            s.text.parse(name),
            z.enum(["admin", "editor", "viewer"]).parse(role),
          );
          log(db, a, "user_created", "user", id, userName(db, id), { role });
          return id;
        })
        .immediate();
    },
    createProject(
      a: Actor,
      slug: string,
      name: string,
      visibility: string,
      description = "",
    ) {
      check(a, "admin");
      return db
        .transaction(() => {
          const id = run(
            "INSERT INTO projects(slug,name,visibility,description) VALUES(?,?,?,?)",
            s.slug.parse(slug),
            s.text.parse(name),
            z.enum(["public", "restricted"]).parse(visibility),
            description,
          );
          log(db, a, "project_created", "project", id, name.trim(), {
            visibility,
          });
          return id;
        })
        .immediate();
    },
    member(a: Actor, slug: string, user: number) {
      check(a, "admin");
      db.transaction(() => {
        const p = project(a, slug);
        one("SELECT 1 FROM users WHERE id=? AND widget_id IS NULL", user);
        run("INSERT INTO project_members VALUES(?,?)", p.id, user);
        log(db, a, "member_added", "project", p.id, p.name, {
          user,
          name: userName(db, user),
        });
      }).immediate();
    },
    key(a: Actor, user: number, name: string) {
      check(a, "admin");
      const key = "kb_" + randomBytes(32).toString("hex");
      return db
        .transaction(() => {
          one("SELECT 1 FROM users WHERE id=? AND widget_id IS NULL", user);
          const id = run(
            "INSERT INTO api_keys(user_id,name,key_hash,prefix) VALUES(?,?,?,?)",
            user,
            s.text.parse(name),
            hash(key),
            key.slice(0, 11),
          );
          log(db, a, "key_created", "key", id, name.trim(), {
            user,
            name: userName(db, user),
          });
          return { id, key };
        })
        .immediate();
    },
    revoke(a: Actor, id: number) {
      check(a, "admin");
      db.transaction(() => {
        const k = one(
          "SELECT name,user_id,revoked_at FROM api_keys WHERE id=?",
          id,
        );
        if (!k.revoked_at) {
          run(
            "UPDATE api_keys SET revoked_at=CURRENT_TIMESTAMP WHERE id=?",
            id,
          );
          log(db, a, "key_revoked", "key", id, k.name, {
            user: k.user_id,
            name: userName(db, k.user_id),
          });
        }
      }).immediate();
    },
  };
}
export type Core = ReturnType<typeof core>;
