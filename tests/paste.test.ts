import { expect, test } from "vitest";
import { pictures, brokenImages, missing, missingId } from "../ui/paste.js";
test("pict payload ignores metadata, duplicate renderings and WMF", async () => {
  const files = pictures(
    String.raw`{\rtf1{\*\shppict{\pict\pngblip{\*\blipuid deadbeef}\picw1 89 50}}{\nonshppict{\pict\pngblip ab}}{\pict\wmetafile8 56}{\pict\jpegblip ffd8ff}}`,
  );
  expect(files.map((f) => f?.type)).toEqual(["image/png", "image/jpeg"]);
  expect(Array.from(new Uint8Array(await files[0]!.arrayBuffer()))).toEqual([
    137, 80,
  ]);
  expect(pictures(String.raw`{\pict\pngblip a}`)).toEqual([undefined]);
});
test("checks rendered images and accounts for legacy occurrences", () => {
  const old = "![example][a]\n\n[a]: https://example.org/test.png";
  expect(brokenImages(old)).toBe(true);
  expect(brokenImages(old, old)).toBe(false);
  expect(brokenImages("![][a]\n\n" + old, old)).toBe(true);
  expect(
    brokenImages(
      "`![](x)`\n\n```\n![](file:///x)\n```\n\n![](/api/images/x.png)",
    ),
  ).toBe(false);
  for (const text of [missing, missingId])
    expect(brokenImages("\\" + text)).toBe(true);
});
