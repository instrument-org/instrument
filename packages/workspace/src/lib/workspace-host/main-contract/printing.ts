import { type WorkspaceInput } from "../../../machines/workspace";
import { type FromMain } from "./from-main";

/** Printing, as the host reaches it through main: a PDF's bytes cross as they are. */
export function printingFromMain({
  client,
}: FromMain): Pick<WorkspaceInput, "printing"> {
  return { printing: client.printing };
}
