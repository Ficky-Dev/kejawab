import { test, expect } from "@playwright/test";
import { sections } from "../src/core/schema.js";
const long = Array.from(
  { length: 60 },
  (_, i) => `Pastikan rekaman nomor ${i + 1} sudah tersimpan di folder proyek.`,
).join(" ");
const body_md = `Panduan untuk tim konten.

## STEP 2
### Yang Claude kerjain
Claude memilih momen terbaik dari setiap rekaman.

## STEP 3
### Yang Claude kerjain
Claude memotong jeda kosong. **Claude menambahkan teks pada video.**

${long}`;
const doc = {
  slug: "reels",
  title: "Dari 4 rekaman HP jadi Reels",
  project: "office",
  version: 1,
  status: "published",
  tags: [],
  body_md,
  sections: sections(body_md),
};
function cite(anchor: string, quote: string, heading?: string) {
  const { slug, title, version } = doc;
  return {
    ...{ slug, title, version, anchor, quote, heading },
    url: `/a/${slug}#${anchor}`,
  };
}
const step2 = cite(
    "yang-claude-kerjain",
    "Claude memilih momen terbaik dari setiap rekaman.",
    "STEP 2 > Yang Claude kerjain",
  ),
  third = "STEP 3 > Yang Claude kerjain",
  cut = cite("yang-claude-kerjain-1", "Claude memotong jeda kosong.", third),
  text = cite(
    "yang-claude-kerjain-1",
    "Claude menambahkan teks pada video.",
    third,
  );
const turn = {
  id: 1,
  conversation: "saved",
  question: "Apa yang dikerjakan Claude?",
  status: "answered",
  links: [],
  points: [
    {
      text: "Claude memilih momen terbaik dari setiap rekaman yang Anda kirim.",
      citations: [step2],
    },
    {
      text: "Setelah itu Claude memotong jeda kosong dan menambahkan teks.",
      citations: [cut, step2, text],
    },
    {
      text: "Semua rekaman harus tersimpan di folder proyek.",
      citations: [cite("yang-claude-kerjain-1", long, third)],
    },
    {
      text: "Panduan ini dibuat untuk tim konten.",
      citations: [
        cite("", "Panduan untuk tim konten."),
        cite("step-3", "Claude memotong jeda kosong."),
      ],
    },
  ],
};
const data: Record<string, unknown> = {
  me: { role: "editor", name: "Sari" },
  projects: [{ slug: "office", name: "Office", visibility: "public" }],
  articles: [doc],
  "articles/reels": doc,
  "chat/saved": [turn, { ...turn, id: 2, points: turn.points.slice(1, 2) }],
};
test("summarizes earlier messages and restores the marker", async ({
  page,
}) => {
  const final = {
    ...turn,
    id: 3,
    question: "And then?",
    points: turn.points.slice(0, 1),
    compacted: { before: 8100, after: 3400 },
    context: { used: 3450, limit: 8000, omitted: 0 },
  };
  await page.addInitScript((result) => {
    localStorage.lang = "en";
    const original = window.fetch;
    window.fetch = (url, opts) => {
      if (url != "/api/chat" || opts?.method !== "POST")
        return original(url, opts);
      const stream = new ReadableStream({
        start(controller) {
          const send = (event: string, data: unknown) =>
            controller.enqueue(
              new TextEncoder().encode(
                `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
              ),
            );
          send("progress", { stage: "searching" });
          send("progress", { stage: "searching" });
          send("progress", { stage: "Summarizing earlier messages" });
          controller.enqueue(new TextEncoder().encode(": keep-alive\n\n"));
          send("progress", { stage: "writing" });
          send("progress", { stage: "writing" });
          Object.assign(window, {
            finish() {
              send("final", result);
              controller.close();
            },
          });
        },
      });
      return Promise.resolve(new Response(stream));
    };
  }, final);
  let done = false;
  await page.route("**/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/chat/saved")
      return route.fulfill({ json: done ? [turn, final] : [turn] });
    if (path.startsWith("/api/"))
      return route.fulfill({ json: data[path.slice(5)] ?? [] });
    return route.fulfill({
      path: "dist/ui" + (path.startsWith("/assets/") ? path : "/index.html"),
    });
  });
  await page.goto("http://citations.test/?chat=saved");
  const box = page.locator(".composer textarea");
  await box.fill(final.question);
  await box.press("Enter");
  await expect(page.getByText("Writing answer…")).toBeVisible();
  await expect(page.locator(".steps > div")).toHaveText([
    "Searching articles",
    "Summarizing earlier messages",
    "Writing answer…",
  ]);
  done = true;
  await page.evaluate(() => (window as any).finish());
  const marker = page.getByText(
    "Earlier messages summarized: 8,100 → 3,400 tokens",
  );
  await expect(marker).toBeVisible();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await marker.evaluate((el) => el.scrollIntoView({ block: "start" }));
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (process.env.SUMMARY_SHOTS)
      for (const theme of width === 390 ? ["light"] : ["light", "dark"]) {
        await page.evaluate(
          (theme) => (document.documentElement.dataset.theme = theme),
          theme,
        );
        await page.screenshot({
          animations: "disabled",
          path: `${process.env.SUMMARY_SHOTS}/summary-${width}-${theme}.png`,
        });
      }
  }
  await page.reload();
  await expect(marker).toBeVisible();
  await expect(page.locator(".composer")).not.toContainText("Chat memory:");
});
test("saved chat memory updates after a follow-up and wraps on mobile", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.lang = "en";
  });
  await page.route("**/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/chat/saved")
      return route.fulfill({
        json: [
          turn,
          { ...turn, id: 2, context: { used: 1200, limit: 8000, omitted: 1 } },
        ],
      });
    if (path === "/api/chat" && route.request().method() === "POST")
      return route.fulfill({
        contentType: "text/event-stream",
        body: `event: final\ndata: ${JSON.stringify({ ...turn, id: 3, question: "And then?", context: { used: 7900, limit: 8000, omitted: 2 } })}\n\n`,
      });
    if (path.startsWith("/api/"))
      return route.fulfill({ json: data[path.slice(5)] ?? [] });
    return route.fulfill({
      path: "dist/ui" + (path.startsWith("/assets/") ? path : "/index.html"),
    });
  });
  await page.goto("http://citations.test/?chat=saved");
  const composer = page.locator(".composer");
  await expect(composer).toContainText(
    "The oldest question is no longer used as context.",
  );
  await expect(composer).not.toContainText("Chat memory:");
  const box = composer.locator("textarea");
  await box.fill("And then?");
  await box.press("Enter");
  await expect(composer).toContainText("7,900 of 8,000 tokens");
  await expect(composer).toContainText(
    "The 2 oldest questions are no longer used as context.",
  );
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
});
test("stop restores the question; retry preserves drafts and replaces the failed turn", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.lang = "en";
  });
  let attempts = 0;
  await page.route("**/*", (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (path === "/api/chat" && req.method() === "POST") {
      expect(req.postDataJSON()).toMatchObject({
        question: "Try this",
        images: [],
      });
      attempts++;
      if (attempts === 1 || attempts === 3) return;
      // A failed first turn is saved; later attempts must stay in its chat.
      expect(req.postDataJSON().conversation).toBe(
        attempts > 2 ? "failed-chat" : undefined,
      );
      if (attempts === 2)
        return route.fulfill({
          body: `event: final\ndata: ${JSON.stringify({ status: "error", conversation: "failed-chat" })}\n\n`,
        });
      if (attempts === 4) return route.fulfill({ status: 429 });
      return route.fulfill({
        body: `event: final\ndata: ${JSON.stringify({ ...turn, question: "Try this", reply: long.repeat(5) })}\n\n`,
      });
    }
    if (path.startsWith("/api/"))
      return route.fulfill({ json: data[path.slice(5)] ?? [] });
    return route.fulfill({
      path: "dist/ui" + (path.startsWith("/assets/") ? path : "/index.html"),
    });
  });
  await page.goto("http://citations.test/");
  const box = page.locator(".composer textarea"),
    stop = page.getByRole("button", { name: "Stop", exact: true }),
    retry = page.getByRole("button", { name: "Retry" });
  await box.fill("Try this");
  await box.press("Enter");
  await expect.poll(() => attempts).toBe(1);
  await stop.click();
  await expect(box).toHaveValue("Try this");
  await box.press("Enter");
  await expect(retry).toBeVisible();
  await box.fill("New draft");
  await retry.click();
  await expect.poll(() => attempts).toBe(3);
  await stop.click();
  await retry.click();
  await expect.poll(() => attempts).toBe(4);
  await retry.click();
  await expect(page.locator(".chat section p")).toContainText("Pastikan");
  await expect(page.locator(".chat section")).toHaveCount(1);
  await expect(box).toHaveValue("New draft");
  const jump = page.getByRole("button", { name: "Jump to latest" });
  await jump.click();
  await expect(jump).toHaveCount(0);
});
test("conversation and off-topic replies are not warnings", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.lang = "en";
  });
  await page.route("**/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/chat/saved")
      return route.fulfill({
        json: [
          { ...turn, points: [], status: "conversation", reply: "Hi Budi!" },
          { ...turn, id: 2, points: [], status: "out_of_scope" },
        ],
      });
    if (path.startsWith("/api/"))
      return route.fulfill({ json: data[path.slice(5)] ?? [] });
    return route.fulfill({
      path: "dist/ui" + (path.startsWith("/assets/") ? path : "/index.html"),
    });
  });
  await page.goto("http://citations.test/?chat=saved");
  const hello = page.getByText("Hi Budi!", { exact: true });
  await expect(hello).toBeVisible();
  const section = hello.locator("xpath=ancestor::section[1]");
  await expect(section.locator("a,.notice")).toHaveCount(0);
  await expect(
    section.getByRole("button", { name: "Copy answer" }),
  ).toBeVisible();
  await expect(page.getByText(/That’s outside/)).toHaveClass("muted");
});
for (const width of [1280, 390])
  test(`numbered sources at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.addInitScript(() => {
      localStorage.lang = "en";
      localStorage.theme = "light";
    });
    await page.route("**/*", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith("/api/"))
        return route.fulfill({ json: data[path.slice(5)] ?? [] });
      return route.fulfill({
        path: "dist/ui" + (path.startsWith("/assets/") ? path : "/index.html"),
      });
    });
    async function shot(name: string) {
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      if (!process.env.CITATION_SHOTS) return;
      await page.waitForTimeout(400);
      for (const theme of ["light", "dark"]) {
        await page.evaluate(
          (theme) => (document.documentElement.dataset.theme = theme),
          theme,
        );
        await page.waitForTimeout(200);
        await page.screenshot({
          path: `${process.env.CITATION_SHOTS}/${name}-${width}-${theme}.png`,
        });
      }
    }
    await page.goto("http://citations.test/?chat=saved");
    const answer = page.locator(".chat section").first(),
      points = answer.locator(".point"),
      chips = points.locator(".cite"),
      open = page.locator(".quotes:popover-open"),
      list = answer.locator(".sources");
    await expect(chips).toHaveText(["1", "2", "1", "2", "3", "4"]);
    await expect(
      page.locator(".chat section").last().locator(".cite"),
    ).toHaveText(["1", "2"]);
    await expect(list.getByText(doc.title)).toBeHidden();
    await list.getByText("Sources (4)").click();
    await expect(list.getByText(doc.title)).toBeVisible();
    await expect(list.getByRole("link")).toHaveText([
      "1 STEP 2 > Yang Claude kerjain",
      `2 ${third}`,
      "3 Introduction",
      "4 Cited section",
    ]);
    await expect(answer.locator("blockquote:visible")).toHaveCount(0);
    await page.evaluate(() => scrollTo(0, 0));
    await shot("closed");

    const chip = chips.nth(1);
    await expect(chip).toHaveAccessibleName(
      `Source 2: ${doc.title} / ${third}`,
    );
    await chip.press("Enter");
    await expect(open.locator("blockquote")).toHaveText([
      cut.quote,
      text.quote,
    ]);
    await expect(open).toContainText(doc.title);
    await expect(open).toContainText(third);
    await shot("open");
    await page.keyboard.press("Tab");
    await expect(open.getByRole("link").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(open).toHaveCount(0);
    await expect(chip).toBeFocused();
    await chip.click();
    await expect(open).toHaveCount(1);
    await chip.click();
    await expect(open).toHaveCount(0);

    // Every popover stays between the sticky header and the composer.
    for (const c of await page.locator(".cite").all()) {
      await c.click();
      const fits = await open.evaluate((el) => {
        const box = el.getBoundingClientRect(),
          header =
            document.querySelector("header")?.getBoundingClientRect().bottom ??
            0,
          chip = el.previousElementSibling!.getBoundingClientRect(),
          composer = document
            .querySelector(".composer")!
            .getBoundingClientRect();
        return (
          box.left >= 0 &&
          box.right <= document.documentElement.clientWidth &&
          box.top >= header &&
          box.bottom <= composer.top &&
          (Math.abs(box.top - chip.bottom) < 1 ||
            Math.abs(box.bottom - chip.top) < 1)
        );
      });
      expect(fits).toBe(true);
      await page.keyboard.press("Escape");
    }
    await chips.nth(3).click();
    expect(
      await open.evaluate((el) => {
        el.scrollTop = 50;
        return el.scrollTop;
      }),
    ).toBe(50);
    await expect(open).toHaveCount(1);
    await shot("long");
    await page.evaluate(() => scrollBy(0, scrollY ? -60 : 60));
    await expect(open).toHaveCount(0);
    await chip.click();
    await page.mouse.click(5, 300);
    await expect(open).toHaveCount(0);

    // Each quote links to its own passage, below the right duplicate heading.
    await chip.click();
    await open.getByRole("link", { name: "Open article" }).last().click();
    await expect(page.locator("article mark")).toHaveText(text.quote);
    expect(new URL(page.url()).hash).toBe("#yang-claude-kerjain-1");
    await page.goto("http://citations.test/?chat=saved");
    await list.locator("summary").click();
    await list.getByRole("link").first().click();
    await expect(page.locator("article mark")).toHaveText(step2.quote);
    await expect(page.locator(":target")).toHaveText("Yang Claude kerjain");
  });
