/// <reference types="vite/client" />

// oxlint-disable-next-line typescript/no-empty-object-type -- the interface exists to take the env schema's augmentation
interface ImportMetaEnv extends ImportMetaEnvAugmented {
  // Now import.meta.env is totally type-safe and based on your `env.ts` schema definition
  // You can also add custom variables that are not defined in your schema
}

type ImportMetaEnvAugmented =
  import("@julr/vite-plugin-validate-env").ImportMetaEnvAugmented<
    typeof import("../validate-env").default
  >;

interface ViteTypeOptions {
  // Avoid adding an index type to `ImportMetaDev` so
  // there's an error when accessing unknown properties.
  // ⚠️ This option requires Vite 6.3.x or higher
  strictImportMetaEnv: unknown;
}

declare namespace NodeJS {
  interface Process {
    /** Ensures we don't accidentally use process.env for other variables */
    env: {
      /** Windows only: the person's roaming application data folder. */
      APPDATA: string | undefined;
      /** Linux only: the image an AppImage build runs from, set by its runtime. */
      APPIMAGE: string | undefined;
      APPLE_NOTARIZATION_ENABLED: string | undefined;
      ARCH: string | undefined;
      /** scripts/billing-e2e.ts: the local API it drives Studio against. */
      BILLING_BASE_URL: string | undefined;
      BUILDER_PUBLISH_S3_ENDPOINT: string | undefined;
      CI: string | undefined;
      /** Set by Claude Code: its own pid, which the dev supervisor stops a run by once it exits. */
      CLAUDE_PID: string | undefined;
      DEVELOPER_DIR: string | undefined;
      /** Dev only: turn the renderer's HMR and file watcher off. */
      DISABLE_DEV_HMR: string | undefined;
      /** Dev only: keep main and preload at the bytes they booted with. */
      DISABLE_DEV_RELAUNCH: string | undefined;
      /** `true` keeps no spare page guest in any window (`spare-guests.ts`). */
      DISABLE_SPARE_PAGE_GUEST: string | undefined;
      ELECTRON_BUILDER_OUTPUT_DIR: string | undefined;
      ELECTRON_BUILDER_UPDATE_SIGN_KEY: string | undefined;
      ELECTRON_DEV_USER_FOLDER_SUFFIX: string | undefined;
      ELECTRON_ENABLE_CONSOLE_LOGGING: string | undefined;
      ELECTRON_RENDERER_URL: string | undefined;
      FAKE_MICROPHONE: string | undefined;
      FORCE_DEV_AUTO_UPDATE: string | undefined;
      FORCE_FEEDBACK_QUESTION: string | undefined;
      GITHUB_ACTIONS: string | undefined;
      GITHUB_STEP_SUMMARY: string | undefined;
      GITHUB_WORKSPACE: string | undefined;
      HOME: string | undefined; // Only used in workspace
      /** Dev and preview builds only: each minute of the automatic restart's waits becomes a second. */
      IDLE_RESTART_FAST: string | undefined;
      /** Dev only: stage a made-up update and install it by restarting the same build. */
      IDLE_RESTART_SIMULATE: string | undefined;
      /** Dev only: the address that says what a download's code stands for, in place of the website's. See lib/page-after-setup.ts. */
      INSTRUMENT_DOWNLOAD_LOOKUP: string | undefined;
      /** Dev only: the name of the file the app was downloaded as, which a first launch reads. See lib/page-after-setup.ts. */
      INSTRUMENT_DOWNLOAD_NAME: string | undefined;
      /** Windows only: the person's local application data folder. */
      LOCALAPPDATA: string | undefined;
      /** Set on the login shell that reads the person's PATH, to when the read began; a launch carrying it during the read exits. See packages/workspace/src/lib/shell-path-probe.ts. */
      INSTRUMENT_SHELL_PATH_PROBE: string | undefined;
      /** A copy started for testing: an absolute path for its own folder, or `1` to keep this computer's data. See packages/workspace/src/lib/test-copy.ts. */
      INSTRUMENT_TEST_COPY: string | undefined;
      /** Test seam, preview builds only: the update feed a preview checks, which turns its updater on. */
      INSTRUMENT_TEST_UPDATE_FEED: string | undefined;
      /** Test seam, set when a Windows build is made, never for a release: the Velopack feed it reads. */
      INSTRUMENT_VELOPACK_FEED_URL: string | undefined;
      /** scripts/billing-e2e.ts: the internal repo's apps/api checkout. */
      INSTRUMENT_API_DIR: string | undefined;
      /** Dev only: shrinks every model's context window to this many tokens. */
      INSTRUMENT_CONTEXT_LENGTH_OVERRIDE: string | undefined;
      /** Evals only: treats every model as priced higher from this many prompt tokens. */
      INSTRUMENT_PRICE_STEP_OVERRIDE: string | undefined;
      /** Evals only: the notes sent to no model, by name (`eval run --without`). */
      INSTRUMENT_WITHHELD_NOTES: string | undefined;
      /** `0` opens no channel for a script's `instrument`, as the evals' bash-only arm does. */
      INSTRUMENT_SCRIPT_CHANNEL: string | undefined;
      /** Dev only: set by scripts/dev-supervisor.mjs, which restarts electron-vite on request. */
      INSTRUMENT_DEV_SUPERVISOR: string | undefined;
      /**
       * Development builds only: pins the network status the window's corner
       * shows, `offline` or `instrument-unreachable`. See
       * electron-main/lib/network-status.ts.
       */
      INSTRUMENT_NETWORK_STATUS: string | undefined;
      /**
       * Development builds only: a file whose text, `normal`, `low` or
       * `critical`, is read as the system's memory level in its place. See
       * electron-main/browser-view/memory-level.ts.
       */
      INSTRUMENT_MEMORY_LEVEL_FILE: string | undefined;
      /**
       * Development builds only: a folder of the instance's own for its crash
       * and hang diagnostics, set by studio-drive for an instance on the
       * developer's application data. See electron-main/lib/diagnostics-dir.ts.
       */
      INSTRUMENT_DIAGNOSTICS_DIR: string | undefined;
      /**
       * Development builds only: the port the workspace host process opens
       * its V8 inspector on, set by `studio-drive boot --inspect-host`. See
       * electron-main/lib/workspace-host.ts.
       */
      INSTRUMENT_INSPECT_HOST: string | undefined;
      /**
       * In a test copy only: how often main reads every process's CPU, in
       * milliseconds, in place of once a minute. See
       * electron-main/lib/process-cpu.ts.
       */
      INSTRUMENT_CPU_READ_MS: string | undefined;
      /**
       * In a test copy only: a startup stage to crash the main process at,
       * natively, right after its line is written. See
       * electron-main/lib/startup-stages.ts.
       */
      INSTRUMENT_CRASH_AT_STAGE: string | undefined;
      /**
       * Development builds only: `1` opens the recovery window after two
       * launches in a row that died while starting, as a packaged build does.
       * See electron-main/lib/startup-stages.ts.
       */
      INSTRUMENT_RECOVERY_WINDOW: string | undefined;
      /**
       * Development builds only: `true` when studio-drive copied the
       * developer's sign-in in, so signing out forgets it without ending the
       * session. See electron-main/auth/client.ts.
       */
      INSTRUMENT_SHARED_SESSION: string | undefined;
      /** `0` keeps every pipeline stage on the buffered path, for comparing it with streaming between native commands. */
      INSTRUMENT_NATIVE_PIPES: string | undefined;
      /**
       * The folder standing for the home folder where every workspace's work
       * folders go: studio-drive sets it for a seeded or clean-room instance.
       * See packages/workspace/src/lib/work-folders.ts.
       */
      INSTRUMENT_DATA_HOME: string | undefined;
      /**
       * Dev only: what setup's launch account checks answer (`ready`,
       * `no-plan`, `out-of-usage`, `signed-out`) in place of a real check.
       * See electron-main/lib/setup-facts.ts.
       */
      INSTRUMENT_ACCOUNT_CHECK: string | undefined;
      /** Dev only: the notification status the Mac bridge answers in place of macOS's (`notificationStatus`). */
      INSTRUMENT_NOTIFICATION_STATUS: string | undefined;
      /**
       * Dev only, beside `INSTRUMENT_NOTIFICATION_STATUS`: how the prompt
       * answers (`allowed`, `denied`), or `clicked` for allowed with the test
       * notification clicked at once (`requestNotifications`, `showTestNotification`).
       */
      INSTRUMENT_NOTIFICATION_ANSWER: string | undefined;
      /**
       * Development builds only: how macOS answers when a page's location is
       * asked for (`allowed`, `denied`), which shows no prompt there.
       */
      INSTRUMENT_LOCATION_ANSWER: string | undefined;
      INSTRUMENT_LOCATION_AT: string | undefined;
      /**
       * Development builds only: the platform API this launch talks to, over
       * the build's and the one chosen in Settings. See setup-environment.ts.
       */
      INSTRUMENT_PLATFORM_API: string | undefined;
      /** Build time only: names a preview build, inlined by electron.vite.config.ts. */
      INSTRUMENT_PREVIEW_NAME: string | undefined;
      /**
       * Pins this process to one workspace, by registered id or absolute path,
       * without changing which one the app opens next. See lib/workspaces.ts.
       */
      INSTRUMENT_WORKSPACE: string | undefined;
      /** Where the process keeping the computer awake is found, for the program that changes this computer's settings. */
      INSTRUMENT_STAY_AWAKE_FILE: string | undefined;
      /** CI only, on a landing's run: the files the landing changes, one per line (ci.yml). */
      LANDING_CHANGED_FILES: string | undefined;
      MAIN_VITE_APP_API_BASE_URL: string | undefined;
      /** Tests only: how many random merges `doc-sync.test.tsx` tries. */
      MERGE_SEEDS: string | undefined;
      NODE_ENV: string | undefined;
      /** Windows only: where OneDrive keeps its folder, set by OneDrive. */
      OneDrive: string | undefined;
      /** Windows only: the work or school account's OneDrive folder. */
      OneDriveCommercial: string | undefined;
      /** Windows only: the personal account's OneDrive folder. */
      OneDriveConsumer: string | undefined;
      PATH: string | undefined;
      /** Dev only: a proxy for all of Chromium's traffic (`socks5://127.0.0.1:25344`). See setup-environment.ts. */
      PROXY_SERVER: string | undefined;
      /** Dev only: the port electron-vite gives the Electron child for CDP. */
      REMOTE_DEBUGGING_PORT: string | undefined;
      /** The person's login shell, read for its PATH when the passwd entry names none. */
      SHELL: string | undefined;
      SIGNTOOL_PATH: string | undefined;
      /** Dev only: `true` passes over setup's AI provider step. */
      SKIP_AI_SETUP: string | undefined;
      SKIP_ONBOARDING: string | undefined;
      /** Smoke test only: a packaged app's output folder to test instead of building one. */
      SMOKE_TEST_DIST_DIR: string | undefined;
      /** Dev only: the DEV_INSTANCE_COLORS name studio-drive marked this instance with. */
      STUDIO_DRIVE_COLOR: string | undefined;
      /** Dev only: why studio-drive launched this instance. */
      STUDIO_DRIVE_PURPOSE: string | undefined;
      /** Dev only: studio-drive's record for this instance, touched by every command, which the dev supervisor's idle limit reads. */
      STUDIO_DRIVE_SESSION_FILE: string | undefined;
      /** Dev only: `1` to let an instance studio-drive holds off screen play sound. */
      STUDIO_DRIVE_SOUND: string | undefined;
      /** Dev only: `1` to put the menu bar or tray icon up in an instance studio-drive holds off screen. */
      STUDIO_DRIVE_TRAY: string | undefined;
      /** Dev only: `1` when studio-drive booted this instance with its windows on screen (`--visible`). */
      STUDIO_DRIVE_VISIBLE: string | undefined;
      /** Dev only: the lowest electron-log level the terminal shows; `warn` when unset. */
      STUDIO_LOG_LEVEL: string | undefined;
      /** Dev only: `1` when studio-drive booted this instance with its own macOS privacy grants (`--own-privacy`). */
      STUDIO_OWN_PRIVACY: string | undefined;
      /** Set by Windows: the drive it runs from, such as `C:`. */
      SystemDrive: string | undefined;
      /** Set by Windows: its own folder, such as `C:\Windows`. */
      SystemRoot: string | undefined;
      TARGET_PLATFORM: string | undefined;
      /** The time zone; the host sets and deletes it to read its zone again (`followTimeZone`). */
      TZ: string | undefined;
      /** How many threads Node's file I/O pool has; read once, when the pool starts (`thread-pool.ts`). */
      UV_THREADPOOL_SIZE: string | undefined;
      /** scripts/velopack-pack.ts on a test host: the command that signs the files vpk puts, quoted, in place of `{{file}}`, with a stand-in certificate. */
      VELOPACK_TEST_SIGN_TEMPLATE: string | undefined;
      /** Set by a Wayland compositor; the first sign of a Wayland session. */
      WAYLAND_DISPLAY: string | undefined;
      WIN_CERT_PATH: string | undefined;
      /** Where the speech engine's library is, in place of its own search. */
      TRANSCRIBE_LIBRARY: string | undefined;
      WIN_GCP_KMS_KEY_VERSION: string | undefined;
      WIN_TIMESTAMP_URL: string | undefined;
      XDG_CURRENT_DESKTOP: string | undefined;
      /** Where Linux keeps a person's settings, the autostart folder among them; `~/.config` when unset. */
      XDG_CONFIG_HOME: string | undefined;
      XDG_DATA_DIRS: string | undefined;
      /** Where Linux keeps a person's data, the Trash among it; `~/.local/share` when unset. */
      XDG_DATA_HOME: string | undefined;
      /**
       * Set by the session manager. The second Wayland signal, for a launch
       * context that carries it while dropping `WAYLAND_DISPLAY`.
       */
      XDG_SESSION_TYPE: string | undefined;
    };
  }
}
