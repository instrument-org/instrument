import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { systemNote } from "./system-note";

/** The items of your replies' task lists the user ticked, unticked or wrote on since you were last told. */
export function checklistTicksModelNote({
  items,
}: SessionMessageDataPart.ChecklistTicksDataPart) {
  const listed = (checked: boolean) =>
    items
      .filter((item) => !item.note && item.checked === checked)
      .map(({ item }) => JSON.stringify(item))
      .join(", ");
  const ticked = listed(true);
  const unticked = listed(false);
  // Told with where its box stands, since the box may not have moved.
  const written = items
    .flatMap(({ checked, item, note }) =>
      note
        ? [
            `${JSON.stringify(note)} on ${JSON.stringify(item)}, which is ${checked ? "ticked" : "unticked"}`,
          ]
        : [],
    )
    .join(", ");
  return systemNote`
    In the checklists of your replies, the user ${[
      ticked && `ticked ${ticked}`,
      unticked && `unticked ${unticked}`,
      written && `wrote ${written}`,
    ]
      .filter(Boolean)
      .join("; ")}.
  `;
}
