import { test, expect } from "@playwright/test";
import { attachPictures, pictureIndex } from "../src/core/pictures.js";
import { sections } from "../src/core/schema.js";
for (const width of [1280, 390])
  test(`picture captions at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.addInitScript(() => {
      localStorage.lang = "en";
      localStorage.theme = "light";
    });
    const origin = "http://pictures.test",
      phone = width === 390;
    const png = await page.evaluate(() =>
      ["STAFF", "VISITOR", "GUEST"].map((text, i) => {
        const canvas = document.createElement("canvas");
        canvas.width = 480;
        canvas.height = 200;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = ["#145887", "#b32125", "#226133"][i]!;
        ctx.fillRect(0, 0, 480, 200);
        ctx.fillStyle = "white";
        ctx.font = "bold 60px sans-serif";
        ctx.fillText(text, 64, 124);
        return canvas.toDataURL().split(",")[1]!;
      }),
    );
    const caption = "Gambar 2: Visitor badge",
      quote = "Untuk tamu lihat Gambar 2.",
      body_md = `## Staff\n${quote}\n\n![1.00](/api/images/1.png "Gambar 1: Staff badge")\n\n## Visitors\n![1.00](/api/images/2.png "${caption}")\n\n${"Return the badge.\n\n".repeat(50)}![1.00](/api/images/3.png)`;
    const doc = {
      slug: "badges",
      title: "Entry badges",
      project: "office",
      version: 1,
      status: "published",
      tags: [],
      body_md,
      sections: sections(body_md),
    };
    const data: Record<string, unknown> = {
      me: { role: "editor", name: "Sari" },
      projects: [{ slug: "office", name: "Office", visibility: "public" }],
      articles: [doc],
      "articles/badges": doc,
    };
    await page.route("**/*", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith("/assets/"))
        return route.fulfill({ path: "dist/ui" + path });
      if (!path.startsWith("/api/"))
        return route.fulfill({ path: "dist/ui/index.html" });
      if (path.startsWith("/api/images/"))
        return route.fulfill({
          contentType: "image/png",
          body: Buffer.from(
            png[Number(path.split("/").pop()![0]) - 1]!,
            "base64",
          ),
        });
      if (path === "/api/chat" && route.request().method() === "POST") {
        const points = [
          {
            text: "Use the visitor badge.",
            citations: [
              {
                slug: doc.slug,
                title: doc.title,
                version: 1,
                anchor: "staff",
                quote,
                url: "/a/badges#staff",
              },
            ],
          },
        ];
        attachPictures(points, () => pictureIndex(body_md));
        return route.fulfill({
          contentType: "text/event-stream",
          body: `event: final\ndata: ${JSON.stringify({ status: "answered", points })}\n\n`,
        });
      }
      return route.fulfill({ json: data[path.slice(5)] ?? [] });
    });
    async function shot(name?: string) {
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      if (name && process.env.PICTURE_SHOTS) {
        await page.waitForTimeout(600);
        await page.screenshot({
          path: `${process.env.PICTURE_SHOTS}/${name}.png`,
        });
      }
    }
    await page.goto(origin);
    await page.getByRole("textbox").last().fill("Which badge for visitors?");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    const button = page.getByRole("button", { name: caption });
    await expect(button).toBeVisible();
    await expect(page.locator(".point img:visible")).toHaveCount(1);
    await shot(phone ? "chat-phone" : "chat");
    await button.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await shot(phone ? undefined : "full");
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
    if (!phone) {
      await page.evaluate(
        () => (document.documentElement.dataset.theme = "dark"),
      );
      await shot("chat-dark");
    }
    await page.goto(origin + "/a/badges");
    await expect(page.locator("article figcaption").last()).toHaveText(caption);
    await shot(phone ? undefined : "sop");
    await page.goto(origin + "/a/badges?page=edit");
    await page.locator(".editor-bar .primary").click();
    await expect(
      page.getByText("1 picture has no caption", { exact: false }),
    ).toBeVisible();
    await shot(phone ? "finish-phone" : "finish");
    const finishDialog = page.getByRole("dialog", { name: "Finish article" });
    const reminders = finishDialog.locator(".finish-reminders");
    await expect(reminders.locator(".finish-reminder")).toHaveCount(2);
    if (phone) {
      await page.setViewportSize({ width: 360, height: 850 });
      await page.evaluate(
        () => (document.documentElement.dataset.theme = "dark"),
      );
      expect(
        await finishDialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
    }
    await reminders.getByRole("button", { name: "Show picture" }).click();
    await expect(finishDialog).toBeHidden();
    // The editor scrolls to its caret just after gaining focus.
    await page.waitForTimeout(300);
    await expect(
      page.locator('.ProseMirror img[src="/api/images/3.png"]'),
    ).toBeInViewport();
  });
