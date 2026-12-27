// The workspace's devices: this one's id, and the files each device keeps of
// its name, folders, status and notices.
export { osName } from "../lib/get-system-info";
export {
  DEVICE_FILE_NAME,
  readComputerForm,
  readComputerName,
  readDeviceFile,
  whenWorkspaceHasOtherDevice,
  whenWorkspaceHasPhone,
  writeDeviceFile,
} from "../lib/records/device-file";
export {
  type DeviceId,
  DeviceIdSchema,
  newDeviceId,
} from "../lib/records/device-id";
export {
  dropOldDeviceNotices,
  NOTICE_FRESH_MS,
  writeDeviceNotice,
} from "../lib/records/device-notices-file";
export {
  addressOnThisComputer,
  type ComputerPlaces,
  readOtherDevicePlaces,
} from "../lib/records/device-places";
export {
  DEVICE_STATUS_HEARTBEAT_MS,
  type DeviceStatus,
  isSameDeviceStatus,
  readDarkWake,
  writeDeviceStatusFile,
  writeDeviceStatusFileSync,
} from "../lib/records/device-status-file";
export { watchDevices } from "../lib/synced-store/watch-devices";
