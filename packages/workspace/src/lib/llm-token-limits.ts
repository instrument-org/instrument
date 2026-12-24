export const DEFAULT_MAX_OUTPUT_TOKENS = 32_000;
// For a side call that answers in a line: a chat's title, a run's verdict. A
// reasoning model spends this budget on thinking before it writes the first
// character, and a turn that hits the ceiling mid-thought returns no text at
// all -- so the number has to cover the reasoning, not the few words that
// follow it. It is a ceiling, and a model that does not reason still stops
// after a line.
export const SHORT_ANSWER_MAX_OUTPUT_TOKENS = 8192;
