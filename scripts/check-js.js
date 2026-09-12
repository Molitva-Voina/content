const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function files(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory())
      return entry.name === "node_modules" ? [] : files(target);
    return entry.name.endsWith(".js") ? [target] : [];
  });
}

let failed = false;
for (const file of [
  ...files(path.resolve("src")),
  ...files(path.resolve("tests")),
  path.resolve("index.js"),
  path.resolve("prisma.config.js"),
]) {
  const result = spawnSync(process.execPath, ["--check", file], {
    stdio: "inherit",
  });
  if (result.status !== 0) failed = true;
}
if (failed) process.exitCode = 1;
