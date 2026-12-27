import type Database from "better-sqlite3";
import { AsyncLocalStorage } from "node:async_hooks";
import { log, userName } from "./activity.js";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { hashPassword } from "better-auth/crypto";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { Fault, type Actor } from "./index.js";
export function imageType(data: Buffer) {
  const sig = data.subarray(0, 12).toString("hex");
  if (sig.startsWith("89504e470d0a1a0a")) return "png";
  if (sig.startsWith("ffd8ff")) return "jpeg";
  if (/^47494638(37|39)61/.test(sig)) return "gif";
  if (/^52494646........57454250/.test(sig)) return "webp";
}
export function webCore(
  db: Database.Database,
  check: (a: Actor, p?: "admin" | "edit") => void,
  scope: (a: Actor) => string,
  project: (a: Actor, s: string) => Record<string, any>,
  widget: ReturnType<typeof import("./widgets.js").widgets>,
) {
  const dir = process.env.UPLOADS_DIR || "uploads";
  function human(a: Actor) {
    check(a);
    if (
      a.apiKeyId !== undefined ||
      db
        .prepare("SELECT 1 FROM users WHERE id=? AND widget_id IS NOT NULL")
        .get(a.userId)
    )
      throw new Fault(403, "Human only");
    return a;
  }
  function editableProject(a: Actor, slug: string) {
    check(human(a), "edit");
    return project(a, slug);
  }
  async function auth() {
    const baseURL = process.env.BASE_URL || "http://localhost:3000";
    const secret =
      process.env.BETTER_AUTH_SECRET ||
      (process.env.NODE_ENV === "production"
        ? ""
        : randomBytes(32).toString("hex"));
    if (secret.length < 32)
      throw Error("Set BETTER_AUTH_SECRET (32+ characters)");
    const config = {
      database: db,
      databaseHooks: {
        session: {
          create: {
            before: async (s: { userId: string }) =>
              db
                .prepare(
                  "SELECT 1 FROM users WHERE id=? AND active=1 AND widget_id IS NULL",
                )
                .get(Number(s.userId))
                ? undefined
                : (false as const),
          },
        },
      },
      baseURL,
      secret,
      emailAndPassword: { enabled: true, disableSignUp: true },
      advanced: {
        ipAddress: {
          ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"],
        },
        useSecureCookies: baseURL.startsWith("https:"),
        defaultCookieAttributes: { httpOnly: true, sameSite: "lax" as const },
      },
      rateLimit: {
        enabled: true,
        window: 60,
        max: 60,
        customRules: { "/sign-in/email": { window: 60, max: 12 } },
      },
    };
    await (await getMigrations(config)).runMigrations();
    const service = betterAuth(config);
    // Better Auth writes asynchronously. Audit the actual SQLite mutations atomically,
    // distinguishing explicit sign-outs from administrative session invalidation.
    const authPath = new AsyncLocalStorage<string>();
    db.function("auth_path", () => authPath.getStore() ?? "");
    for (const [event, action, ref] of [
      [
        "INSERT ON session WHEN auth_path()='/api/auth/sign-in/email'",
        "signed_in",
        "NEW",
      ],
      [
        "DELETE ON session WHEN auth_path()='/api/auth/sign-out'",
        "signed_out",
        "OLD",
      ],
      [
        "UPDATE OF password ON account WHEN OLD.password IS NOT NEW.password",
        "password_changed",
        "NEW",
      ],
    ]) {
      db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS audit_${action} AFTER ${event} BEGIN
        INSERT INTO activity(user_id,actor,via,action) SELECT id,name,'web','${action}' FROM users WHERE id=${ref}.userId;
      END`);
    }
    let attempts: number[] = [],
      lastLimited = 0;
    return {
      async resolve(req: Request) {
        const bearer = req.headers.get("authorization");
        if (bearer !== null)
          return { key: /^Bearer (\S+)$/i.exec(bearer)?.[1] || "" };
        if (
          req.method !== "GET" &&
          req.headers.get("origin") !== new URL(baseURL).origin
        )
          throw new Fault(403, "Invalid origin");
        const path = new URL(req.url).pathname;
        if (
          req.method === "POST" &&
          [
            "/api/auth/sign-in/email",
            "/api/auth/sign-out",
            "/api/auth/change-password",
          ].includes(path)
        ) {
          if (path.endsWith("/email")) {
            attempts = attempts.filter((t) => Date.now() - t < 60000);
            const limited = attempts.length >= 30;
            if (!limited) attempts.push(Date.now());
            if (limited && Date.now() - lastLimited < 60000)
              return new Response("Too many attempts", { status: 429 });
            const copy = req.clone();
            const response = limited
              ? new Response("Too many attempts", { status: 429 })
              : await authPath.run(path, () => service.handler(req));
            if (
              !response.ok &&
              (response.status !== 429 || Date.now() - lastLimited >= 60000)
            ) {
              if (response.status === 429) lastLimited = Date.now();
              const email = (await copy.json().catch(() => null))?.email;
              const userId =
                typeof email === "string"
                  ? (db
                      .prepare(
                        "SELECT id FROM users WHERE email=? COLLATE NOCASE",
                      )
                      .pluck()
                      .get(email) as number | undefined)
                  : undefined;
              log(
                db,
                userId ? { userId } : null,
                "sign_in_failed",
                "user",
                userId,
                userId ? userName(db, userId) : "unknown account",
                { limited: response.status === 429 },
              );
            }
            return response;
          }
          return authPath.run(path, () => service.handler(req));
        }
        const session = await service.api.getSession({ headers: req.headers });
        const actor =
          session &&
          (db
            .prepare(
              "SELECT id userId,role FROM users WHERE active=1 AND widget_id IS NULL AND id=?",
            )
            .get(Number(session.user.id)) as Actor | undefined);
        if (!actor) throw new Fault(401, "Sign in required");
        return { actor };
      },
    };
  }
  return {
    auth,
    human,
    updateUser(a: Actor, id: number, input: unknown) {
      const { role, active } = z
        .object({
          role: z.enum(["viewer", "editor", "admin"]),
          active: z.boolean(),
        })
        .parse(input);
      db.transaction(() => {
        check(human(a), "admin");
        const old = db
          .prepare("SELECT name,role,active FROM users WHERE id=?")
          .get(id) as { name: string; role: string; active: number };
        if (
          !db
            .prepare(
              "UPDATE users SET role=?,active=? WHERE id=? AND widget_id IS NULL",
            )
            .run(role, +active, id).changes
        )
          throw new Fault(404, "Not found");
        if (
          !db
            .prepare("SELECT 1 FROM users WHERE active=1 AND role='admin'")
            .get()
        )
          throw new Fault(409, "Keep one active admin");
        if (old.role !== role)
          log(db, a, "role_changed", "user", id, old.name, {
            from: old.role,
            to: role,
          });
        if (old.active !== +active)
          log(db, a, active ? "enabled" : "disabled", "user", id, old.name);
        if (!active) {
          db.prepare("DELETE FROM session WHERE userId=?").run(String(id));
          const keys = db
            .prepare(
              "UPDATE api_keys SET revoked_at=CURRENT_TIMESTAMP WHERE user_id=? AND revoked_at IS NULL RETURNING id,name",
            )
            .all(id) as { id: number; name: string }[];
          for (const key of keys)
            log(db, a, "key_revoked", "key", key.id, key.name, {
              user: id,
              name: old.name,
              automatic: true,
            });
        }
      }).immediate();
    },
    admin(a: Actor) {
      check(a, "admin");
      return {
        users: db
          .prepare(
            "SELECT id,email,name,role,created_at,active FROM users WHERE widget_id IS NULL",
          )
          .all(),
        keys: db
          .prepare("SELECT id,user_id,name,prefix,revoked_at FROM api_keys")
          .all(),
        members: db.prepare("SELECT * FROM project_members").all(),
      };
    },
    remove(a: Actor, slug: string, user: number) {
      check(a, "admin");
      db.transaction(() => {
        const p = project(a, slug);
        if (
          !db
            .prepare("SELECT 1 FROM users WHERE id=? AND widget_id IS NULL")
            .get(user)
        )
          throw new Fault(404, "Not found");
        if (
          db
            .prepare(
              "DELETE FROM project_members WHERE project_id=? AND user_id=?",
            )
            .run(p.id, user).changes
        )
          log(db, a, "member_removed", "project", p.id, p.name, {
            user,
            name: userName(db, user),
          });
      }).immediate();
    },
    async password(a: Actor, id: number, password: string) {
      check(a, "admin");
      const hash = await hashPassword(
        z.string().min(8).max(128).parse(password),
      );
      db.transaction(() => {
        check(a, "admin");
        const u = db
          .prepare(
            "SELECT name,email FROM users WHERE id=? AND widget_id IS NULL",
          )
          .get(id) as { email: string; name: string };
        if (!u) throw new Fault(404, "Not found");
        const uid = String(id),
          now = new Date().toISOString();
        db.prepare(
          "INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES(?,?,?,1,?,?) ON CONFLICT(id) DO UPDATE SET updatedAt=excluded.updatedAt",
        ).run(uid, u.name, u.email.toLowerCase(), now, now);
        db.prepare("DELETE FROM session WHERE userId=?").run(uid);
        db.prepare("DELETE FROM account WHERE userId=?").run(uid);
        db.prepare(
          "INSERT INTO account(id,accountId,userId,providerId,password,createdAt,updatedAt) VALUES(?,?,?,'credential',?,?,?)",
        ).run(randomUUID(), uid, uid, hash, now, now);
        log(db, a, "password_set", "user", id, u.name);
      }).immediate();
    },
    editableProject,
    upload(a: Actor, slug: string, data: Buffer) {
      const p = editableProject(a, slug),
        type = imageType(data);
      if (!type || data.length > 5242880)
        throw new Fault(400, "PNG, JPEG, GIF or WebP up to 5 MiB");
      const name = randomUUID() + "." + type;
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, name), data, { flag: "wx" });
      db.prepare("INSERT INTO uploads VALUES(?,?,?)").run(
        name,
        p.id,
        "image/" + type,
      );
      return { url: "/api/images/" + name };
    },
    widgetImage(id: number, name: string) {
      if (!widget.hasImage(id, "/api/images/" + name))
        throw new Fault(404, "Not found");
      const mime = db
        .prepare("SELECT mime FROM uploads WHERE name=?")
        .pluck()
        .get(name) as string;
      if (!mime) throw new Fault(404, "Not found");
      return { mime, data: readFileSync(join(dir, name)) };
    },
    image(a: Actor, name: string) {
      const row = db
        .prepare(`SELECT mime FROM uploads WHERE name=? AND ${scope(human(a))}`)
        .get(name) as { mime: string };
      if (!row) throw new Fault(404, "Not found");
      return { mime: row.mime, data: readFileSync(join(dir, name)) };
    },
  };
}
