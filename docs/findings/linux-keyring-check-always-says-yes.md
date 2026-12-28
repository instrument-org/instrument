# The Linux keyring check always said yes

**Status:** fixed, checked on Ubuntu 26.04 GNOME 50 (Wayland) and Kubuntu-style Plasma 5.27 (X11) on aarch64. Plasma 6 and a minimal window manager were not run. Found 2026-11-27 reading the code and `dbus-send`'s source.

At launch on Linux, `setup-dbus-env.ts` picks Chromium's `--password-store`. `hasDBusService` asked with `dbus-send ... org.freedesktop.DBus.NameHasOwner string:<name>` and counted a clean exit as yes. But `dbus-send --print-reply` exits 0 after printing any normal reply, `boolean false` included; it exits 1 only when the call itself errors. So wherever a session bus answered, every launch passed `--password-store=gnome-libsecret`, KDE and desktops with no keyring at all included.

## What Chromium does by itself

Electron 45 keeps Chromium's synchronous `os_crypt` (its patch `revert_oscrypt_remove_sync_backend.patch`), and `safeStorage.encryptString` and `decryptString` go through it:

- `SelectBackend` (`key_storage_util_linux.cc`) takes `--password-store` as given, and otherwise goes by desktop: KDE 4, 5 and 6 get `kwallet`, `kwallet5`, `kwallet6`; GNOME, Cinnamon, Deepin, Pantheon, UKUI, Unity, Xfce and COSMIC get `gnome-libsecret`; LXQt and anything else (sway, Hyprland, i3) get `basic_text`.
- There is no fallback between stores. A store that can't be reached leaves no v11 key, so `safeStorage.isEncryptionAvailable()` is false for the launch (Electron counts `basic_text` as unavailable too unless `setUsePlainTextEncryption` is called, which Studio doesn't), while `getSelectedStorageBackend()` still names the store it tried.
- Data is `v10` (a fixed key) or `v11` (the store's key). A `v11` file reads only under the store that wrote it: libsecret's item (`application` = the app's name) and KWallet's entry are different keys.

From Electron 46 the synchronous backend and calls are gone, and what stands in for them reads and writes the same `v10` and `v11` text. `safeStorage.isAsyncEncryptionAvailable()` answers true with no store reached, where `encryptStringAsync` then encrypts with the fixed `v10` key, so Studio encrypts something and reads its tag instead ([`keyring.ts`](../../apps/studio/src/electron-main/lib/keyring.ts)). Read in the source; no Linux desktop has been run on 46.

## What the launch picks

`choosePasswordStore` lists the bus's owned and activatable names. The Secret Service wins wherever it runs or can be started, since earlier builds wrote every key there. KWallet serves the Secret Service unless it is turned off, but registers it only once its daemon runs, and without pam_kwallet the daemon starts on demand; so a KWallet daemon that can start is started, and its own store is used only when it then has no Secret Service. Where the bus answers and has neither, it stays `gnome-libsecret`; where the bus can't be asked, Chromium chooses. After the app loads, `main.log` says `Keyring: <store>, encryption available` or warns that keys and sign-ins are not saved, and Settings › Developer › Secure storage explains whenever encryption is unavailable.

## What the runs showed

- `NameHasOwner string:no.such.name` printed `boolean false` and exited 0 on GNOME.
- GNOME, gnome-keyring running: before and after, `gnome_libsecret`, available. A provider key saved by the build before the fix read back in the build after it.
- Plasma 5.27 with gnome-keyring as the Secret Service (Ubuntu with KDE added): before and after, `gnome_libsecret`; the key carried over. Chromium alone would pick `kwallet5` here and lose it.
- Plasma 5.27 without gnome-keyring, KWallet's Secret Service on, `kwalletd5` not running at login: the build before the fix got `gnome_libsecret` and nothing saved on such a launch, and saved through KWallet's Secret Service on one where `kwalletd5` already ran. Choosing KWallet only because no Secret Service was on the bus yet picked `kwallet5` after a reboot and read that key as gone; starting `kwalletd5` first gives `gnome_libsecret` on every launch, and the key reads.
- Plasma 5.27 with KWallet's Secret Service turned off (`[org.freedesktop.secrets] apiEnabled=false` in `kwalletrc`): before, `gnome_libsecret` and encryption unavailable; after, `kwallet5` and available, with `kwalletd5` running or not, and a saved key read back after a reboot.
- With KWallet turned off as well, the launch comes up `gnome_libsecret` with encryption unavailable, `main.log` warns, and Secure storage explains. Nothing could be saved under KWallet then either, so nothing is lost when it is turned back on.
- KWallet's first use with no wallet puts up its create-a-wallet dialog, and the launch blocks on it for about 25 s and comes up without encryption. The next launch works.
