/**
 * The settings the workspace keeps itself (`settings-store.ts`), as a chat
 * reads them with `instrument settings` beside the app's own. Each has a row
 * in the app's Settings with the same id, where its link opens.
 */
export const WORKSPACE_SETTINGS = {
  "suggest-next-message": {
    changeable: true,
    detail:
      "After each reply, a few next messages the user might send are offered under it, which adds a little to their AI usage. One choice for every computer that shares this workspace.",
    title: "Suggest a next message",
  },
} as const;
