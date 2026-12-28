# The feedback question

The app asks one question on a small card at the sidebar's foot: how someone would feel if they could no longer use it. The answer is the product-market-fit question other products ask, so the share answering "Very disappointed" can be read against theirs. Settings › About › Ask for feedback (`offerFeedback`) turns it off, along with a chat's card asking how it went and the agent's offer to report a problem.

## When it is up

Main decides (`apps/studio/src/electron-main/lib/feedback-question.ts`) and keeps what it needs in the machine's `notices` store under `feedbackQuestion`, so it is asked once per computer whichever workspace is open. Only an installed release asks: a development run, a preview build and a test copy never do (`testSource` in `lib/test-source.ts`), unless started with `FORCE_FEEDBACK_QUESTION=true` to work on the card. The same rule covers a chat's card asking how it went (`mayAskForFeedback`). Someone who uses several computers is asked on each ([the finding](../findings/feedback-is-asked-on-each-computer.md)).

- **Due** on the third day of use. A day counts once a window of the app has the keyboard on it, and days need not be in a row. A copy installed a week or more before its days were counted is taken to be past its first two.
- **Checked** as the app first comes to the front in a launch, and a few seconds after each chat finishes. A day on which a chat's own card asked how it went is skipped.
- **After the What's new card.** The two share one place, and the card goes first (`WhatsNewCard`'s `otherwise`). Once it is opened or closed, the question waits for the next launch.
- **Away for 90 days** after an answer, after ×, and after three more days of use with no answer. Those days count only from when the card was on screen.

## The answers

The question's three answers are a scale and keep their order. Very disappointed is followed by what the person would miss most, four parts of the app in an order drawn each time, since the first of a list is picked more often, with a box for their own words last. The other two are followed by a box asking what would make the app better. Pressing an answer sends it at once, so leaving at the follow-up loses nothing.

Each is a feedback report with the surface `sidebar-question`, the pick's id in `answer` (`shared/feedback-question.ts`), and no chat, log or picture. The follow-up names the first report in `answer_to`. The reports service files them as archived, since nobody has to resolve one, and counts `answer` on its event. A report that can't be sent is kept for up to 30 days and sent the next time the app is used, first answer before follow-up.
