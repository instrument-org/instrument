import { MACHINE_STATE_FILE_NAME } from "@instrument-org/workspace/launch";
import path from "node:path";

/** Electron-store names of the machine stores, at the root of userData. */
export const MACHINE_PREFERENCES_NAME = "machine-preferences";
/** The file the workspace package reads the device id from, by its electron-store name. */
export const MACHINE_STATE_NAME = path.parse(MACHINE_STATE_FILE_NAME).name;
