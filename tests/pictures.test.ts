import { test, expect } from "vitest";
import {
  attachPictures,
  pictureIndex,
  pictureIssues,
  references,
  imageAlt,
} from "../src/core/pictures.js";
const image = (n: string) =>
  `![1.00](/api/images/${n}.png "Gambar ${n}: Badge")`;
test("lists, ranges and document boundaries", () => {
  expect([
    ...references(
      "Figures 1, 2 and 3; gambar 4 dan 5; Fig. 6-8; FOTO 2A; photo 1.2; diagram 10; picture 11; image 12",
    ),
  ]).toEqual([
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "2a",
    "1.2",
    "10",
    "11",
    "12",
  ]);
  expect([
    ...references(
      "Gambar 2 pada SOP Gudang. Figure 3 in document X. lihat gambar",
    ),
  ]).toEqual([]);
});
test("a named picture hides unrelated ones from the same section", () => {
  expect([...references("Lihat Gambar 2 pada SOP ini")]).toEqual(["2"]);
  const index = pictureIndex(
    `## A\nlihat Gambar 2\n\n${image("1")}\n## B\n${image("2")}`,
  );
  const c: any = { anchor: "a", version: 1, quote: "lihat Gambar 2" };
  attachPictures([{ text: "", citations: [c] }], () => index);
  expect(c.pictures.map((p: any) => p.id)).toEqual(["2"]);
});
test("reference priority across points, exact numbers and cap", () => {
  const index = pictureIndex(
    `## A\nlihat foto 2A\n\n${image("4")}\n\n${image("5")}\n## B\n${["10", "1.2", "1", "2a"].map(image).join("\n\n")}`,
  );
  const c: any = {
      anchor: "a",
      slug: "test",
      version: 1,
      quote: "lihat gambar",
    },
    d = { ...c, quote: "Figure 1" };
  attachPictures(
    [
      { text: "", citations: [c] },
      { text: "", citations: [d] },
    ],
    () => index,
  );
  expect(d.pictures.map((p: any) => p.id)).toEqual(["1"]);
  expect(c.pictures.map((p: any) => p.id)).toEqual(["2a", "4"]);
  expect(c.morePictures).toBe(true);
});
test("only real local pictures; missing and ambiguous captions", () => {
  const md = `Gambar 5\n\n${image("2")}\n\n![Photo 2](/api/images/other.png)\n\n![1.00](/api/images/blank.png)\n\n<!-- ${image("5")} -->\n\n![bad](https://example.org/x)\n\n\x60\x60\x60\n${image("5")}\n\x60\x60\x60`;
  expect(pictureIssues(md).map((x) => x.value)).toEqual(["1", "5", "2"]);
  const c: any = { anchor: "", quote: "photo 2" };
  attachPictures([{ text: "", citations: [c] }], () => pictureIndex(md));
  expect(c.pictures).toBeUndefined();
  const plain: any = { anchor: "", quote: "Wear a badge" };
  attachPictures([{ text: "", citations: [plain] }], () => pictureIndex(md));
  expect(plain.pictures).toEqual([
    expect.objectContaining({ src: "/api/images/blank.png", alt: "" }),
  ]);
  expect(imageAlt("0.50")).toBe("");
});
