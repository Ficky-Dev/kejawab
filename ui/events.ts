import { t } from "./lang.js";
export async function readEvents(
  res: Response,
  show: (step: string) => void,
  point?: (index: number, text: string) => void,
) {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw Error("error");
    buffer += value;
    while (buffer.includes("\n\n")) {
      const i = buffer.indexOf("\n\n"),
        event = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      const name = event.split("\n", 1)[0];
      if (
        name !== "event: final" &&
        name !== "event: progress" &&
        name !== "event: point"
      )
        continue;
      const data = JSON.parse(event.slice(event.indexOf("data: ") + 6));
      if (name === "event: final") return data;
      if (name === "event: point") {
        point?.(data.index, data.text);
        continue;
      }
      show(t(data.stage) + (data.title ? ": " + data.title : ""));
    }
  }
}
