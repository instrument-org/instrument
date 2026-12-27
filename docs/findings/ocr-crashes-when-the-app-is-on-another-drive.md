# `darkline ocr` crashes when the app is on another drive

On a Mac, `darkline ocr` run by the agent ends with SIGSEGV when the `darkline` program itself is on an external drive. The same command works outside the sandbox, and in the sandbox when the program is on the startup disk, wherever the PDF is.

**Cause.** The sandbox closes other drives until the person says yes. The program still starts, but Apple's Vision framework starts Metal, which asks for the running program's bundle, gets nothing because its folder cannot be read, and uses the empty answer. The crash report shows `CFBundleCopyBundleURL` under `MTLCopyAllDevices`.

**Who meets it.** Someone who keeps Instrument on an external drive, and a checkout on one: an eval there scores OCR as broken when it is not.

**What would fix it.** Letting the sandbox read the folder of the app's own programs wherever the app is.
