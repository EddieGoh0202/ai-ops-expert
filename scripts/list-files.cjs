const fs = require("fs");
const path = require("path");
const root = process.argv[2] || process.cwd();
function walk(dir, depth) {
  if (depth > 4) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const full = path.join(dir, entry.name);
    const size = entry.isFile() ? fs.statSync(full).size : 0;
    process.stdout.write(
      `${entry.isDirectory() ? "DIR " : "FILE"}\t${size}\t${full}\n`
    );
    if (entry.isDirectory()) walk(full, depth + 1);
  }
}
walk(root, 0);
