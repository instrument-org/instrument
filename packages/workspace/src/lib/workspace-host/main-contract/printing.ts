import { type WorkspacePrinting } from "../../printing/workspace-printing";
import { type FromMain } from "./from-main";

/** Printing, as the host reaches it through main: a PDF's bytes cross as they are. */
export function printingFromMain({ client }: FromMain): WorkspacePrinting {
  return client.printing;
}
