import { test, expect } from "@playwright/test";
for (const width of [390, 1280])
  test(`image-only chat at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 830 });
    await page.addInitScript(() => (localStorage.lang = "en"));
    let reject = true;
    const saved: any[] = [],
      uploads: Buffer[] = [];
    await page.route("**/*", async (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      if (path.startsWith("/assets/"))
        return route.fulfill({ path: "dist/ui" + path });
      if (!path.startsWith("/api/"))
        return route.fulfill({ path: "dist/ui/index.html" });
      if (path === "/api/chat-images" && reject)
        return route.fulfill({ status: 500 });
      if (path === "/api/chat-images")
        return route.fulfill({
          json: { id: String(uploads.push(req.postDataBuffer()!)) },
        });
      if (path.startsWith("/api/chat-images/"))
        return route.fulfill({ body: uploads[0]!, contentType: "image/webp" });
      if (path === "/api/chat" && req.method() === "POST") {
        saved.push({
          ...req.postDataJSON(),
          conversation: "abc",
          id: 1,
          status: "not_covered",
          points: [],
        });
        return route.fulfill({
          contentType: "text/event-stream",
          body: `event: final\ndata: ${JSON.stringify(saved[0])}\n\n`,
        });
      }
      return route.fulfill({
        json:
          path === "/api/me"
            ? { name: "Staff", role: "viewer" }
            : path.startsWith("/api/chat")
              ? saved
              : [],
      });
    });
    await page.goto("http://images.test");
    const box = page.getByRole("textbox", { name: "Ask a question" });
    await box.evaluate(async (el) => {
      const canvas = document.createElement("canvas");
      canvas.width = 2300;
      canvas.height = 100;
      const dt = new DataTransfer();
      dt.items.add(
        new File(
          [await (await fetch(canvas.toDataURL())).blob()],
          "paste.png",
          { type: "image/png" },
        ),
      );
      el.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }),
      );
    });
    expect(
      await box.evaluate((el) => {
        const dt = new DataTransfer();
        dt.setData("text/plain", "cells");
        dt.items.add(new File(["x"], "cells.png", { type: "image/png" }));
        return el.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData: dt,
            bubbles: true,
            cancelable: true,
          }),
        );
      }),
    ).toBe(true);
    await expect(page.locator(".composer .attachments img")).toHaveCount(1);
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Attach images" }).click();
    await (
      await chooser
    ).setFiles({
      name: "second.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    await expect(page.locator(".composer .attachments img")).toHaveCount(2);
    await page.getByRole("button", { name: "Remove second.png" }).click();
    await box.fill("Read this");
    await box.press("Enter");
    await expect(page.getByRole("alert")).toContainText("paste.png");
    await expect(page.locator(".composer .upload")).toContainText("Failed");
    await expect(box).toHaveValue("Read this");
    reject = false;
    await box.fill("");
    await box.press("Enter");
    await expect(page.locator(".question .picture img")).toBeVisible();
    expect(saved[0].question).toBe("");
    expect(uploads.length).toBe(1);
    await page.reload();
    await page.getByRole("button", { name: "Attached image 1" }).click();
    await expect(page.locator("dialog[open] img")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  });
