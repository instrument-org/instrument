import { draftsAtom, resetDrafts } from "@/client/drafts/store";
import { type Draft, type DraftStageRequest } from "@/shared/drafts";
import { getDefaultStore } from "jotai";
import { vi } from "vitest";

interface Written {
  path: string;
  size: number;
}

/**
 * Main copying the files a window lends it, for a test with no main: each is
 * on its draft while it is copied, and what the draft was given once `land`
 * is called. A file asked for again joins its copy.
 */
export function copyByMain() {
  const copies = new Map<
    string,
    { land: () => void; written: Promise<Written> }
  >();
  const change = (id: string, update: (draft: Draft) => Draft) => {
    resetDrafts(
      getDefaultStore()
        .get(draftsAtom)
        .map((draft) => (draft.id === id ? update(draft) : draft)),
    );
  };
  return {
    land: () => {
      for (const { land } of copies.values()) {
        land();
      }
    },
    stage: ({ content, draftId, itemId, name }: DraftStageRequest) => {
      const underWay = copies.get(itemId);
      if (underWay || !("path" in content)) {
        return underWay?.written ?? Promise.reject(new Error("Not by path"));
      }
      const file = { mediaType: "video/quicktime", name, size: 5 };
      // Heard a turn later, as main's answer to a window is.
      setTimeout(() => {
        change(draftId, (draft) => ({
          ...draft,
          copying: [{ ...file, from: content.path, id: itemId }],
        }));
      });
      const at = `/drafts/${draftId}/${name}`;
      let land = () => {};
      const written = new Promise<Written>((resolve) => {
        land = () => {
          change(draftId, ({ copying: _copying, ...draft }) => ({
            ...draft,
            attached: [
              ...(draft.attached ?? []),
              { ...file, kind: "file", path: at },
            ],
          }));
          resolve({ path: at, size: 5 });
        };
      });
      copies.set(itemId, { land, written });
      return written;
    },
  };
}

/** Pastes a video into `box` from where Messages keeps it, which only lends it. */
export function pasteLent(box: Element | null, name: string) {
  vi.spyOn(window.api, "getFilePath").mockReturnValue(
    `/Users/mac-user/Library/Messages/Attachments/ab/${name}`,
  );
  const pasted = new DataTransfer();
  pasted.items.add(new File(["video"], name, { type: "video/quicktime" }));
  box?.dispatchEvent(
    new ClipboardEvent("paste", { bubbles: true, clipboardData: pasted }),
  );
}
