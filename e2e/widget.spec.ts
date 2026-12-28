import { test, expect, type Page } from "@playwright/test";
import { createServer } from "node:http";
import { once } from "node:events";
import { serve } from "@hono/node-server";
import { open } from "../dist/src/core/db.js";
import { core } from "../dist/src/core/index.js";
import { localAdmin } from "../dist/src/core/local.js";
import { app } from "../dist/src/http/index.js";

const id = "acb6dd02-d02a-4984-9cc1-3ea60fff4db1",
  host = "https://knowledge.test",
  home = `${host}/w/${id}`;
const config = {
  title: "Visitor help",
  greeting: "How can we help?",
  colour: "#225747",
  language: "en",
  examples: ["What should I bring?", "When is reception open?"],
};
const turn = {
  id: 1,
  question: config.examples[0],
  conversation: "abc",
  status: "answered",
  points: [
    {
      text: "Wear a badge.",
      citations: [
        {
          slug: "rules",
          title: "**Visitor guide**",
          heading: "Security",
          anchor: "security",
          quote: "Bring *your* **[badge](https://example.org)**",
        },
      ],
    },
  ],
};
async function mock(page: Page) {
  let asked = false;
  await page.route("**/*", async (route) => {
    const req = route.request(),
      { origin, pathname: path } = new URL(req.url());
    if (origin !== host)
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><script src="${host}/widget.js" data-widget="${id}"></script>`.repeat(
          2,
        ),
      });
    if (path.startsWith("/assets/") || path === "/widget.js")
      return route.fulfill({ path: "dist/ui" + path });
    if (path.startsWith("/w/"))
      return route.fulfill({ path: "dist/ui/widget.html" });
    if (path === "/") return route.fulfill({ path: "dist/ui/index.html" });
    if (path.endsWith("/articles/rules"))
      return route.fulfill({
        json: {
          title: "**Visitor guide**",
          body_md:
            "Welcome to the visitor centre.\n\n".repeat(34) +
            "## Security\nBring your badge to reception. [Private](/a/private) [Website](https://example.org) [Hours](/a/hours)\n\n| Desk | Contact |\n|---|---|\n| East | " +
            "x".repeat(100) +
            " |",
          linkable: ["hours"],
        },
      });
    if (path.endsWith("/articles/hours"))
      return route.fulfill({
        json: {
          title: "Opening hours",
          body_md: "Weekdays only.",
          linkable: [],
        },
      });
    if (path.endsWith("/chat") && req.method() === "POST") {
      expect(req.headers()["x-widget-visitor"]).toMatch(/^[a-f0-9]{64}$/);
      expect(req.postDataJSON()).not.toHaveProperty("images");
      if (asked)
        return route.fulfill({ status: 429, json: { error: "daily_limit" } });
      asked = true;
      return route.fulfill({
        contentType: "text/event-stream",
        body: `event: progress\ndata: {"stage":"searching"}\n\nevent: final\ndata: ${JSON.stringify(turn)}\n\n`,
      });
    }
    if (path.startsWith("/api/w/"))
      return route.fulfill({
        json: path.endsWith(id)
          ? { ...config, sourceUrl: "https://example.org/source" }
          : [turn],
      });
    const article = {
      slug: "rules",
      title: "Visitor guide",
      project: "private",
      visibility: "restricted",
      status: "published",
      tags: [],
    };
    if (path === "/api/widgets" && req.method() === "POST") {
      const data = req.postDataJSON();
      expect(data.acknowledged_public).toBe(true);
      expect(data.projects).toEqual(["private"]);
      return route.fulfill({ json: { ...data, id: 1, public_id: id } });
    }
    const data: Record<string, unknown> = {
      "/api/me": { name: "Admin", role: "admin" },
      "/api/projects": [
        { id: 1, slug: "private", name: "Internal", visibility: "restricted" },
      ],
      "/api/articles": [article],
      "/api/widgets/preview":
        path.endsWith("preview") && req.postDataJSON().projects?.length
          ? [article]
          : [],
    };
    return route.fulfill({ json: data[path] ?? [] });
  });
}
for (const width of [320, 390, 1280])
  test(`public chat ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 830 });
    await page.addInitScript(() =>
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new Error("blocked");
        },
      }),
    );
    await mock(page);
    await page.goto(home);
    await expect(
      page.getByRole("link", { name: "Source code" }),
    ).toHaveAttribute("href", "https://example.org/source");
    await page.getByText(config.examples[0]).click();
    await page.getByRole("button", { name: "1", exact: true }).click();
    await expect(page.locator(".wsources details summary")).toBeFocused();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await expect(page.locator("blockquote")).toHaveText("Bring your badge");
    await expect(page.locator(".wcite")).toHaveAttribute(
      "title",
      "Visitor guide",
    );
    await expect(page.locator(".wsources details summary")).toHaveText(
      "1. Visitor guide · Security",
    );
    const link = page.getByText("Read article"),
      reader = page.getByRole("dialog");
    await page.getByRole("textbox").fill("Draft");
    await link.click();
    await expect(reader).toHaveAccessibleName("Visitor guide");
    await expect(reader.locator("mark")).toBeInViewport();
    await expect(page.getByText("Wear a badge.")).toBeVisible();
    expect(
      await reader
        .locator(".wscroll")
        .evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBe(0);
    await expect(page.locator("mark")).toContainText("Bring your badge");
    await expect(page.locator('a[href^="/a/"],a[href^="/?"]')).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Website" })).toHaveAttribute(
      "rel",
      "noopener noreferrer",
    );
    await reader.getByText("Hours", { exact: true }).click();
    await expect(reader).toHaveAccessibleName("Opening hours");
    await reader.getByRole("button", { name: "Previous article" }).click();
    await expect(reader.locator("mark")).toBeInViewport();
    await reader.getByText("Hours", { exact: true }).click();
    await expect(reader).toHaveAccessibleName("Opening hours");
    await page.goBack();
    await expect(reader.locator("mark")).toBeInViewport();
    await page.goBack();
    await expect(link).toBeFocused();
    for (const method of ["Close", "Escape", "backdrop"]) {
      await link.click();
      await expect(reader).toHaveAccessibleName("Visitor guide");
      if (method === "Close")
        await reader.getByRole("button", { name: method }).click();
      else if (method === "Escape") await page.keyboard.press(method);
      else await page.mouse.click(1, 1);
      await expect(reader).toBeHidden();
      await expect(link).toBeFocused();
      await expect(page).toHaveURL(home);
    }
    await expect(page.getByRole("textbox")).toHaveValue("Draft");
    await expect(page.getByText("Wear a badge.")).toBeVisible();
    await page.getByRole("button", { name: "More" }).click();
    await page.getByText("New chat").click();
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("button", { name: "Chat history" }).click();
    await page.locator("dialog").getByText(config.examples[0]).click();
    await expect(page.getByText("Wear a badge.")).toBeVisible();
    await page.getByRole("textbox").fill("Where?");
    await page.getByRole("textbox").press("Enter");
    await expect(page.getByText(/Try again tomorrow/)).toBeVisible();
    await page.getByRole("textbox").fill("Again?");
    await page.getByRole("textbox").press("Enter");
    await expect(page.getByText(/Try again tomorrow/)).toHaveCount(2);
    await expect(page.getByText("Where?")).toBeVisible();
  });
test("widget shows verified text before citations", async ({ page }) => {
  await mock(page);
  await page.addInitScript((turn) => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      if (!String(input).endsWith("/chat") || init?.method !== "POST")
        return original(input, init);
      return new Response(
        new ReadableStream({
          start(controller) {
            const send = (event: string, value: unknown) =>
              controller.enqueue(
                new TextEncoder().encode(
                  `event: ${event}\ndata: ${JSON.stringify(value)}\n\n`,
                ),
              );
            send("point", { index: 0, text: turn.points[0].text });
            addEventListener("finish", () => {
              send("final", turn);
              controller.close();
            });
          },
        }),
      );
    };
  }, turn);
  await page.goto(home);
  await page.getByText(config.examples[0]).click();
  await expect(page.locator(".wscroll [aria-live=polite] span")).toHaveText(
    "Wear a badge.",
  );
  await expect(page.locator(".wcite")).toHaveCount(0);
  await page.evaluate(() => dispatchEvent(new Event("finish")));
  await expect(page.locator(".wcite")).toHaveCount(1);
});
test("standalone article", async ({ page }) => {
  await mock(page);
  await page.goto(home + "/a/rules#security");
  await expect(
    page.getByRole("heading", { name: "Visitor guide" }),
  ).toBeVisible();
  await expect(page.locator("#security")).toBeInViewport();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Back to chat" }).click();
  await expect(page).toHaveURL(home);
});
test("admin previews and acknowledges restricted articles", async ({
  page,
}) => {
  await mock(page);
  const calls: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/w/")) calls.push(r.url());
  });
  await page.goto(host + "/?page=widgets");
  await expect(page).toHaveTitle("Kejawab");
  await page.getByText("New widget").click();
  await page.getByLabel("Internal name").fill("Lobby");
  const tab = (name: string) => page.getByRole("tab", { name }).click();
  await tab("Sharing");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const title = page.getByLabel("Title", { exact: true });
  await expect(title).toBeFocused();
  await expect(page.getByLabel("Internal name")).toHaveValue("Lobby");
  await title.fill(config.title);
  await expect(page.locator(".wname strong")).toHaveText(config.title);
  await page.getByLabel("Hex").fill("#ffffff");
  await expect(page.locator(".wbar")).toHaveCSS("color", "rgb(0, 0, 0)");
  await page.getByText("Sample answer").click();
  await expect(page.locator(".wcite")).toHaveCount(1);
  await tab("Articles");
  await expect(page.locator(".wproject")).not.toHaveClass(/danger/);
  await page.getByRole("checkbox", { name: /Internal/ }).check();
  await expect(
    page.getByText("This widget can answer from 1 article"),
  ).toBeVisible();
  await expect(page.locator(".wproject")).toHaveClass(/danger/);
  await tab("Sharing");
  await page.getByLabel("Enabled").check();
  const ack = page.getByLabel(/I agree/);
  await expect(ack).toHaveAttribute("required", "");
  await ack.check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("#widget-links code")).toContainText(id);
  await page.getByLabel("Button label").fill('Ask "<&>"');
  await expect(page.locator("#widget-links code")).toContainText(
    "Ask &quot;&lt;&amp;&gt;&quot;",
  );
  expect(calls).toEqual([]);
});
test("two third-party scripts share one persistent frame", async ({ page }) => {
  await mock(page);
  await page.goto("https://customer.test");
  const bubble = page.locator("button[aria-controls=panel]");
  await expect(bubble).toHaveAccessibleName("Chat");
  await expect(bubble).toHaveCount(1);
  await expect(page.locator("iframe")).toHaveCount(0);
  await bubble.click();
  const panel = page.frameLocator("iframe");
  await panel.getByRole("button", { name: "Expand" }).click();
  await expect(page.locator("iframe")).toHaveCSS("width", "720px");
  await panel.getByRole("button", { name: "Shrink" }).click();
  await expect(page.locator("iframe")).toHaveCSS("width", "420px");
  const more = panel.getByRole("button", { name: "More" });
  await more.click();
  await page.keyboard.press("Escape");
  await expect(panel.getByText("New chat")).toBeHidden();
  await expect(bubble).toHaveAttribute("aria-expanded", "true");
  await more.click();
  await panel.getByRole("button", { name: "Chat history" }).click();
  await expect(panel.locator("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel.locator("dialog")).toBeHidden();
  await expect(bubble).toHaveAttribute("aria-expanded", "true");
  await panel.getByRole("button", { name: config.examples[0] }).click();
  await expect(panel.getByText("Wear a badge.")).toBeVisible();
  await panel.locator(".wcite").click();
  await panel.getByText("Read article").click();
  await expect(panel.getByRole("dialog")).toHaveAccessibleName("Visitor guide");
  await page.keyboard.press("Escape");
  await expect(panel.getByText("Read article")).toBeFocused();
  await expect(bubble).toHaveAttribute("aria-expanded", "true");
  await page.evaluate(() =>
    window.postMessage({ type: "ck-widget:close" }, "*"),
  );
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(bubble).toBeFocused();
  await bubble.click();
  await expect(panel.getByText("Wear a badge.")).toBeVisible();
  await panel.getByRole("textbox").press("Escape");
  await expect(bubble).toHaveAttribute("aria-expanded", "false");
});
test("real server enforces allowed frame ancestors", async ({ page }) => {
  const db = open(":memory:"),
    admin = localAdmin(db),
    api = core(db);
  let target = "";
  const site = () =>
    createServer((_, res) => {
      res.setHeader("Content-Type", "text/html");
      res.end(`<iframe src="${target}"></iframe>`);
    }).listen(0, "127.0.0.1");
  const allowed = site(),
    denied = site(),
    server = serve({
      fetch: app(api, { resolve: async () => ({ actor: admin }) }).fetch,
      hostname: "127.0.0.1",
      port: 0,
    });
  const servers = [allowed, denied, server];
  const origin = (s: typeof server) =>
    `http://127.0.0.1:${(s.address() as { port: number }).port}`;
  try {
    await Promise.all(
      servers.map((s) => (s.listening ? undefined : once(s, "listening"))),
    );
    const widget = api.widget.save(admin, {
      ...config,
      name: "Lobby",
      enabled: true,
      allowed_origins: [origin(allowed)],
    });
    target = `${origin(server)}/w/${widget.public_id}`;
    await page.goto(origin(allowed));
    await expect(
      page.frameLocator("iframe").getByText(config.greeting),
    ).toBeVisible();
    const blocked = page.waitForEvent("console", (message) =>
      message.text().includes("frame-ancestors"),
    );
    await page.goto(origin(denied));
    await blocked;
    await expect(
      page.frameLocator("iframe").getByText(config.greeting),
    ).toHaveCount(0);
  } finally {
    servers.forEach((s) => s.close());
    db.close();
  }
});
