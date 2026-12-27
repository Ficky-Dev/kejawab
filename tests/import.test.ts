import { createServer } from "node:http";
import { once } from "node:events";
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { convert } from "../src/core/import.js";
import { open } from "../src/core/db.js";
import { core } from "../src/core/index.js";
import { localAdmin } from "../src/core/local.js";
import { app } from "../src/http/index.js";

const pdf = "%PDF-1.4",
  secret = "fake-provider-secret",
  issue = { page: "2", draft: "5 hari", problem: "8 hari" };
let mode = "",
  title = " Test ",
  body_md = "Café 5 hari",
  calls: any[] = [];
const provider = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  calls.push(body);
  const checking = body.messages[1].content[0].type === "file";
  if (mode === "wait") return;
  if (mode === "retry" && calls.length === 1) {
    res.writeHead(504);
    res.end(secret);
    return;
  }
  const content = JSON.stringify(
    checking
      ? mode === "bad"
        ? { issues: [{}] }
        : { issues: [issue] }
      : {
          title,
          body_md: mode === "leak" ? secret : body_md,
          effective_date: "2026-02-30",
        },
  );
  const event = (data: unknown) => `data: ${JSON.stringify(data)}\r\n\r\n`;
  const bytes = Buffer.from(
    event({
      model: checking ? "review" : "draft",
      choices: [{ delta: { content } }],
    }) +
      event({
        choices: [
          { delta: {}, finish_reason: mode === "short" ? "length" : "stop" },
        ],
      }) +
      event({
        choices: [],
        usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
      }) +
      "data: [DONE]\r\n\r\n",
  );
  const split = bytes.indexOf("é") + 1;
  res.write(bytes.subarray(0, 3));
  await new Promise((r) => setImmediate(r));
  res.write(bytes.subarray(3, split || 21));
  await new Promise((r) => setTimeout(r, 5));
  res.end(bytes.subarray(split || 21));
});
beforeEach(async () => {
  mode = "";
  title = " Test ";
  body_md = "Café 5 hari";
  calls = [];
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const addr = provider.address();
  if (!addr || typeof addr === "string") throw Error();
  vi.stubEnv("LLM_BASE_URL", `http://127.0.0.1:${addr.port}`)
    .stubEnv("LLM_API_KEY", secret)
    .stubEnv("LLM_MODEL", "fake");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  provider.closeAllConnections();
  await new Promise<void>((r) => provider.close(() => r()));
});
const run = () =>
  convert(Buffer.from(pdf), () => {}, new AbortController().signal);
it("retries transient failures and compares the intact streamed draft", async () => {
  mode = "retry";
  expect(await run()).toMatchObject({
    title: "Test",
    body_md: "Café 5 hari",
    effective_date: undefined,
    issues: [issue],
    checked: true,
    usage: { total_tokens: 10 },
  });
  expect(calls).toHaveLength(3);
  expect(calls[1]).toMatchObject({
    stream: true,
    stream_options: { include_usage: true },
    response_format: { type: "json_object" },
  });
  expect(calls[1].messages[1].content[1].file.file_data).toBe(
    "data:application/pdf;base64," + Buffer.from(pdf).toString("base64"),
  );
  expect(JSON.parse(calls[2].messages[1].content[1].text)).toEqual({
    draft: "Café 5 hari",
  });
});
it.each([
  [
    "[tidak terbaca] Rev [tidak terbaca] Dari 4 rekaman HP jadi Reels",
    "Dari 4 rekaman HP jadi Reels",
  ],
  ["SOP-1 rev. [Tidak Terbaca]  Kunjungan tamu", "SOP-1 Kunjungan tamu"],
  ["[tidak terbaca] Rev 00 Kunjungan tamu", "Rev 00 Kunjungan tamu"],
  ["SOP-1 Rev 00 Kunjungan tamu", "SOP-1 Rev 00 Kunjungan tamu"],
  ["[tidak terbaca] Rev [tidak terbaca] [tidak terbaca]", ""],
  ["", ""],
])("cleans unreadable parts from the title only: %s", async (raw, clean) => {
  title = raw;
  body_md = "Nomor [tidak terbaca] Rev [tidak terbaca]";
  expect(await run()).toMatchObject({ title: clean, body_md, checked: true });
});
it.each(["short", "leak"])(
  "never returns unsafe or truncated output: %s",
  async (m) => {
    mode = m;
    await expect(run()).rejects.toThrow("Import failed");
    expect(calls).toHaveLength(1);
  },
);
it("records known usage when stopped before comparison", async () => {
  const controller = new AbortController(),
    record = vi.fn();
  await expect(
    convert(
      Buffer.from(pdf),
      (stage) => {
        if (stage === "comparing") controller.abort();
      },
      controller.signal,
      record,
    ),
  ).rejects.toThrow();
  expect(record).toHaveBeenCalledExactlyOnceWith(5, {
    model: "draft",
    input_tokens: 4,
    output_tokens: 1,
  });
});
it("keeps draft after two invalid checks", async () => {
  mode = "bad";
  expect(await run()).toMatchObject({
    checked: false,
    issues: [],
    title: "Test",
  });
  expect(calls).toHaveLength(3);
});
it("limits imports, checks project access, cancels and never persists drafts", async () => {
  const db = open(":memory:"),
    api = core(db),
    admin = localAdmin(db);
  try {
    api.createProject(admin, "people", "People", "public");
    api.createProject(admin, "secret", "Secret", "restricted");
    const editor = {
        role: "editor" as const,
        userId: api.createUser(admin, "e@example.org", "E", "editor"),
      },
      viewer = {
        role: "viewer" as const,
        userId: api.createUser(admin, "v@example.org", "V", "viewer"),
      };
    const actors = {
      editor,
      viewer,
      admin,
      key: api.authenticate(api.key(admin, admin.userId, "test").key),
    };
    const h = app(api, {
      resolve: async (req) => ({
        actor: actors[req.headers.get("user") as keyof typeof actors],
      }),
    });
    const post = (user = "editor", body = pdf, path = "import/people") =>
      h.request("/api/" + path, { method: "POST", headers: { user }, body });
    for (const who of ["viewer", "key"])
      expect((await post(who)).status).toBe(403);
    expect((await post("editor", pdf, "import/secret")).status).toBe(404);
    expect((await post("editor", "bad")).status).toBe(400);
    expect((await post("editor", pdf + "a".repeat(10485760))).status).toBe(413);
    expect(
      (await post("editor", pdf + "a".repeat(5242880), "uploads/people"))
        .status,
    ).toBe(413);
    const changes = () =>
      db.prepare("SELECT total_changes()").pluck().get() as number;
    const initial = changes();
    mode = "wait";
    const pending = await post();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect((await post()).status).toBe(429);
    await pending.body!.cancel();
    mode = "";
    await vi.waitFor(async () => {
      const res = await post();
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toMatch(/converting.*comparing.*event: final.*Café/s);
      expect(text).not.toContain(secret);
    });
    expect(changes()).toEqual(initial + 1);
    mode = "bad";
    expect(await (await post()).text()).toContain('"checked":false');
    mode = "short";
    expect(await (await post()).text()).toContain("import_failed");
    expect(
      db.prepare("SELECT tokens FROM import_logs ORDER BY id").pluck().all(),
    ).toEqual([10, 15, 5]);
    expect(api.chat.statistics(admin).import_models).toEqual([
      { model: "review", imports: 2, input: 20, output: 5 },
      { model: "draft", imports: 1, input: 4, output: 1 },
    ]);
  } finally {
    db.close();
  }
});
