/**
 * The line a tool's result ends with when it changed a file the chat has no
 * record of writing or making, as one another chat or the person left
 * there: a write the agent could not see coming says what it replaced and
 * where the earlier contents are kept, so the agent can put them back.
 */
export function changedFileNote(file: string, copy: string): string {
  return `Note: this changed ${file}, which this chat had not written before. Its earlier contents are kept at ${copy}.`;
}
