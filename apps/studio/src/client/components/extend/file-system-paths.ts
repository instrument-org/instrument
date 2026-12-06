export function fileExtension(name: string) {
  const dotIndex = name.lastIndexOf(".");
  return dotIndex === -1 ? "" : name.slice(dotIndex + 1).toLowerCase();
}
// Whether a path is one the Finder would keep out of sight: any segment of it
// starting with a dot.
//
// Every segment, not just the last, because the index synthesizes the folders
// its items imply -- drop `.git/config` on its name alone and `.git` comes back
// as an empty folder built from the path of a file that is no longer there.
//
// The segments checked are the ones below the folder the browser was opened at.
// Opening one at `.config` is asking to be inside it, and a rule that read the
// root's own name would answer that by showing nothing at all.
export function isHiddenPath(path: string, rootPrefix: string) {
  return path
    .slice(path.startsWith(rootPrefix) ? rootPrefix.length : 0)
    .split("/")
    .some((segment) => segment.startsWith("."));
}
export function normalizeFolderPath(path: string) {
  if (!path || path === "/") return "";
  return path.endsWith("/") ? path : `${path}/`;
}
export function pathName(path: string) {
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  const separatorIndex = trimmed.lastIndexOf("/");
  return separatorIndex === -1 ? trimmed : trimmed.slice(separatorIndex + 1);
}
export function pathParent(path: string) {
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  const separatorIndex = trimmed.lastIndexOf("/");
  return separatorIndex === -1 ? "" : trimmed.slice(0, separatorIndex + 1);
}
