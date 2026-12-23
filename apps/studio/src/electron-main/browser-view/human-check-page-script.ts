// The script that reads whether a guest page asks for a human check, kept free
// of imports so a real-browser test can run it against a real DOM.

/** What the script answers about the document it ran in. */
export const PAGE_SHOWS = ["blank", "challenge", "content", "puzzle"] as const;

/**
 * Runs in the guest's main frame, in an isolated world of its own. It answers
 * one of these and never any of the page's text, so nothing the page says
 * reaches the agent this way:
 *
 * - `challenge`: the page is there to check for a person. Its address is one a
 *   site keeps for that, or it shows the frame or box of a service that stops
 *   visitors.
 * - `puzzle`: a picture puzzle is up over a page that is otherwise the site's.
 * - `blank`: nothing a person could see yet, as between two steps of a check.
 * - `content`: anything else. A form with a captcha box in it is one of these,
 *   since the box waits there on every visit.
 *
 * It reads no words, which would hold in one language and would match a page
 * written about captchas.
 */
export const HUMAN_CHECK_SOURCE = String.raw`() => {
  const shown = (el) => {
    const box = el.getBoundingClientRect();
    if (box.width < 20 || box.height < 20) return false;
    const style = getComputedStyle(el);
    return style.visibility === "visible" && Number(style.opacity) > 0;
  };
  const shows = (...selectors) =>
    [...document.querySelectorAll(selectors.join(", "))].some(shown);
  const { hostname, pathname } = location;
  const on = (site) => hostname === site || hostname.endsWith("." + site);
  const words = document.body ? document.body.innerText.trim().length : 0;

  // LinkedIn's sign-in pages are under /checkpoint/ too, beside its checks.
  if (pathname.startsWith(on("linkedin.com") ? "/checkpoint/challenge" : "/checkpoint/") ||
      pathname === "/errors/validateCaptcha" ||
      (pathname.startsWith("/sorry/") && /(^|\.)google\.[a-z.]+$/.test(hostname)) ||
      (pathname.startsWith("/challenge/") && on("instagram.com"))) return "challenge";
  if (shows(
    'iframe[src*="captcha-delivery.com"]', // DataDome
    "#px-captcha", // HUMAN
    "#sec-if-cpt-container", // Akamai
  )) return "challenge";
  // Imperva's frame is the whole of the page it stops.
  if (words < 200 && shows('iframe[src*="_Incapsula_Resource"]')) return "challenge";
  if (shows(
    'iframe[src*="/recaptcha/api2/bframe"]', 'iframe[src*="/recaptcha/enterprise/bframe"]',
    'iframe[src*="hcaptcha.com"][src*="frame=challenge"]',
  )) return "puzzle";
  return words === 0 && !shows("img", "video", "canvas", "embed", "object", "iframe")
    ? "blank"
    : "content";
}`;
