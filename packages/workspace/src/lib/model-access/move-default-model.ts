import {
  holdsBackModels,
  WORKSPACE_MACHINE_ENTRIES,
} from "@instrument-org/shared";
import ms from "ms";
import path from "node:path";

import { publisher } from "../../rpc/publisher";
import { updateJsonRecord } from "../json-record-file";
import { report } from "../reporter";
import { modelPicks, recordIn } from "../settings/model-picks";
import { getWorkspaceConfig } from "../workspace-config";
import { type HostedState } from "../workspace-host/main-state/hosted";
import {
  endDefaultModelStandIn,
  isDefaultModelChosen,
  setAccountDefaultModel,
  setDefaultModel,
} from "./default-model";
import { followedModel } from "./followed-model";
import { claudeStatusKnown } from "./model-list";

/**
 * Its field in the machine folder's `agent-state.json`: when the sign-in or
 * sign-out the default last moved for was, in ms.
 */
const FIELD = "defaultModelSignInChange";

/** How long after a move that couldn't be made the next try is. */
const RETRY_MS = ms("1 minute");

/**
 * Moves the default model as the Instrument account changes and as the
 * workspace starts, by the rules in `default-model.ts`:
 *
 * - a sign-in fills it where nothing counts as chosen, and a sign-out, the
 *   person's or the platform's, puts a stand-in in place of one of
 *   Instrument's;
 * - a plan or trial that runs Instrument's models ends a stand-in that lasts
 *   until a plan, and fills it where nothing is stored;
 * - at the start, once Claude Code's status is known, where nothing counts as
 *   chosen, it is Claude's model where Claude Code is signed in, and else one
 *   the connections list, though none is stored while setup still asks
 *   (`setupAsks`), which chooses as each account connects;
 * - where nothing is stored and new chats no longer start on a model picked
 *   on another computer (`followedModel`), as one that can't run here is
 *   picked there, it is one the connections list.
 *
 * It works from the account as `state` has it and not from what happened, so
 * a change that came while this process was down or as the app quit, or whose
 * move couldn't be worked out or saved, is still followed. A sign-in or
 * sign-out is followed once, which `agent-state.json` keeps, so a process
 * started again doesn't move a model picked since. The accounts signed in to
 * here move it as they connect (`connectAccount`). `stop` settles once the
 * move under way is made.
 */
export function startMovingDefaultModel({
  setupAsks,
  state,
}: {
  setupAsks: boolean;
  state: { current(): HostedState };
}): { stop: () => Promise<void> } {
  const file = path.join(
    getWorkspaceConfig().workspaceMachineDir,
    WORKSPACE_MACHINE_ENTRIES.agentState,
  );
  /** The sign-in or sign-out last followed, as `agent-state.json` has it, once that is read. */
  let kept: undefined | { at: number | undefined };
  /** The one last followed, kept yet or not. */
  let followed: number | undefined;
  let isClaudeKnown = false;
  let isDue = false;
  /** Whether new chats started on a model picked on another computer (`followedModel`) as the last move was made. */
  let isOnPickElsewhere = false;
  let isStartFilled = false;
  let isStopped = false;
  let moving: Promise<void> | undefined;
  /** The last failure reported, so one that stands is said once. */
  let reported: string | undefined;
  let timer: NodeJS.Timeout | undefined;

  /** Makes the move of a sign-in or sign-out not followed yet, answering whether none is left to try again. */
  const followSignInChange = async ({
    at,
    to,
  }: NonNullable<HostedState["hosted"]["signInChange"]>): Promise<boolean> => {
    if (to === "signed-out" && !isClaudeKnown) {
      // Until then no Claude account is listed to move to; knowing moves again.
      return true;
    }
    if (!kept) {
      const last = (await recordIn(file))[FIELD];
      kept = { at: typeof last === "number" ? last : undefined };
      followed = kept.at;
    }
    if (at !== followed) {
      const isMade = await setDefaultModel({
        replacing: to === "signed-in" ? "nothing" : "ours",
      });
      if (!isMade) {
        return false;
      }
      followed = at;
    }
    if (at !== kept.at) {
      await updateJsonRecord(file, () => ({ [FIELD]: at }));
      kept = { at };
    }
    return true;
  };

  const fillAtStart = async () => {
    const isClaudeSignedIn = getWorkspaceConfig()
      .getAIProviderConfigs()
      .some(({ type }) => type === "claude-account");
    if (isClaudeSignedIn && !(await isDefaultModelChosen("launch"))) {
      await setAccountDefaultModel({ isFound: true, provider: "claude" });
    }
    await setDefaultModel({
      atLaunch: true,
      leavesUnset: setupAsks,
      replacing: "nothing",
    });
  };

  /** Fills the default once new chats no longer start on a model picked on another computer, answering whether none is left to try again. */
  const fillAfterPickElsewhere = async (): Promise<boolean> => {
    if (modelPicks().inUse("chat-model")) {
      isOnPickElsewhere = false;
    } else if (await followedModel("chat-model")) {
      isOnPickElsewhere = true;
    } else if (isOnPickElsewhere) {
      isOnPickElsewhere = !(await setDefaultModel({ replacing: "unset" }));
      return !isOnPickElsewhere;
    }
    return true;
  };

  /** Makes each move the account and the start call for, answering whether none is left to try again. */
  const makeMoves = async (): Promise<boolean> => {
    if (!modelPicks().isRead("chat-model")) {
      return false;
    }
    const { account, signInChange } = state.current().hosted;
    const isFollowed =
      !signInChange || (await followSignInChange(signInChange));
    if (account) {
      await endDefaultModelStandIn(account);
    }
    const isFilled =
      !account ||
      holdsBackModels(account) ||
      (await setDefaultModel({
        accountState: account.state,
        replacing: "unset",
      }));
    if (isClaudeKnown && !isStartFilled) {
      await fillAtStart();
      isStartFilled = true;
    }
    const isFilledAfterPickElsewhere = await fillAfterPickElsewhere();
    return isFollowed && isFilled && isFilledAfterPickElsewhere;
  };

  const moveWhileDue = async () => {
    clearTimeout(timer);
    let isDone = true;
    while (isDue) {
      isDue = false;
      try {
        isDone = await makeMoves();
      } catch (error) {
        isDone = false;
        const said = String(error);
        if (said !== reported) {
          reported = said;
          report(error, { area: "settings" });
        }
      }
    }
    moving = undefined;
    if (!isDone && !isStopped) {
      timer = setTimeout(move, RETRY_MS).unref();
    }
  };

  // One at a time, and again after one that something changed under.
  const move = () => {
    if (!isStopped) {
      isDue = true;
      moving ??= moveWhileDue();
    }
  };

  const unsubscribe = publisher.subscribe("defaultModel.changed", move);
  move();
  void claudeStatusKnown(getWorkspaceConfig()).then(() => {
    isClaudeKnown = true;
    move();
  });

  return {
    stop: async () => {
      isStopped = true;
      unsubscribe();
      clearTimeout(timer);
      await moving;
    },
  };
}
