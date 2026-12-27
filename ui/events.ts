import { t } from "./lang.js";
export async function readEvents(res: Response, show: (step: string) => void) {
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
      const data = JSON.parse(event.slice(event.indexOf("data: ") + 6));
      if (event.startsWith("event: final")) return data;
      show(t(data.stage) + (data.title ? ": " + data.title : ""));
    }
  }
}
