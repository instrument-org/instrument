import {
  installPlaces,
  type WorkspacePlaces,
} from "../../src/lib/workspace-places";
import { installProcessWide } from "../../src/lib/process-wide";
import { installReporter } from "../../src/lib/reporter";
import { PERSON_ALLOWS } from "../../src/test/helpers/person-allows";

/**
 * Installs what a start of the workspace would (`startWorkspace`), for a
 * script that reads or writes a workspace's files and starts none: its
 * places, and what the whole process does alike. An error it reports goes
 * nowhere.
 */
export function installForScript(places: WorkspacePlaces): void {
  installPlaces(places);
  installReporter(() => undefined);
  installProcessWide({ files: {}, preferences: PERSON_ALLOWS });
}
