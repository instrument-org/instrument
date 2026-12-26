/**
 * The tabs of this window that came back as they had been: with the launch,
 * by a reopen, or by an Undo. One of them whose chat is gone closes itself,
 * where a tab the person just opened on that chat says it is gone.
 */
const restored = new Set<string>();

export function noteRestoredTabs(tabs: readonly { id: string }[]) {
  for (const { id } of tabs) {
    restored.add(id);
  }
}

export function wasRestored(tab: string | undefined): boolean {
  return tab !== undefined && restored.has(tab);
}
