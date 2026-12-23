# A Microsoft-signed library added to the app stops every Windows update to it

**Status:** open: the speech engine's Visual C++ runtime is not shipped, checked 2026-12-23.

The speech engine's libraries need three files of Microsoft's Visual C++ runtime: `msvcp140.dll`, `vcruntime140.dll` and `vcruntime140_1.dll`. A Windows without them can't load the engine, so dictation there stays with the account. The plain fix is to ship the three beside the engine, as Microsoft signed them (0.9 MB). It would strand every Windows install.

The app checks a downloaded package before installing it, and the check that runs is the **installed** version's. `judgeUpdatePackage` in [`update-signature.ts`](../../apps/studio/src/electron-main/lib/update-signature.ts) takes a file signed by Microsoft only when `MICROSOFT_SIGNED_FILES` names it, at that path. The list in a release already installed can't be added to, so each one refuses the package, and refuses the next one too, as long as the files are in it. The release's own run of the check doesn't show this: it runs the new list.

Run on the check from v3.1.7 and v3.1.15, a package with the three files is refused, naming each, and the same package without them is taken.

Loading is not the obstacle. With the files copied into the engine's folder in a packaged build on Windows, the engine's process had all three loaded from there and none from `System32`, where it takes them from otherwise.

Adding the names to the list one release ahead doesn't help either. A person who skips that release meets the files with the old list.

## Ways out

- **Build the engine with the runtime inside it** (`/MT`), from transcribe.cpp's source. Nothing of Microsoft's is a file of its own, and every library is signed by us. It takes a Windows build of the engine that someone keeps up.
- **Keep the three files out of what the check reads**, in `app.asar`, and copy them out on this computer before the engine starts. They stay as Microsoft signed them. It goes around a check that is there to stop exactly a file signed by someone else, so it is a decision about that check and not a packaging detail.
- **Sign them again as ours.** Microsoft's terms say the files may not be modified, and it replaces Microsoft's signature.
- **Leave it.** The app finds out that the engine doesn't load before it offers the download, and nobody is shown something that can't work.

Shipping them in any form also needs a Visual Studio license, since Microsoft lets only its licensees pass the runtime on, and terms for the people who use the app that protect it as much as Microsoft's do.
