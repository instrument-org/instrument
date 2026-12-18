// Builds a wireframe page from its frames: `node build.mjs <name>` reads
// parts/<name>.frames.html and writes <name>.html beside this script.
import fs from "node:fs";
import path from "node:path";

const name = process.argv[2];
if (!name) {
  console.error("usage: node build.mjs <name>");
  process.exit(1);
}
const here = import.meta.dirname;
const frames = fs.readFileSync(
  path.join(here, "parts", `${name}.frames.html`),
  "utf8",
);
const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${name}</title>
<style>
  body { margin: 0; padding: 32px; font: 14px/1.4 system-ui, sans-serif; background: #f4f4f2; color: #222; }
  .frames { display: flex; flex-wrap: wrap; gap: 32px; }
  .frame { width: 360px; background: #fff; border: 1px solid #ccc; border-radius: 12px; padding: 16px; }
  .frame h2 { margin: 0 0 12px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; color: #777; }
  .box { border: 1px dashed #aaa; border-radius: 8px; padding: 12px; margin-bottom: 8px; }
  .caption { color: #777; font-size: 12px; margin-top: 8px; }
</style>
</head>
<body>
<div class="frames">
${frames.trim()}
</div>
</body>
</html>
`;
fs.writeFileSync(path.join(here, `${name}.html`), page);
console.log(`wrote ${name}.html`);
