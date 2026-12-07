import { constants } from "node:fs";

/** `fs.constants` as it is: Node's types list both flags on every system, but Windows has neither. */
const systemFlags = (): { O_NOFOLLOW?: number; O_NONBLOCK?: number } =>
  constants;

/** `O_NOFOLLOW` where the system has it: the open refuses a link. */
export const noFollowFlag = () => systemFlags().O_NOFOLLOW ?? 0;

/** `O_NONBLOCK` where the system has it: the open never waits on a pipe. */
export const nonBlockFlag = () => systemFlags().O_NONBLOCK ?? 0;
