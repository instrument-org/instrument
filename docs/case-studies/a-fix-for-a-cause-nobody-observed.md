# We fixed the developer tools popup for a cause we had not observed, and a new user still got it

**Lesson:** Before fixing a symptom, record which program actually triggers it, and keep a check that confirms the fix reaches that program.

**Covers:** 2026-07-22 to 2026-10-13

## What we believed

On a Mac without Apple's developer tools, macOS can show a dialog asking to install them.

We believed it would come from installing the code packages a skill (instructions and tools a chat loads for a job) needs. When a package has no ready-made copy, the installer compiles one, and on such a Mac the program at the compiler's usual place is a stand-in that asks for the developer tools. The first fix (`c410e08250`) set the two variables that name the compiler to a program that always fails.

Every step of that theory is true on its own, so it was a reasonable one. The commit records no observation of which program had raised it.

## What happened

The fix shipped in 1.4.1, and a new user on that release got the dialog on their first task.

This time we logged every call to a stand-in while running the real skill installs. Nothing in the reported path compiled anything. The caller was the Python installer, adjusting a library file with a different developer tool just after unpacking Python. The dialog in the user's screenshot named the same tool. There are 95 such stand-ins (first counted as about 110), and the compiler variables influence 4 of them.

The second fix (`d9eaf9f049`) set one variable that makes all of them fail without asking, and the logging became an automated check (`8f3c075270`).

On October 11 an unrelated security change limited the programs a chat runs to a short list of approved variables (`913a9fc75f`). Ours was not on the list, so the Python installer stopped receiving it, and the dialog appeared on a test Mac without the tools (`fd715c8fc7`). The automated check missed this because it asked only whether the app would choose to set the variable, without looking at whether each program received it (`b5d4c92649`).

With that repaired, a program started with its variables cleared still raised the dialog, in both of the ways we tried (`518e0325ee`). The lasting fix blocks the one macOS service that shows the dialog, for every command in the app's sandbox. On the test Mac it held alone for 95 of 95 stand-ins, so most of the earlier protection was removed (`d469ea5afb`).

## What we would do next time

- Log the calls that could cause the symptom and run the real task before choosing a fix.
- When many programs can cause it, block a step they all pass through.
- Check the protection inside the program that needs it, and confirm the check fails when the protection is removed.
- Test on a machine in the affected state. Both October failures were seen on one, a test the July write-up had listed as still open.

## What this does not show

- The record does not say whether anyone had seen the dialog before the first fix.
- One user's report prompted the second fix. How many people lack the tools is unknown.
- The final version was not tested as a whole on a Mac without the tools; only the block was. Programs outside the sandbox are not covered by it.

## Sources

- Commits: `c410e08250`, `d9eaf9f049`, `8f3c075270`, `913a9fc75f`, `fd715c8fc7`, `b5d4c92649`, `518e0325ee`, `d469ea5afb`
- [Loading a Python skill popped the macOS Command Line Tools installer](../findings/macos-command-line-tools-dialog.md), whose July version is in `8f3c075270`
