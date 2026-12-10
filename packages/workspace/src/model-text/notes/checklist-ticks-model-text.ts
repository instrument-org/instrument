import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { systemNote } from "./system-note";

/** The items of your replies' task lists the user ticked or unticked since you were last told. */
export function checklistTicksModelNote({
  items,
}: SessionMessageDataPart.ChecklistTicksDataPart) {
  const listed = (checked: boolean) =>
    items
      .filter((item) => item.checked === checked)
      .map(({ item }) => JSON.stringify(item))
      .join(", ");
  const ticked = listed(true);
  const unticked = listed(false);
  return systemNote`
    In the checklists of your replies, the user ${[
      ticked && `ticked ${ticked}`,
      unticked && `unticked ${unticked}`,
    ]
      .filter(Boolean)
      .join("; ")}.
  `;
}
