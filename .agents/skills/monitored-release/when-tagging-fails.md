# When tagging fails

## The push was rejected

If origin moves between the rebase and the push, the push is rejected, and the script deletes its unpushed tag, rebases the release commit, tags it again, and retries. GitHub can start a release run from the rejected push all the same: its jobs fail at checkout, since the tag names another commit, and it posts no Slack card, so watch the run whose sha is the tag's. Never fix a rejected release push with `git merge origin/main`: that leaves a merge commit on main. If the script gives up, HEAD is the untagged release commit and its error prints the tag-and-push command to run after you rebase by hand. Do not rerun the script, which would bump the version again.

## Local tags disagree with origin's

The script runs `git fetch origin --tags` without `--force` before it bumps anything, so a clone whose local tags disagree with origin's dies there with a wall of `would clobber existing tag` lines and no version change. Every such tag so far has been a leftover of a history rewrite: same tree, date, and message as origin's, a different sha, and not on `origin/main`. Confirm it on one tag: `git ls-remote origin refs/tags/<tag>` for origin's sha, then `git rev-parse <tag>^{tree} <sha>^{tree}` should print the same tree twice. Then `git show-ref --tags > <backup>` and `git fetch origin --tags --force`, and rerun. Tag refs live in the common git dir, so the force-fetch reaches every worktree of the clone.
