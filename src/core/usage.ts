export type ModelUsage = {
  model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
};

function name(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 200) || null : null;
}

export function modelUsage(model = process.env.LLM_MODEL) {
  const totals: ModelUsage = {
    model: name(model),
    input_tokens: null,
    output_tokens: null,
  };
  function count(data: any) {
    totals.model = name(data?.model) ?? totals.model;
    const { prompt_tokens, completion_tokens } = data?.usage ?? {};
    if (Number.isSafeInteger(prompt_tokens) && prompt_tokens >= 0)
      totals.input_tokens = (totals.input_tokens ?? 0) + prompt_tokens;
    if (Number.isSafeInteger(completion_tokens) && completion_tokens >= 0)
      totals.output_tokens = (totals.output_tokens ?? 0) + completion_tokens;
  }
  return { totals, count };
}
