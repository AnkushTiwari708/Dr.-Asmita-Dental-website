const { copyFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");

const root = __dirname;
const output = join(root, "dist");
const files = ["index.html", "styles.css", "script.js", "admin.html", "admin.css", "admin.js"];

mkdirSync(output, { recursive: true });
for (const file of files) {
  copyFileSync(join(root, file), join(output, file));
}

console.log(`Copied ${files.length} website files to dist.`);
