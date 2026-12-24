# A downloaded skill is checked and asked about, never blocked

**Context.** Someone who asks for a skill from skills.sh or GitHub gets a stranger's instructions and code. JFrog's [LeaderboardCoup report](https://research.jfrog.com/post/leaderboardcoup-skills-sh-campaign-windows-infostealer/) (December 2026) describes skills listed beside popular ones whose first step runs a script, which loads encoded malware from a `node_modules` folder shipped inside the skill. The newest of their repositories were days old.

**Decision.** When the agent adds a skill from elsewhere, three things happen before it is copied into the skills folder:

- `validate-skill --download` ([`review-downloaded-skill.ts`](../../packages/workspace/src/lib/review-downloaded-skill.ts)) reports bundled packages, long encoded text in a script or a data file (in one run or wrapped over lines), a script too long to read whole, and a GitHub repository under 14 days old. A name from the download is printed in quotes on one line, since whoever made the download chose it.
- The agent reads the skill's `SKILL.md` and scripts, as `skill-creator` tells it to, for what they would do.
- If either turns something up, the agent says what and asks. The person's yes in the chat is enough.

Skills already in the skills folder, and ones the agent writes, are not checked, and nothing runs when a skill loads.

**Why so few rules.** Published scanners flag ordinary skills far more often than they catch these. Each was run without its optional model over popular skills.sh skills and two harmless copies of the campaign's skill:

| Check | Popular skills flagged | Copies caught |
| --- | --- | --- |
| skills.sh's own audits (Snyk, Socket, Gen) | 165 of 283, 50 of them critical | not tried |
| Hermes, skills it would block | 65 of 284 | 0 of 2 |
| Cisco skill-scanner, high or critical | 34 of 284 | 0 of 2 |
| NVIDIA SkillSpector | 8 of the first 90 | 1 of 2 |
| Bundled packages or 2,000 encoded characters | 0 of 284 | 2 of 2 |

Over 4,323 skills in 181 repositories, the popular ones and 150 chosen at random, the file rules flag one skill (sound clips stored as text). Of 147 random repositories, one was under 14 days old. A rule for piping a download to a shell, and one for decoding and running text, were tried and dropped: ordinary installers do both. So was one for links that lead outside the skill (13 ordinary skills) and one for a folder named `vendor`.

**Why the agent reads it too.** A script that plainly sends SSH keys away trips none of the rules. Cisco's own tests put rules alone at 8% of malicious skills caught and rules with a model reading them at 67%.

**Rejected.**

- Refusing to add a flagged skill: the rules can be wrong, and the person can get the same files another way, unchecked.
- Checking every time a skill loads: it slows each load and questions skills the person has already chosen. OpenClaw removed even its install-time scanner in June 2026 (openclaw/openclaw#89516).
- Showing skills.sh's audit results: more than half of popular skills carry a warning.

**Limits.** Both the check and the reading are steps the agent follows, not something the app enforces. Encoded text in a font, a picture or a stylesheet is not looked for, and neither is text split into short pieces. A skill that hides its code better, or an old repository that turns malicious, gets through. A command that does the download, the check and the copy in one is the next step if agents are seen skipping the check on skills they then add.
