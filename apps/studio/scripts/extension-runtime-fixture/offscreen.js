// Adds the site the check serves, on another origin and so in another
// process, allowed the devices this page is.
const frame = document.createElement("iframe");
frame.allow = "camera *; microphone *; display-capture *";
frame.src = new URLSearchParams(location.search).get("site");
document.documentElement.append(frame);
