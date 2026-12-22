// Finds component class names that are also Tailwind utilities.
//
// Tailwind generates a utility for every token it sees in the sources (it cannot tell `class="grid"` the utility from
// `class="grid"` the component's own name), so a hand-written `.grid` / `.container` / `.hidden` silently picks up
// `display: grid` & co. from the utilities layer. Run after a build:
//
//   pnpm --filter @ctm/web build && node apps/web/scripts/check-class-collisions.mjs
//
// Exit code 1 when something collides. Fix by renaming the component class (BEM style: block__element--modifier).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const assets = path.join(web, "dist/assets");
// Screens loaded on demand have CSS files of their own; the utilities layer is in the entry stylesheet.
const cssFiles = fs.readdirSync(assets).filter((f) => f.endsWith(".css"));
if (!cssFiles.length) throw new Error("no built css in dist/assets: run the build first");
const css = cssFiles.map((f) => fs.readFileSync(path.join(assets, f), "utf8")).find((text) => text.includes("@layer utilities{")) ?? "";

// the utilities layer: from "@layer utilities{" to its matching brace
const start = css.indexOf("@layer utilities{");
if (start < 0) throw new Error("no utilities layer in the built css");
let depth = 0;
let end = start + "@layer utilities".length;
for (; end < css.length; end++) {
  if (css[end] === "{") depth++;
  else if (css[end] === "}" && --depth === 0) break;
}
const utilities = css.slice(start, end + 1);
const utilityNames = new Set([...utilities.matchAll(/\.((?:\\.|[\w-])+)/g)].map((m) => m[1].replace(/\\(.)/g, "$1")));

const sfcs = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith(".vue")) sfcs.push(p);
  }
})(path.join(web, "src"));

// every class a component styles itself (selectors in <style>). Utilities used on purpose in a template are fine.
const used = new Map();
const note = (name, file) => {
  if (!used.has(name)) used.set(name, new Set());
  used.get(name).add(path.relative(path.join(web, "src"), file).replaceAll("\\", "/"));
};
for (const file of sfcs) {
  const text = fs.readFileSync(file, "utf8");
  for (const block of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
    for (const m of block[1].matchAll(/\.([a-zA-Z_][\w-]*)/g)) note(m[1], file);
  }
}

const collisions = [...used.keys()].filter((c) => utilityNames.has(c)).sort();
if (!collisions.length) {
  console.log("no component class collides with a Tailwind utility");
} else {
  console.log(`${collisions.length} component class name(s) are also Tailwind utilities:`);
  for (const c of collisions) console.log(`  .${c}  (${[...used.get(c)].join(", ")})`);
  process.exitCode = 1;
}
