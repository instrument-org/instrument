import { type WindowAction } from "@/client/lib/actions";
import {
  applyBookmarkOps,
  type BookmarkOp,
  type Bookmarks,
} from "@/shared/bookmarks";

/**
 * What the action log keeps of one batch of the person's changes to the
 * bookmarks: the bookmarks it added, and the ones it removed, a removed
 * folder's among them. One is named by its title, several by how many. A
 * move, a new name or address and a folder by itself are not kept.
 */
export function loggedBookmarkChanges(
  before: Bookmarks,
  ops: readonly BookmarkOp[],
): WindowAction[] {
  const after = applyBookmarkOps(before, ops);
  const onlyIn = (one: Bookmarks, other: Bookmarks) => {
    const others = new Set(other.bookmarks.map((each) => each.id));
    return one.bookmarks.filter((each) => !others.has(each.id));
  };
  return (
    [
      ["added", onlyIn(after, before)],
      ["removed", onlyIn(before, after)],
    ] as const
  ).flatMap(([did, changed]): WindowAction[] => {
    const [first] = changed;
    if (first === undefined) {
      return [];
    }
    return changed.length === 1
      ? [
          {
            did,
            kind: "change",
            name: first.title === "" ? first.url : first.title,
            thing: "bookmark",
          },
        ]
      : [
          {
            did,
            kind: "change",
            name: `${changed.length.toString()} bookmarks`,
            thing: "bookmarks",
          },
        ];
  });
}
