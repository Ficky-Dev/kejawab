import { fileURLToPath } from "node:url";
export default {
  build: {
    license: { fileName: "assets/third-party.md" },
    rolldownOptions: {
      input: ["index", "widget"].map((name) =>
        fileURLToPath(new URL(`./${name}.html`, import.meta.url)),
      ),
    },
  },
};
