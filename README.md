<div align="center">
  <a href="https://instrument.work">
    <img src=".github/assets/app-icon-stylized.png" width="96" alt="Instrument" />
  </a>
  <h1><a href="https://instrument.work">Instrument</a></h1>
  <p>A calm, powerful, private AI workspace, perfectly at home on your computer.</p>
  <p><a href="https://instrument.work"><b>Download for Mac, Windows and Linux</b></a></p>
</div>

---

Most AI talks about your work. Instrument does it, with real tools: the files on your computer, a browser of its own, and the apps you already use. You can watch it work, step by step.

- **Chats, websites and files open as tabs.** Group them by job, set two side by side, and move any of them to a window of its own.
- **Its own browser** works through websites for you, with your Chrome extensions and passkeys.
- **Projects** keep a job's chats, files and instructions in one place, so every chat inside starts out knowing the work.
- **Any model, even mid-chat**: your ChatGPT, Claude or Grok plan, your own API key, a model running on your computer, or Instrument's own plan.

## Your work stays yours

- Your chats, memories and skills are plain files in your Instrument folder. Keep it in iCloud Drive, Dropbox or OneDrive and your work is on every computer you use.
- Delete the folder and they're gone. We never get a copy.
- The app has no analytics. It checks for updates and news, and sends an error report only if you've switched that on.
- When you use Instrument's own AI, the model maker sees a request from Instrument, without your name, email or address.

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

[Apache 2.0](LICENSE).
