import { type AppUpdaterHandle } from "../lib/create-app-updater";

export interface InitialRPCContext {
  appUpdater: AppUpdaterHandle;
  webContentsId: number;
}
