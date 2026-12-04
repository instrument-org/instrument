/**
 * What leads the refusals a call's result ends with when the app's rules
 * refused one of its commands a path and the output the agent reads does not
 * show it, as after `2>/dev/null` or a pipe: without them, a search that could
 * not look reads as one that found nothing.
 */
export const UNSHOWN_REFUSALS_LEAD =
  "Not read, though the output does not show it, so this call says nothing about what is there:";
