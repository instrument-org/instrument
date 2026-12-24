# Git uses the gh sign-in for github.com

**Context.** Git ran with no credentials at all ([2026-07-21](2026-07-21-git-without-user-credentials.md)), so a chat could commit to a person's repository and not push it, or read a private one. Since then `gh` can be connected as an app, and runs with the token the person's own `gh` prints. A chat with `gh` connected can already change anything on GitHub the person can, through `gh api`.

**Decision.** The `git` shell command uses that same token for `https://github.com`, once `gh` is connected. Connecting `gh` is the go-ahead; there is no second card for a push. An ssh address on github.com goes over https for the run, since ssh stays closed to git. Where git needed a sign-in and had none, a note says what to connect.

**What stays closed.** The person's own credential helper, `~/.git-credentials`, the Keychain and ssh keys. The agent still can't set a credential helper, and the token answers for one host.

**What it opens.** A push reaches every repository the person's `gh` can write to, force-push included. A repository's own hooks run during a push and can read the token, inside the sandbox.

**Rejected.**

- The person's own git credential helper: `git credential fill` prints whatever it holds, for every host.
- Forwarding the ssh agent: it grants every host the keys reach.
- Write access on Instrument's GitHub App: everyone connected has to approve again. It is the way to reach people who don't have `gh`, once pushing has proved itself.

**Limits.** github.com only: no GitHub Enterprise, GitLab or Bitbucket. A script that runs `git` itself gets no sign-in. A person whose global git config sends https addresses on github.com to ssh (`url.git@github.com:.insteadOf`) still meets the ssh refusal, since git applies one rewrite and theirs comes first.
