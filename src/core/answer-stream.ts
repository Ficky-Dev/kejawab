import { events } from "./import.js";

// Parse only at possible point or status boundaries. Close the outer containers,
// never the value being inspected. JSON.parse handles field order and escapes.
function scanner(accept: (answer: any) => void) {
  let depth = 0,
    quoted = false,
    escape = false,
    offset = 0;
  return (args: string) => {
    for (; offset < args.length; offset++) {
      const c = args[offset];
      if (quoted) {
        if (escape) {
          escape = false;
          continue;
        }
        if (c === "\\") {
          escape = true;
          continue;
        }
        if (c !== '"') continue;
        quoted = false;
        if (depth !== 1) continue;
      } else if (c === '"') {
        quoted = true;
        continue;
      } else if (c === "{" || c === "[") {
        depth++;
        continue;
      } else if (c === "}" || c === "]") {
        depth--;
        if (c !== "}" || depth !== 2) continue;
      } else continue;
      let partial;
      try {
        partial = JSON.parse(
          args.slice(0, offset + 1) + (depth === 2 ? "]}" : "}"),
        );
      } catch {
        continue;
      }
      if (
        (partial.status === "answered" || partial.status === "partial") &&
        Array.isArray(partial.points)
      )
        accept(partial);
    }
  };
}
export class Unsafe extends Error {}
export async function streamed(
  response: Response,
  key: string,
  accept: (answer: any) => void,
) {
  const calls: any[] = [],
    scan = scanner(accept);
  let finished = false,
    usage,
    model,
    content = "";
  for await (const chunk of events(response.body!, () => {
    finished = true;
  })) {
    if (JSON.stringify(chunk).includes(key)) throw new Unsafe();
    if (chunk.error) throw Error();
    usage = chunk.usage ?? usage;
    model = chunk.model ?? model;
    const choice = chunk.choices?.[0],
      delta = choice?.delta;
    if (choice?.finish_reason) finished = true;
    content += delta?.content ?? "";
    if (content.includes(key)) throw new Unsafe();
    for (const part of delta?.tool_calls ?? []) {
      const i = part.index ?? 0;
      if (!Number.isInteger(i) || i < 0 || i >= 16) throw Error();
      const call = (calls[i] ??= {
        type: "function",
        id: "",
        function: { name: "", arguments: "" },
      });
      call.id += part.id ?? "";
      call.function.name += part.function?.name ?? "";
      call.function.arguments += part.function?.arguments ?? "";
      if (JSON.stringify(call).includes(key)) throw new Unsafe();
      if (i === 0 && calls.length === 1 && call.function.name === "answer")
        scan(call.function.arguments);
    }
  }
  if (!finished) throw Error();
  return {
    model,
    usage,
    choices: [
      {
        message: {
          role: "assistant",
          content: content || null,
          tool_calls: calls,
        },
      },
    ],
  };
}
