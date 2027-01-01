// The app catalog and what is offered from it, an app's address, site, icon
// and ways in, and signing in to one.
export { ACCOUNT_NAME_MAX_LENGTH } from "../lib/apps/account-look";
export { isWebAppAddress } from "../lib/apps/app-address";
export { wayOfApp } from "../lib/apps/app-way";
export {
  appCatalogChanges,
  type AppCatalogEntry,
  applyServedAppCatalog,
  catalogEntryForApp,
  catalogEntryIconApp,
  getAppCatalog,
  isDesktopAppOnly,
  isOfferedOn,
  setAppCatalogCountry,
} from "../lib/apps/catalog";
export {
  catalogEntryLocalServer,
  catalogOtherWays,
  directoryKeyWay,
} from "../lib/apps/catalog-setups";
export {
  DIRECTORY_ICON_FILE_PATTERN,
  DIRECTORY_ICONS_DIR_NAME,
  readDirectoryIcons,
} from "../lib/apps/directory-icon";
export {
  catalogEntriesFromBrowser,
  catalogEntryOfferedAt,
  type UsedAddress,
} from "../lib/apps/from-browser";
export { pictureVersion } from "../lib/apps/icon";
export { AppSlugSchema } from "../lib/apps/manifest";
export {
  catalogEntriesOnThisMac,
  catalogMacBundleIds,
} from "../lib/apps/on-this-mac";
export { signInOfState, type SignInPage } from "../lib/apps/sign-in-pages";
export {
  appHomeFor,
  appSiteFor,
  listedKeySite,
  ownApiSite,
} from "../lib/apps/site";
export { connectedAccountsIn } from "../lib/apps/stored-connections";
export {
  catalogSignInKind,
  catalogWayIn,
  hasAccounts,
  offersAnotherAccount,
} from "../lib/apps/way-in";
export { type ChatAppUse } from "../lib/chat/app-use";
export { type MediaSession } from "../lib/chat/sign-in-wake";
export { createLoopbackSignIn } from "../lib/model-access/loopback-sign-in";
