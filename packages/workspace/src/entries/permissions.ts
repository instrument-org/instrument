// What a chat asks to use, and what this computer's own protections allow:
// Windows' and macOS's.
export {
  LOCAL_NETWORK_RULES_PATH,
  type LocalNetworkAccess,
  readLocalNetworkAccess,
} from "../lib/mac-local-network";
export { type SandboxOff } from "../lib/native-sandbox";
export { appBundleId } from "../lib/permissions/apps";
export { askTargetName, siteOf } from "../lib/permissions/ask-target";
export { reachedByPermission } from "../lib/permissions/macos-permission-apps";
export { isInPasswordsPlace } from "../lib/permissions/places";
export {
  allowThroughProtection,
  confirmedBlock,
  isOurProgram,
} from "../lib/permissions/windows-protection";
