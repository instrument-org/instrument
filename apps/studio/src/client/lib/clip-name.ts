/** How a call that makes a video starts to say so: "Making the tree sale clip". */
const MAKES =
  /^(?:making|creating|generating|producing)\s+(?:an?|the|your)\s+/i;

/**
 * What to call a clip in a line that stands for it: what its call said it was
 * making where it says so, else `otherwise`.
 */
export function clipName({
  explanation,
  otherwise,
}: {
  explanation?: string | undefined;
  otherwise: string;
}): string {
  const named =
    explanation !== undefined && MAKES.test(explanation)
      ? explanation.replace(MAKES, "").replace(/[.…]+$/, "")
      : "";
  return named === ""
    ? otherwise
    : `${named.charAt(0).toUpperCase()}${named.slice(1)}`;
}
