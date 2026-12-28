import { streamSSE } from "hono/streaming";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { type Actor, type Core, Fault } from "../core/index.js";
import * as s from "../core/schema.js";
function fault(e: unknown) {
  if (e instanceof Fault) return e;
  if (e instanceof z.ZodError)
    return new Fault(
      400,
      e.issues.map((x) => `${x.path}: ${x.message}`).join("; "),
    );
  console.error(e);
  return new Fault(500, "Internal error");
}
async function mcp(api: Core, a: Actor, request: Request) {
  const server = new McpServer({
    name: "sop",
    title: "Kejawab",
    version: "1.0.0",
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  function tool<T extends z.ZodObject>(
    name: string,
    description: string,
    inputSchema: T,
    fn: (x: z.output<T>) => unknown,
  ) {
    server.registerTool(
      name,
      {
        description:
          description +
          " Try Indonesian and English synonyms for weak results. Read articles before answering, cite URLs and say when no article covers the question.",
        inputSchema: inputSchema as z.ZodObject,
      },
      async (input: unknown) => {
        try {
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(await fn(inputSchema.parse(input))),
              },
            ],
          };
        } catch (e) {
          return {
            isError: true,
            content: [{ type: "text" as const, text: fault(e).message }],
          };
        }
      },
    );
  }
  tool("search", "Find published sections.", s.search, (x) => api.search(a, x));
  tool(
    "read_article",
    "Get Markdown and anchors.",
    z.object({ slug: s.slug }),
    (x) => api.read(a, x.slug),
  );
  tool("list_projects_tags", "Discover filters.", z.object({}), () => ({
    projects: api.projects(a),
    tags: api.tags(a),
  }));
  tool("create_draft", "Propose a new article.", s.draft, (x) =>
    api.draft(a, x),
  );
  tool(
    "propose_edit",
    "Propose full body_md or exact edits against base_version.",
    s.edit,
    (x) => api.edit(a, x),
  );
  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
import { serveStatic } from "@hono/node-server/serve-static";
import { bodyLimit } from "hono/body-limit";
import { convert } from "../core/import.js";
const importing = new Set<number>();
function streamChat(
  c: Context,
  run:
    | ReturnType<Core["chat"]["prepare"]>
    | ReturnType<Core["chat"]["prepareWidget"]>,
) {
  const controller = new AbortController(),
    signal = AbortSignal.any([controller.signal, c.req.raw.signal]);
  return streamSSE(c, async (stream) => {
    stream.onAbort(() => controller.abort());
    const send = (event: string, value: unknown) =>
      stream.writeSSE({ event, data: JSON.stringify(value) });
    const timer = setInterval(() => {
      void stream.write(": keep-alive\n\n").catch(() => controller.abort());
    }, 10000);
    try {
      const result = await run(
        signal,
        (stage, title) => {
          if (!signal.aborted)
            void send("progress", { stage, title }).catch(() =>
              controller.abort(),
            );
        },
        (index, text) => {
          if (!signal.aborted)
            void send("point", { index, text }).catch(() => controller.abort());
        },
      );
      if (!signal.aborted) await send("final", result);
    } catch {
      if (!signal.aborted) await send("final", { status: "error" });
    } finally {
      clearInterval(timer);
    }
  });
}
export function app(api: Core, web?: Awaited<ReturnType<Core["web"]["auth"]>>) {
  const source = new URL(
    process.env.SOURCE_URL || "https://github.com/Ficky-Dev/kejawab",
  );
  if (
    !["http:", "https:"].includes(source.protocol) ||
    source.username ||
    source.password
  )
    throw Error("SOURCE_URL must be an HTTP(S) URL without credentials");
  const sourceUrl = source.href;
  const h = new Hono<{
    Variables: { actor: Actor; ancestors: string; widget: Record<string, any> };
  }>();
  const { widget, chat } = api;
  const body = (c: Context) => c.req.json().catch(() => null);
  const token = (c: Context) => c.req.header("X-Widget-Visitor") ?? "";
  h.onError((e, c) => {
    const f = fault(e);
    return c.json({ error: f.message }, f.status);
  });
  h.notFound((c) => c.json({ error: "Not found" }, 404));
  h.use("*", async (c, next) => {
    await next();
    c.header(
      "Content-Security-Policy",
      `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors ${c.get("ancestors") ?? "'none'"}; form-action 'self'`,
    );
    c.header("X-Content-Type-Options", "nosniff");
    if (c.req.path.startsWith("/w/"))
      c.header("Referrer-Policy", "no-referrer");
    if (c.res.headers.get("Content-Type")?.startsWith("text/event-stream")) {
      c.header("Cache-Control", "private, no-store, no-transform");
      c.header("X-Accel-Buffering", "no");
      return;
    }
    c.header(
      "Cache-Control",
      c.req.path === "/widget.js" && c.res.ok
        ? "public, max-age=300"
        : "private, no-store",
    );
  });
  if (web) {
    h.get("/api/config", (c) => c.json({ sourceUrl }));
    h.get(
      "/widget.js",
      async (c, next) => {
        await next();
        if (c.res.ok)
          c.header("Content-Type", "application/javascript; charset=utf-8");
      },
      serveStatic({ path: "./dist/ui/widget.js" }),
    );
    for (const path of ["/w/:id", "/w/:id/a/:slug"] as const)
      h.get(
        path,
        async (c, next) => {
          let w;
          try {
            w = widget.live(c.req.param("id"));
          } catch (e) {
            if (!(e instanceof Fault) || e.status !== 404) throw e;
            return c.html(
              '<!doctype html><meta name="viewport" content="width=device-width"><title>Kejawab</title><p lang="en">This chat is not available</p><p lang="id">Obrolan ini tidak tersedia</p>',
              404,
            );
          }
          c.set("ancestors", ["'self'", ...w.allowed_origins].join(" "));
          await next();
        },
        serveStatic({ path: "./dist/ui/widget.html" }),
      );
    h.use("/api/w/:id/*", async (c, next) => {
      c.set("widget", widget.live(c.req.param("id")));
      if (
        c.req.method === "POST" &&
        c.req.header("origin") !==
          new URL(process.env.BASE_URL || "http://localhost:3000").origin
      )
        throw new Fault(403, "Invalid origin");
      return bodyLimit({
        maxSize: 16384,
        onError: (c) => c.json({ error: "Payload too large" }, 413),
      })(c, next);
    });
    h.get("/api/w/:id", (c) => {
      const { title, greeting, colour, language, examples } = c.get("widget");
      return c.json({ title, greeting, colour, language, examples, sourceUrl });
    });
    h.get("/api/w/:id/articles/:slug", (c) =>
      c.json(widget.article(c.get("widget"), c.req.param("slug"))),
    );
    h.get("/api/w/:id/images/:name", (c) => {
      const img = api.web.widgetImage(c.get("widget").id, c.req.param("name"));
      return c.body(new Uint8Array(img.data), 200, {
        "Content-Type": img.mime,
      });
    });
    h.get("/api/w/:id/chat", (c) => {
      const a = widget.visitor(c.get("widget"), token(c));
      return c.json(a ? chat.list(a) : []);
    });
    h.get("/api/w/:id/chat/:conversation", (c) => {
      const w = c.get("widget"),
        a = widget.visitor(w, token(c));
      const turns = a ? chat.history(a, c.req.param("conversation")) : [];
      if (!turns.length) throw new Fault(404, "Not found");
      return c.json(turns.map((t) => widget.turn(w, t)));
    });
    h.post("/api/w/:id/chat/:conversation/delete", (c) => {
      const a = widget.visitor(c.get("widget"), token(c)),
        id = c.req.param("conversation");
      if (!a || !chat.list(a).some((t) => t.conversation === id))
        throw new Fault(404, "Not found");
      chat.remove(a, id);
      return c.json({});
    });
    h.post("/api/w/:id/feedback/:turn", async (c) => {
      const input = z
        .strictObject({ feedback: z.enum(["up", "down"]) })
        .parse(await body(c));
      const a = widget.visitor(widget.live(c.req.param("id")), token(c));
      if (!a) throw new Fault(404, "Not found");
      chat.feedback(a, s.id.parse(c.req.param("turn")), input);
      return c.json({});
    });
    h.post("/api/w/:id/chat", async (c) =>
      streamChat(
        c,
        chat.prepareWidget(
          c.req.param("id"),
          token(c),
          c.req.header("cf-connecting-ip") ??
            (c.env as any)?.incoming?.socket?.remoteAddress ??
            "",
          await body(c),
        ),
      ),
    );
    h.all("/api/w/*", (c) => c.json({ error: "Not found" }, 404));
    h.get("/assets/*", serveStatic({ root: "./dist/ui" }));
    h.get("/", serveStatic({ path: "./dist/ui/index.html" }));
    h.get("/a/:slug", serveStatic({ path: "./dist/ui/index.html" }));
  }
  h.use("/api/*", (c, next) =>
    c.req.method === "POST" && c.req.path === "/api/chat-images"
      ? next()
      : bodyLimit({
          maxSize:
            c.req.method === "POST" && /^\/api\/import\/[^/]+$/.test(c.req.path)
              ? 10485760
              : 5242880,
          onError: (c) => c.json({ error: "Payload too large" }, 413),
        })(c, next),
  );
  h.get("/healthz", (c) => c.json({ ok: true }));
  h.use("*", async (c, next) => {
    const identity =
      web && c.req.path.startsWith("/api/")
        ? await web.resolve(c.req.raw)
        : {
            key:
              /^Bearer (\S+)$/i.exec(
                c.req.header("Authorization") || "",
              )?.[1] || "",
          };
    if (identity instanceof Response) return identity;
    c.set("actor", identity.actor ?? api.authenticate(identity.key!));
    await next();
  });
  h.post("/mcp", (c) => mcp(api, c.get("actor"), c.req.raw));
  h.all("/mcp", (c) => c.json({ error: "POST only" }, 405));
  h.get("/api/search", async (c) =>
    c.json(
      await api.search(
        c.get("actor"),
        s.search.parse({ ...c.req.query(), tags: c.req.queries("tags") }),
      ),
    ),
  );
  h.get("/api/changes", (c) => c.json(api.recent(c.get("actor"))));
  h.get("/api/articles/:slug/revisions/:version", (c) =>
    c.json(
      api.revision(
        c.get("actor"),
        s.slug.parse(c.req.param("slug")),
        s.id.parse(c.req.param("version")),
      ),
    ),
  );
  h.post("/api/articles/:slug/revisions/:version/restore", async (c) => {
    const { base_version } = z
      .object({ base_version: s.id })
      .parse(await c.req.json());
    return c.json(
      api.restore(
        c.get("actor"),
        s.slug.parse(c.req.param("slug")),
        s.id.parse(c.req.param("version")),
        base_version,
      ),
    );
  });
  h.get("/api/articles", (c) => c.json(api.articles(c.get("actor"))));
  h.get("/api/articles/:slug", (c) =>
    c.json(api.read(c.get("actor"), s.slug.parse(c.req.param("slug")))),
  );
  h.get("/api/articles/:slug/revisions", (c) =>
    c.json(api.revisions(c.get("actor"), s.slug.parse(c.req.param("slug")))),
  );
  h.get("/api/projects", (c) => c.json(api.projects(c.get("actor"))));
  h.get("/api/tags", (c) => c.json(api.tags(c.get("actor"))));
  h.get("/api/proposals", (c) => c.json(api.proposals(c.get("actor"))));
  h.get("/api/proposals/:id", (c) =>
    c.json(api.proposal(c.get("actor"), s.id.parse(c.req.param("id")))),
  );
  h.post("/api/proposals", async (c) => {
    const body = await c.req.json().catch(() => null);
    return c.json(
      body && Object.hasOwn(body, "base_version")
        ? api.edit(c.get("actor"), s.edit.parse(body))
        : api.draft(c.get("actor"), s.draft.parse(body)),
      201,
    );
  });
  h.get("/api/me", (c) => {
    const actor = c.get("actor");
    const me = api.web.human(actor);
    return c.json(
      actor.role === "admin"
        ? { ...me, reportCount: api.chat.reportCount(actor) }
        : me,
    );
  });
  h.post("/api/report/:id", async (c) =>
    c.json(
      api.chat.report(
        c.get("actor"),
        s.id.parse(c.req.param("id")),
        await c.req.json().catch(() => null),
      ),
    ),
  );
  h.get("/api/reports", (c) => c.json(api.chat.reports(c.get("actor"))));
  h.get("/api/reports/:id", (c) =>
    c.json(
      api.chat.reportDetail(c.get("actor"), s.id.parse(c.req.param("id"))),
    ),
  );
  h.post("/api/reports/:id", async (c) =>
    c.json(
      api.chat.resolveReport(
        c.get("actor"),
        s.id.parse(c.req.param("id")),
        await c.req.json().catch(() => null),
      ),
    ),
  );
  if (web) {
    h.post("/api/import/:project", async (c) => {
      const actor = c.get("actor");
      api.web.editableProject(actor, c.req.param("project"));
      const pdf = Buffer.from(await c.req.arrayBuffer());
      if (!pdf.subarray(0, 5).equals(Buffer.from("%PDF-")))
        return c.json({ error: "Invalid PDF" }, 400);
      if (
        !process.env.LLM_BASE_URL ||
        !process.env.LLM_MODEL ||
        !process.env.LLM_API_KEY
      )
        return c.json({ error: "Missing LLM configuration" }, 503);
      const id = actor.userId;
      if (importing.has(id) || importing.size >= 2)
        return c.json({ error: "Import busy" }, 429);
      const controller = new AbortController(),
        signal = AbortSignal.any([controller.signal, c.req.raw.signal]);
      importing.add(id);
      return streamSSE(c, async (stream) => {
        stream.onAbort(() => controller.abort());
        const send = (event: string, value: unknown) =>
          stream
            .writeSSE({ event, data: JSON.stringify(value) })
            .catch(() => controller.abort());
        let stage = "converting";
        const progress = (next: string) => {
          stage = next;
          void send("progress", { stage });
        };
        const timer = setInterval(() => progress(stage), 15000);
        const result = await convert(pdf, progress, signal, chat.recordImport)
          .catch(() => ({ error: "import_failed" }))
          .finally(() => {
            clearInterval(timer);
            importing.delete(id);
          });
        if (!signal.aborted) await send("final", result);
      });
    });
    h.get("/api/widgets", (c) => c.json(widget.list(c.get("actor"))));
    h.get("/api/widgets/:id", (c) =>
      c.json(widget.get(c.get("actor"), s.id.parse(c.req.param("id")))),
    );
    h.post("/api/widgets", async (c) =>
      c.json(widget.save(c.get("actor"), await body(c)), 201),
    );
    h.post("/api/widgets/:id/update", async (c) =>
      c.json(
        widget.save(
          c.get("actor"),
          await body(c),
          s.id.parse(c.req.param("id")),
        ),
      ),
    );
    h.post("/api/widgets/:id/delete", (c) => {
      widget.remove(c.get("actor"), s.id.parse(c.req.param("id")));
      chat.sweep();
      return c.json({});
    });
    h.post("/api/widgets/preview", async (c) =>
      c.json(widget.preview(c.get("actor"), await body(c))),
    );
    h.post("/api/widgets/notice", async (c) =>
      c.json(widget.notice(c.get("actor"), await body(c))),
    );
    h.post("/api/chat-images", async (c) =>
      c.json(
        chat.uploadImage(
          c.get("actor"),
          Buffer.from(await c.req.arrayBuffer()),
        ),
      ),
    );
    h.get("/api/chat-images/:id", (c) => {
      const { mime, data } = chat.image(c.get("actor"), c.req.param("id"));
      return c.body(new Uint8Array(data), 200, { "Content-Type": mime });
    });
    h.get("/api/statistics", (c) =>
      c.json(chat.statistics(c.get("actor"), c.req.query())),
    );
    h.get("/api/questions", (c) =>
      c.json(chat.questions(c.get("actor"), c.req.query("source"))),
    );
    h.get("/api/chat", (c) => c.json(chat.list(c.get("actor"))));
    h.get("/api/chat/:id", (c) =>
      c.json(chat.history(c.get("actor"), c.req.param("id"))),
    );
    h.post("/api/chat/:id/delete", (c) => {
      chat.remove(c.get("actor"), c.req.param("id"));
      return c.json({});
    });
    h.post("/api/feedback/:id", async (c) => {
      chat.feedback(
        c.get("actor"),
        Number(c.req.param("id")),
        await c.req.json(),
      );
      return c.json({});
    });
    h.post("/api/users/:id/update", async (c) => {
      api.web.updateUser(
        c.get("actor"),
        Number(c.req.param("id")),
        await c.req.json(),
      );
      return c.json({});
    });
    h.post("/api/chat", async (c) => {
      return streamChat(c, chat.prepare(c.get("actor"), await c.req.json()));
    });
  }
  h.get("/api/activity", (c) =>
    c.json(api.activity(c.get("actor"), c.req.query())),
  );
  h.get("/api/activity.csv", (c) =>
    c.body(api.exportActivity(c.get("actor"), c.req.query()), 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="activity.csv"',
      "Cache-Control": "no-store",
    }),
  );
  h.get("/api/admin", (c) => c.json(api.web.admin(c.get("actor"))));
  h.get("/api/images/:name", (c) => {
    const img = api.web.image(c.get("actor"), c.req.param("name"));
    return c.body(new Uint8Array(img.data), 200, { "Content-Type": img.mime });
  });
  h.post("/api/uploads/:project", async (c) =>
    c.json(
      api.web.upload(
        c.get("actor"),
        c.req.param("project"),
        Buffer.from(await c.req.arrayBuffer()),
      ),
    ),
  );
  h.post("/api/web/:action", async (c) => {
    const a = api.web.human(c.get("actor")),
      x = await c.req.json<Record<string, any>>(),
      id = () => s.id.parse(x.id);
    const ops: Record<string, () => unknown> = {
      publish: () => api.publish(a, id()),
      reject: () => api.reject(a, id()),
      archive: () => api.archive(a, s.slug.parse(x.slug)),
      edit: () => api.propose(a, x.doc, id(), z.string().parse(x.note)),
      user: () => api.createUser(a, x.email, x.name, x.role),
      password: () => api.web.password(a, id(), x.password),
      key: () => api.key(a, id(), x.name),
      revoke: () => api.revoke(a, id()),
      project: () => api.createProject(a, x.slug, x.name, x.visibility),
      member: () => api.member(a, x.slug, id()),
      remove: () => api.web.remove(a, x.slug, id()),
    };
    const action = c.req.param("action");
    if (!Object.hasOwn(ops, action)) throw new Fault(404, "Not found");
    return c.json((await ops[action]()) ?? true);
  });
  return h;
}
