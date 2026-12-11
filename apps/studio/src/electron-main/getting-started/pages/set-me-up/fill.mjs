// Fills the next-steps page: `node fill.mjs <data.json> <page.html>`.
// Checks the data, then writes template.html (beside this script) to
// <page.html> with the data in place of its sample. Every problem found is
// printed at once, so one fix-up covers them all.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const [dataPath, outPath] = process.argv.slice(2);
if (!dataPath || !outPath) {
  console.error("Usage: node fill.mjs <data.json> <page.html>");
  process.exit(2);
}

const template = fs.readFileSync(path.join(here, "template.html"), "utf8");
/** The keys of an object the template's script declares as `const <name> = {`, however it is formatted. */
function keysOf(name) {
  const start = template.indexOf(`const ${name} = {`);
  const end = template.indexOf("};", start);
  if (start === -1 || end === -1) {
    return [];
  }
  return [
    ...template.slice(start, end).matchAll(/^\s*"?([a-z][a-z-]*)"?:/gm),
  ].map((m) => m[1]);
}
const icons = keysOf("ICONS");
const colors = keysOf("COLORS");

let data;
try {
  data = JSON.parse(fs.readFileSync(dataPath, "utf8"));
} catch (error) {
  console.error(`${dataPath} is not valid JSON: ${error.message}`);
  process.exit(1);
}

const problems = [];
const isText = (value) => typeof value === "string" && value.trim() !== "";

if (data.name !== undefined && typeof data.name !== "string")
  problems.push("name: a string, or leave it out");
if (!isText(data.intro))
  problems.push("intro: one or two sentences on what they told you");
if (
  !Array.isArray(data.projects) ||
  data.projects.length < 1 ||
  data.projects.length > 4
) {
  problems.push("projects: a list of 1 to 4 projects");
} else {
  data.projects.forEach((project, i) => {
    const at = `projects[${i}]`;
    if (!isText(project.name))
      problems.push(`${at}.name: the project's name, as created`);
    if (!icons.includes(project.icon)) {
      problems.push(
        `${at}.icon: "${project.icon}" is not one of the page's icons: ${icons.join(", ")}`,
      );
    }
    if (!colors.includes(project.color)) {
      problems.push(
        `${at}.color: "${project.color}" is not one of ${colors.join(", ")}`,
      );
    }
    if (!isText(project.about))
      problems.push(`${at}.about: a few words on what goes in it`);
    if (
      !Array.isArray(project.ideas) ||
      project.ideas.length < 2 ||
      project.ideas.length > 4
    ) {
      problems.push(`${at}.ideas: a list of 2 to 4 ideas`);
    } else {
      project.ideas.forEach((idea, n) => {
        if (!isText(idea.title))
          problems.push(`${at}.ideas[${n}].title: a few words`);
        if (!isText(idea.prompt))
          problems.push(
            `${at}.ideas[${n}].prompt: what they would type, one sentence`,
          );
      });
    }
  });
}
if (
  data.memories !== undefined &&
  !(Array.isArray(data.memories) && data.memories.every(isText))
) {
  problems.push("memories: a list of sentences, one per memory saved");
}

if (problems.length > 0) {
  console.error(
    `Nothing written. Fix these in ${dataPath} and run again:\n- ${problems.join("\n- ")}`,
  );
  process.exit(1);
}

const kept = {
  ...(isText(data.name) ? { name: data.name.trim() } : {}),
  intro: data.intro.trim(),
  projects: data.projects.map(({ about, color, icon, ideas, name }) => ({
    about,
    color,
    icon,
    ideas: ideas.map(({ prompt, title }) => ({ prompt, title })),
    name,
  })),
  memories: data.memories ?? [],
};
// `<` escaped so no text in the data can close the script tag it sits in.
const json = JSON.stringify(kept, null, 2).replaceAll("<", "\\u003c");
const page = template.replace(
  /(<script id="next-steps-data" type="application\/json">)[\s\S]*?(<\/script>)/,
  (_, open, close) => `${open}\n${json}\n${close}`,
);
fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
fs.writeFileSync(outPath, page);
console.log(
  `Wrote ${path.resolve(outPath)}: ${kept.projects.length} projects, ${kept.memories.length} memories.`,
);
