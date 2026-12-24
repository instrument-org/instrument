<div align="center">
  <a href="https://instrument.work/?utm_source=github-readme&utm_content=instrument">
    <img src=".github/assets/readme-banner.png" width="100%" alt="Instrument: AI for everyday work" />
  </a>
  <br />
  <br />
  <p>
    <a href="https://instrument.work/download?utm_source=github-readme&utm_content=instrument"><img alt="Download for Mac, Windows and Linux" src="https://img.shields.io/badge/Download-Mac%20%C2%B7%20Windows%20%C2%B7%20Linux-0e7869?style=for-the-badge&labelColor=0a4a42&color=0e7869" /></a>
    <a href="https://instrument.work/discord"><img alt="Discord" src="https://img.shields.io/badge/Discord-Join-0e7869?style=for-the-badge&labelColor=0a4a42&color=0e7869&logo=discord&logoColor=white" /></a>
    <a href="LICENSE"><img alt="Apache 2.0 license" src="https://img.shields.io/badge/License-Apache%202.0-0e7869?style=for-the-badge&labelColor=0a4a42&color=0e7869" /></a>
    <a href="https://github.com/instrument-org/instrument/commits/main"><img alt="Commits" src="https://img.shields.io/github/commit-activity/t/instrument-org/instrument?style=for-the-badge&labelColor=0a4a42&color=0e7869&label=Commits" /></a>
  </p>
  <p>
    <a href="https://instrument.work/?utm_source=github-readme&utm_content=instrument">Website</a> ·
    <a href="https://instrument.work/download?utm_source=github-readme&utm_content=instrument">Download</a> ·
    <a href="https://instrument.work/whats-new">What's new</a> ·
    <a href="https://instrument.work/discord">Discord</a> ·
    <a href="https://github.com/instrument-org/instrument/discussions">Discussions</a>
  </p>
</div>

## The best AI workspace for everyday work

Instrument puts your ChatGPT, Claude or Grok subscription to use in hundreds of apps, and stores every chat and memory as plain text files on your computer.

<table>
  <tr>
    <td width="50%"><img src=".github/assets/readme-native-files.webp" alt="Instrument with a chat about a Fidelity 1099 beside the Downloads folder" /></td>
    <td width="50%"><img src=".github/assets/readme-native-verizon.webp" alt="Instrument in the dark theme with a chat that got a Verizon late fee taken off" /></td>
  </tr>
  <tr>
    <td><b>The Finder your Mac should have shipped with.</b><br />Chat with your files, and view them in the Files pane.</td>
    <td><b>Open websites right beside your work.</b><br />Your Chrome extensions and passkeys work too.</td>
  </tr>
</table>

- **Hundreds of apps.** If you can sign in to it, Instrument can work in it.
- **Chats, websites and files open as tabs.** Group them by job, set two side by side, and move any of them to a window of its own.
- **Its own browser** works through websites for you, with your Chrome extensions and passkeys.
- **Projects** keep a job's chats, files and instructions in one place, so every chat inside starts out knowing the work.
- **Any model, even mid-chat**: your ChatGPT, Claude or Grok plan, your own API key, a model running on your computer, or Instrument's own plan.

## Your work stays yours

- Your chats, memories and skills are plain files in your Instrument folder. Keep it in iCloud Drive, Dropbox or OneDrive and your work is on every computer you use.
- Delete the folder and they're gone. We never get a copy.
- When you use Instrument's own AI, the model maker sees a request from Instrument, without your name, email or address.

### Telemetry

Once a day, Instrument adds one to a count of copies in use, the same way [Brave counts its users](https://github.com/brave/brave-browser/wiki/Brave%E2%80%99s-Capture-of-Usage-Data). The count includes the app's version, your operating system, when you installed it, your continent (or the US) and whether you're signed in. It doesn't include your chats, your files, your name or your IP address. You can turn it off in Settings › About, and the code is in [`notices.ts`](apps/studio/src/electron-main/lib/notices.ts).

Instrument sends a problem report only when you press Send, unless you've turned on automatic error reports.

The app also gets its updates, news, app directory and model settings from our servers, and Instrument's own AI, web search and dictation go through them. The [privacy policy](https://instrument.work/privacy) covers the rest.

## Community

Forking Instrument or using the code as a reference? [Join the Instrument Discord](https://instrument.work/discord) to talk with the team and other builders about what you're making.

## Support and feedback

Reports and requests start as discussions, not issues. Please pick the matching category, because only Issue Triage asks for the details a bug needs.

- **Something broken?** [Open an Issue Triage discussion](https://github.com/instrument-org/instrument/discussions/new?category=issue-triage).
- **Want a feature, or have an idea?** [Open a Feature Requests, Ideas discussion](https://github.com/instrument-org/instrument/discussions/new?category=feature-requests-ideas).
- **Question, or need help with setup?** [Open a Q&A discussion](https://github.com/instrument-org/instrument/discussions/new?category=q-a).
- **Security vulnerability?** Email `security@instrument.work` rather than filing publicly. See [SECURITY.md](.github/SECURITY.md).

The [issue tracker](https://github.com/instrument-org/instrument/issues) holds work we have accepted; discussions become issues once they reach an actionable conclusion. [CONTRIBUTING.md](CONTRIBUTING.md) has the full routing and what makes a report actionable.

## Development

Prerequisites are in [.agents/setup.md](.agents/setup.md), environment variables in [.agents/env.md](.agents/env.md).

```bash
pnpm studio   # run Studio
pnpm sync     # pull the latest main
```

Both get the checkout ready first (dependencies, the `registry/` submodule, the Mac bridge, `apps/studio/.env.local`), so they are safe to run at any time, on a fresh clone or after a pull. A dev build signs in to the production Instrument API, which is not part of this repository.

[docs/](docs/README.md) covers how the app is built.

## License

Instrument is open source under the [Apache 2.0 license](LICENSE).
