import { addBookmarkModalAtom } from "@/client/atoms/add-bookmark-modal";
import { BookmarkEditor } from "@/client/components/window/bookmark-editor";
import { useAtom } from "jotai";

/** The bookmark editor a link's Add Link to Bookmarks… opens. Reads `addBookmarkModalAtom`. */
export function AddBookmarkModal() {
  const [asked, setAsked] = useAtom(addBookmarkModalAtom);
  if (!asked) {
    return null;
  }
  return (
    <BookmarkEditor
      bookmark={asked.bookmark}
      isNew={asked.isNew}
      key={asked.bookmark.id}
      onClose={() => {
        setAsked(null);
      }}
    />
  );
}
