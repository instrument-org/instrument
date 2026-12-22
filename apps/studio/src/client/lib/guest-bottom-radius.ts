/**
 * The bottom corners of the frame `element` sits in, as that frame says them
 * through `--guest-bottom-radius` ("left [right]"), square where none does.
 */
export function guestBottomCorners(element: Element) {
  const said =
    getComputedStyle(element)
      .getPropertyValue("--guest-bottom-radius")
      .trim() || "0px";
  const [bottomLeft = said, bottomRight = bottomLeft] = said.split(/\s+/);
  return { bottomLeft, bottomRight };
}

/**
 * A frame's corner radii, one or several, as a page drawn over it outside the
 * app's zoom takes them; undefined for none said. No spaces inside a
 * radius, since the list is split on them.
 */
export function zoomedRadius(radii: string, zoom: number): string | undefined {
  const said = radii.trim();
  return said === "" || zoom === 1
    ? said || undefined
    : said
        .split(/\s+/)
        .map((radius) => `calc(${radius}*${String(zoom)})`)
        .join(" ");
}
