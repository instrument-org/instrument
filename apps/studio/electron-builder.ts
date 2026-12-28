import {
  APP_BUNDLE_ID,
  APP_EXECUTABLE,
  APP_FLAVOR,
  APP_NAME,
  APP_NAME_SLUG,
  APP_PRODUCT_NAME,
  APP_PROTOCOL,
  APP_UPDATER_CACHE_DIR_NAME,
  COMPANY_NAME,
  MAC_BRIDGE_FILES,
  MAC_KEYCHAIN_CHECK,
  NOTIFICATION_SOUNDS,
  PACKAGED_RESOURCES,
  SUPPORT_EMAIL,
  WINDOWS_APP_USER_MODEL_ID,
  WINDOWS_PUBLISHER_NAMES,
} from "@instrument-org/shared";
import dotenv from "dotenv";
import {
  type Configuration,
  type PlatformSpecificBuildOptions,
} from "electron-builder";

import { runAfterPack } from "./electron-builder/after-pack";
import { debUpdateInstallerFiles } from "./electron-builder/deb-update-installer";
import { DMG_LAYOUT } from "./electron-builder/dmg-layout";
import {
  macFileAssociations,
  writeWindowsInstallerScript,
} from "./electron-builder/file-associations";
import { signMacApp } from "./electron-builder/mac-sign";
import { WINDOWS_ENGINE_LIBRARIES } from "./electron-builder/verify-dictation-engine";
import { rewriteMacUpdateZip } from "./electron-builder/mac-update-zip";

if (process.env.CI !== "true") {
  dotenv.config({
    path: [".env.build"],
  });
}

const isPreview = APP_FLAVOR.kind === "preview";

// A preview wears its own color, so it reads as something other than
// Instrument in the Dock, Finder, and a downloads folder before its name does.
// Generated beside the shipping icons by `icons:generate`.
const iconDir = isPreview ? "flavors/preview/" : "";

// What an installer or package manager knows a preview by, so installing one
// puts nothing where Instrument's own files go: the Windows install folder,
// which NSIS takes from `name`, and the Linux executable and package.
const previewPackageName =
  APP_FLAVOR.kind === "preview"
    ? `${APP_NAME_SLUG}-preview-${APP_FLAVOR.name}`
    : undefined;

const publishConfig: PlatformSpecificBuildOptions["publish"] = {
  bucket: "instrument-releases",
  endpoint: process.env.BUILDER_PUBLISH_S3_ENDPOINT,
  provider: "s3",
  region: "auto",
  updaterCacheDirName: APP_UPDATER_CACHE_DIR_NAME,
};

// Merged into Info.plist ahead of `fileAssociations`, which can name
// extensions only. Text and code have too many extensions to list, and one
// content type covers them, since a source file's type conforms to plain text.
// Not `.ts`, which macOS types as an MPEG transport stream. Folders are what
// the Dock icon accepts a dropped folder by; public.folder rather than
// public.directory, which app bundles and other packages conform to.
const macDocumentTypes = [
  {
    CFBundleTypeName: "Text",
    CFBundleTypeRole: "Viewer",
    LSHandlerRank: "Alternate",
    LSItemContentTypes: ["public.plain-text", "public.json"],
  },
  {
    CFBundleTypeName: "Folder",
    CFBundleTypeRole: "Viewer",
    LSHandlerRank: "Alternate",
    LSItemContentTypes: ["public.folder"],
  },
];

/**
 * @see https://www.electron.build/#documentation
 */
const config: Configuration = {
  afterPack: runAfterPack,
  // Each OS is packaged on its own runner, so the platform here is the one
  // being packaged. Windows keeps the identifier its shortcuts and NSIS
  // uninstall entry already carry (WINDOWS_APP_USER_MODEL_ID); Linux packages
  // take nothing from it.
  appId:
    process.platform === "win32" ? WINDOWS_APP_USER_MODEL_ID : APP_BUNDLE_ID,
  appImage: {
    artifactName: "${productName}-${os}-${version}-${arch}.${ext}",
  },
  artifactBuildCompleted: rewriteMacUpdateZip,
  // dugite's git distribution has to sit on the real filesystem to be
  // executable; dugite resolves it by rewriting `app.asar` to
  // `app.asar.unpacked` and gets ENOENT if it was never unpacked.
  //
  // pnpm is forked as a subprocess (`pnpm/bin/pnpm.mjs`) to install task
  // dependencies, so it too must live on the real filesystem. pnpm 11 bundles
  // its own dependencies and ships no top-level native module, so
  // electron-builder's automatic native-module unpacking no longer covers it
  // (pnpm 10 was unpacked as a side effect of its top-level reflink `.node`).
  // Unpack it explicitly; afterPack verifies the entry survived.
  //
  // agent-browser's binary, in its platform package, is spawned as well, and
  // koffi's addon, in its platform package, is loaded from beside its loader.
  // The speech engine's libraries are loaded by the system, which reads no asar.
  asarUnpack: [
    "resources/**",
    "**/node_modules/@agent-browser/cli-*/**",
    "**/node_modules/@koromix/koffi-*/**",
    "**/node_modules/@transcribe-cpp/**",
    "**/node_modules/dugite/git/**",
    "**/node_modules/pnpm/**",
  ],
  // What Get Info on macOS and a file's Properties on Windows show.
  copyright: `Copyright © ${new Date().getFullYear()} ${COMPANY_NAME}`,
  directories: {
    buildResources: "build",
    output: process.env.ELECTRON_BUILDER_OUTPUT_DIR ?? "dist",
  },
  dmg: {
    artifactName: "${productName}-${os}-${version}-${arch}.${ext}",
    // DMG volume icons still use .icns even when the app bundle uses .icon (macOS 26+).
    icon: `${iconDir}icon.icns`,
    // background.png and background@2x.png, which electron-builder joins into
    // one HiDPI TIFF; the window takes the 1x image's size. Drawn by
    // `scripts/generate-dmg-background.ts` around these positions.
    background: "background.png",
    // LZFSE: smaller than the default zlib and as quick to read. LZMA is a
    // fifth smaller again, but copying the app out of it takes a minute.
    format: "ULFO",
    contents: [
      { ...DMG_LAYOUT.appIcon, type: "file" },
      { ...DMG_LAYOUT.applicationsIcon, path: "/Applications", type: "link" },
    ],
    iconSize: DMG_LAYOUT.iconSize,
    iconTextSize: DMG_LAYOUT.iconTextSize,
  },
  // Refuses `--inspect` and SIGUSR1 on the packaged binary, so no other
  // process can start Instrument with a debugger on main and read what
  // safeStorage decrypts. RunAsNode and NODE_OPTIONS stay on: the agent's
  // `node` is this binary in Node mode, and projects lean on NODE_OPTIONS.
  // Flipping a fuse rewrites a page of Electron Framework, which breaks its
  // linker-signed ad-hoc signature. A signed build re-signs it anyway; an
  // unsigned one (`identity: null`, the smoke test) is SIGKILLed on its first
  // fuse read on Apple Silicon unless the ad-hoc signature is reset.
  //
  // The asar is checked against the hash packaging records (Info.plist on
  // macOS, a resource on Windows; Linux has no check), and nothing else is
  // loaded as the app, so code that rewrites app.asar on disk does not run
  // with Instrument's signature and grants on the next launch. Only the asar is
  // covered, not app.asar.unpacked. Anything that edits the asar after
  // packaging makes the app exit at launch; afterPack only reads it.
  electronFuses: {
    // Cookie values on disk are encrypted with the key safeStorage already
    // keeps (the Keychain's "Instrument Safe Storage" on macOS, DPAPI on
    // Windows). A cookie written before stays plain text until its site sets
    // it again, and is read as it is meanwhile. Turning this off again would
    // sign people out, since Chromium drops every cookie of a site with one it
    // cannot decrypt. Linux stays off: an unlocked keyring guards nothing per
    // app, and a launch that can't reach it would drop every site's cookies
    // for good. Each OS is packaged on its own runner, so the platform here
    // is the one being packaged.
    enableCookieEncryption: process.platform !== "linux",
    enableEmbeddedAsarIntegrityValidation: true,
    enableNodeCliInspectArguments: false,
    onlyLoadAppFromAsar: true,
    resetAdHocDarwinSignature: true,
  },
  // NSIS derives the Windows install folder (%LOCALAPPDATA%\Programs\<name>)
  // from package.json `name`, which sanitizes "@instrument-org/studio" into the
  // ugly "@instrument-orgstudio". Override the metadata name so the install
  // folder matches the product name ("Instrument") instead.
  // Chromium carries a locale bundle per language it has ever been translated
  // into, which is ~48MB of the macOS app across 220 `.lproj` directories.
  // Studio's own UI is English-only, so only English survives.
  //
  // The name is region-qualified because the match runs both ways: "en-US"
  // keeps macOS's bare `en.lproj` as well as the `en-US.pak` Windows and Linux
  // ship. electron-builder skips the cleanup entirely rather than leave a
  // locales directory empty, so a name that matches nothing cannot produce an
  // app that fails to boot.
  electronLanguages: ["en-US"],
  extraMetadata: {
    name: previewPackageName ?? APP_NAME,
    // Electron names the userData folder and the keychain's Safe Storage item
    // after this, which is what keeps a preview's state apart from the app's.
    productName: APP_PRODUCT_NAME,
  },
  extraResources: [
    {
      filter: ["**/*"],
      from: "../../registry/skills",
      to: `${PACKAGED_RESOURCES.registry}/skills`,
    },
    {
      filter: ["**/*"],
      from: "../../registry/sites",
      to: `${PACKAGED_RESOURCES.registry}/sites`,
    },
    {
      filter: ["**/*"],
      from: "../../packages/workspace/system-skills",
      to: PACKAGED_RESOURCES.systemSkills,
    },
    // The directory's icons, with how each sits on its plate and the cutouts
    // for a dark one (`icon-looks.ts`), as the build assembled them from the
    // directory package's `services/` (electron.vite.config.ts).
    {
      filter: ["*.svg", "*.webp", "looks.json", "dark/*.webp"],
      from: "../../packages/directory/directory-icons",
      to: PACKAGED_RESOURCES.directoryIcons,
    },
    // The demos Getting started copies into its project's folder
    // (getting-started/demos.ts).
    {
      filter: ["**/*"],
      from: "src/electron-main/getting-started/pages",
      to: PACKAGED_RESOURCES.gettingStartedPages,
    },
  ],
  files: [
    "out/**/*",
    // Build-time records of what each bundle holds, read by afterPack to
    // write the third-party notices (electron-builder/bundled-packages.ts).
    "!out/**/*.bundled-packages.json",
    // The startup budget check's own build and the records it reads
    // (scripts/check-startup-bundle.ts).
    "!out/startup-check/**",
    "!out/**/*.startup-bundle.json",
    "resources/**/*",
    "node_modules/**",
    "!**/node_modules/**/*.md",
    "!**/node_modules/*/{test,__tests__,tests,powered-test,example,examples}",
    "!**/node_modules/.bin",
    // sql.js backs just-bash's `sqlite3`. Only the wasm build's loader and its
    // .wasm are reachable from Node; the asm.js, browser, and debug variants are
    // ~17MB of the package's 18MB and nothing loads them.
    "!**/node_modules/sql.js/dist/{sql-asm*,worker.sql-*,*-debug.*,sql-wasm-browser.*}",
    // Velopack's addon for every system it supports; only x64 Windows loads
    // one, and the others are not executables Windows can check the
    // signature of, which every one in a Windows update must have.
    "!**/node_modules/velopack/lib/native/velopack_nodeffi_{linux,osx,win_arm64,win_x86}*",
    // Only Windows loads Velopack's addon, so it stays out of the others. This
    // sits here and not under `mac.files` or `linux.files`: electron-builder
    // starts a platform's own list of nothing but exclusions from every file in
    // apps/studio, which packs src/ and the source maps.
    ...(process.platform === "win32"
      ? []
      : ["!**/node_modules/velopack/lib/native/**"]),
    // The speech engine reads on the processor on Windows and Linux, and loads
    // every library beside its own, so its 43MB Vulkan one stays out.
    "!**/node_modules/@transcribe-cpp/*/{lib,}ggml-vulkan.*",
    // date-fns resolves its default locale by requiring `locale/en-US`, so
    // that one locale and the builders it shares under `locale/_lib` load
    // whether or not anything asks for a locale by name. Nothing here asks:
    // every call site imports arithmetic or ISO parsing. The other ~110
    // locales and the `cdn` browser bundles beside them are ~6.5MB.
    //
    // Order matters. Each re-include has to follow the exclusion, and the
    // directory itself is re-included by the partial match electron-builder
    // does on directories, which is what lets the walker descend at all.
    "!**/node_modules/date-fns/locale/**",
    "**/node_modules/date-fns/locale/_lib/**",
    "**/node_modules/date-fns/locale/en-US/**",
    "**/node_modules/date-fns/locale/en-US.*",
    // typescript ships only as the optional peer of `run`, the runtime under
    // just-bash's `js-exec`, which strips types with Node's own
    // `stripTypeScriptTypes` and loads the package only on a Node without it.
    // Electron's Node has it, so the package's ~20MB is weight nothing loads.
    "!**/node_modules/typescript/**",
    // just-bash registers its `python3` and `js-exec` only when `new Bash`
    // is given `python` or `javascript`, and create-bash-env.ts passes
    // neither: the agent's python and node are Instrument's own commands.
    // That leaves its CPython wasm and the QuickJS runtime `run` unloaded,
    // along with the `just-bash` CLI and the browser build, since main
    // imports the package root (`dist/bundle/index.js`). ~17MB.
    "!**/node_modules/just-bash/vendor/**",
    "!**/node_modules/just-bash/dist/bin/**",
    "!**/node_modules/just-bash/dist/bundle/browser.js",
    "!**/node_modules/run/**",
    // The extension runtime's workspace packages load only their built dist/.
    "!**/node_modules/electron-chrome-{extensions,web-store}/{src,spec,script,.turbo}/**",
    "!**/node_modules/electron-chrome-{extensions,web-store}/{esbuild.config.js,tsconfig.json}",
    // These two are last among the node_modules rules because a later pattern
    // wins: they have to apply to whatever the package-specific rules above
    // re-included, not be undone by them.
    //
    // Type declarations are never loaded at runtime. The single-star form
    // electron-builder documents only matches a `.d.ts` sitting directly in a
    // `node_modules` directory rather than inside a package, which is nothing.
    "!**/node_modules/**/*.d.{ts,mts,cts}",
    // Packages occasionally publish their own Yarn install state. Nothing
    // reads it, and `.yarn-integrity` below is the only part of it that
    // electron-builder excludes on its own.
    "!**/node_modules/**/.yarn/**",
    "!**/*.map", // someday we may want to keep these for debugging
    "!**/*.{iml,o,hprof,orig,pyc,pyo,rbc,swp,csproj,sln,xproj}",
    "!.editorconfig",
    "!**/._*",
    "!**/{.DS_Store,.git,.hg,.svn,CVS,RCS,SCCS,.gitignore,.gitattributes}",
    "!**/{__pycache__,thumbs.db,.flowconfig,.idea,.vs,.nyc_output}",
    "!**/{appveyor.yml,.travis.yml,circle.yml}",
    "!**/{npm-debug.log,yarn.lock,.yarn-integrity,.yarn-metadata.json}",
    "!**/*.local/**",
  ],
  generateUpdatesFilesForAllChannels: true,
  linux: {
    artifactName: "${productName}-${os}-${version}-${arch}.${ext}",
    // The desktop entry's Categories, so menus list the app under each.
    category: "Office;Network;Utility;",
    executableName: previewPackageName ?? APP_EXECUTABLE,
    // What deb and rpm name as the package's maintainer, `Name <email>`.
    maintainer: `${APP_NAME} <${SUPPORT_EMAIL}>`,
    icon: `build/${iconDir}icons`,
    // A preview runs from where it was unpacked, never installed system-wide.
    // A release ships no tar.gz: nothing updates one, and on Ubuntu it
    // cannot start without a root-owned chrome-sandbox.
    target: isPreview ? ["AppImage", "tar.gz"] : ["AppImage", "deb", "rpm"],
  },
  // electron-builder's own dependencies for each package, which `depends`
  // replaces rather than adds to, plus bubblewrap: the sandbox the agent's
  // programs run in, which they don't run without unless the person allows
  // it (docs/architecture/native-sandbox-off.md).
  deb: {
    depends: [
      "libgtk-3-0",
      "libnotify4",
      "libnss3",
      "libxss1",
      "libxtst6",
      "xdg-utils",
      "libatspi2.0-0",
      "libuuid1",
      "libsecret-1-0",
      "bubblewrap",
    ],
    // The update installer and its polkit action, so the password prompt for
    // an update says what it is for (`DEB_UPDATE_INSTALLER`).
    fpm:
      isPreview || process.platform !== "linux"
        ? []
        : debUpdateInstallerFiles(),
  },
  rpm: {
    depends: [
      "gtk3",
      "libnotify",
      "nss",
      "libXScrnSaver",
      "(libXtst or libXtst6)",
      "xdg-utils",
      "at-spi2-core",
      "(libuuid or libuuid1)",
      "bubblewrap",
    ],
  },
  mac: {
    category: "public.app-category.productivity",
    // Split deliberately. The app's own entitlements carry what the
    // provisioning profile grants; the helpers get the hardened-runtime keys
    // and nothing else. Naming only entitlementsInherit once left both
    // pointing here by default, which put an app-scoped entitlement on all
    // four helpers and produced a build that signed, notarized, and could not
    // launch -- docs/findings/an-entitlement-that-notarizes-and-will-not-launch.md.
    entitlements: isPreview
      ? "build/entitlements.mac.preview.plist"
      : "build/entitlements.mac.plist",
    entitlementsInherit: "build/entitlements.mac.inherit.plist",
    // Both halves of the Mac bridge (lib/mac-native.ts): the helper behind
    // the agent's `calendar` and `contacts` commands and the module main
    // loads, built by `pnpm build:mac-helper` before packaging.
    extraResources: [
      {
        from: `native/mac-helper/.build/bridge/${MAC_BRIDGE_FILES.helper}`,
        to: `${PACKAGED_RESOURCES.bin}/${MAC_BRIDGE_FILES.helper}`,
      },
      {
        from: `native/mac-helper/.build/bridge/${MAC_BRIDGE_FILES.module}`,
        to: `${PACKAGED_RESOURCES.bin}/${MAC_BRIDGE_FILES.module}`,
      },
      // The Seatbelt launcher native commands start through.
      {
        from: `native/mac-helper/.build/bridge/${MAC_BRIDGE_FILES.seatbelt}`,
        to: `${PACKAGED_RESOURCES.bin}/${MAC_BRIDGE_FILES.seatbelt}`,
      },
      // The launcher of the process that copies the workspace's records.
      {
        from: `native/mac-helper/.build/bridge/${MAC_BRIDGE_FILES.recordsCopier}`,
        to: `${PACKAGED_RESOURCES.bin}/${MAC_BRIDGE_FILES.recordsCopier}`,
      },
      // The notification sounds, at the top of the resources folder, where
      // macOS finds one by its file name.
      ...Object.values(NOTIFICATION_SOUNDS).map((file) => ({
        from: `build/sounds/${file}`,
        to: file,
      })),
    ],
    // The keychain check helper the app runs at launch, beside the app's
    // executable, where `mac.sign` gives it the app's own identifier
    // (electron-builder/mac-sign.ts).
    extraFiles: [
      {
        from: `native/mac-helper/.build/bridge/${MAC_KEYCHAIN_CHECK}`,
        to: `MacOS/${MAC_KEYCHAIN_CHECK}`,
      },
    ],
    extendInfo: {
      // A preview claims no document types: installing one must not change
      // what opens a file on the machine it is tried on.
      ...(isPreview ? {} : { CFBundleDocumentTypes: macDocumentTypes }),
      // Must match the Icon Composer bundle name (build/icon.icon).
      CFBundleIconName: "icon",
      // Why the system's own ask names a reason: without these macOS asks for
      // each protected folder with generic text. Each is raised the first time
      // a task is handed the folder.
      NSAppDataUsageDescription: `${APP_NAME} reads another app's files when you ask it to work with them.`,
      // Asked the first time a task reads or adds to each, through the
      // bundled Mac helper behind the agent's `calendar` and `contacts`
      // commands.
      NSContactsUsageDescription: `${APP_NAME} looks people up in your contacts when you ask it to, like an email address or a birthday.`,
      NSCalendarsFullAccessUsageDescription: `${APP_NAME} reads and adds to your calendars when you ask it to, like checking tomorrow or adding a meeting.`,
      NSCalendarsUsageDescription: `${APP_NAME} reads and adds to your calendars when you ask it to, like checking tomorrow or adding a meeting.`,
      NSAppleMusicUsageDescription: `${APP_NAME} reads your music library when you ask it to, like your most played songs or a playlist.`,
      NSPhotoLibraryUsageDescription: `${APP_NAME} finds and copies your photos when you ask it to, like the pictures from a trip.`,
      NSRemindersFullAccessUsageDescription: `${APP_NAME} reads and adds to your reminders when you ask it to, like what is due today or a new reminder.`,
      NSRemindersUsageDescription: `${APP_NAME} reads and adds to your reminders when you ask it to, like what is due today or a new reminder.`,
      // Asked the first time a task controls each app, named in the ask.
      NSAppleEventsUsageDescription: `${APP_NAME} works in this app for you when you ask it to.`,
      NSDesktopFolderUsageDescription: `${APP_NAME} reads and writes files on your Desktop when you ask it to work there.`,
      NSDocumentsFolderUsageDescription: `${APP_NAME} reads and writes files in your Documents when you ask it to work there, and when your ${APP_NAME} folder is there.`,
      NSDownloadsFolderUsageDescription: `${APP_NAME} reads and writes files in your Downloads when you ask it to work there.`,
      // Asked the first time a page in the browser or a task reaches the local network, such as a page's video call.
      NSLocalNetworkUsageDescription:
        "Websites you open and tools for your tasks can use your local network to find and connect to devices.",
      // Asked the first time someone presses the mic to dictate, or a page in the browser asks for it.
      NSMicrophoneUsageDescription: `${APP_NAME} listens when you press the mic to dictate, and when a page you open asks for it, like a video call.`,
      // Asked the first time a page in the browser asks for the camera.
      NSCameraUsageDescription: `${APP_NAME} uses your camera when a page you open asks for it, like a video call.`,
      NSNetworkVolumesUsageDescription: `${APP_NAME} reads and writes files on a network drive when you ask it to work there.`,
      NSRemovableVolumesUsageDescription: `${APP_NAME} reads and writes files on a removable drive when you ask it to work there.`,
    },
    fileAssociations: isPreview ? [] : macFileAssociations,
    gatekeeperAssess: false,
    hardenedRuntime: true,
    // macOS 26+ uses build/icon.icon (compiled to Assets.car); older macOS uses build/icon.icns.
    icon: `${iconDir}icon.icon`,
    notarize: process.env.APPLE_NOTARIZATION_ENABLED === "true",
    // Grants the team-scoped entitlements in entitlements.mac.plist. Without
    // it the system refuses them and the app is killed on exec.
    // A preview goes without: the profile is bound to the shipping bundle id.
    provisioningProfile: isPreview
      ? undefined
      : "build/Instrument_Developer_ID.provisionprofile",
    sign: signMacApp,
    target: ["dmg", "zip"],
  },
  npmRebuild: true,
  nsis: {
    artifactName: "${productName}-${os}-${version}-${arch}.${ext}",
    createDesktopShortcut: "always",
    // The asar is stored uncompressed inside the installer, so a differential
    // update fetches the changed bytes of it rather than the whole compressed
    // member, which any code change rewrites. The installer grows by what
    // compressing the asar would have saved.
    differentialPackage: "store-asar",
    // The installer drawn at the display's scale, and Open With for the
    // types Instrument shows. Not `win.fileAssociations`, whose macro makes
    // the app each extension's default. A preview claims no types, as on macOS.
    include: writeWindowsInstallerScript({ fileAssociations: !isPreview }),
    shortcutName: "${productName}",
    uninstallDisplayName: "${productName}",
  },
  productName: APP_PRODUCT_NAME,
  // The AppImage's static runtime mounts it with whichever fusermount the
  // system has, where the default toolset links libfuse2, which Ubuntu has not
  // installed since 22.04. electron-builder's AppRun adds `--no-sandbox` where
  // Ubuntu closes user namespaces, so a fresh install starts the AppImage as
  // downloaded. 1.0.3 rather than 1.0.2 for electron-builder#9598.
  toolsets: {
    appimage: "1.0.3",
  },
  protocols: [
    {
      // Required for Linux deep linking
      name: APP_NAME,
      schemes: [APP_PROTOCOL],
    },
  ],
  publish: publishConfig,
  win: {
    icon: `${iconDir}icon.ico`,
    signtoolOptions: {
      // The one list the installed build checks a downloaded Setup against:
      // an update is rejected unless it contains the incoming installer's CN
      // verbatim, case included, so a name ships there before any
      // certificate carries it.
      publisherName: WINDOWS_PUBLISHER_NAMES,
      // A preview built without the signing key goes unsigned rather than
      // failing; a release always signs.
      sign:
        isPreview && !process.env.WIN_GCP_KMS_KEY_VERSION
          ? undefined
          : "electron-builder/win-cloud-hsm-sign.js",
      // electron-builder calls `sign` once per algorithm listed here, and
      // win-cloud-hsm-sign.js signs SHA-256 whatever it is asked, so the
      // default pair would sign every file twice.
      signingHashAlgorithms: ["sha256"],
    },
    // electron-builder signs every .exe in app.asar.unpacked and no DLL; the
    // 7-Zip library 7z.exe loads and the speech engine's are signed too, so
    // Smart App Control and AppLocker load them.
    signExts: ["7z.dll", ...WINDOWS_ENGINE_LIBRARIES],
    target: ["nsis"],
  },
};

export default config;
