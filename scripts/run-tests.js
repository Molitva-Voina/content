const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const testDirectory = path.resolve("tests");
const testFiles = fs
  .readdirSync(testDirectory)
  .filter(
    (name) =>
      name.endsWith(".test.js") && !name.endsWith(".integration.test.js"),
  )
  .sort()
  .map((name) => path.join(testDirectory, name));

const result = spawnSync(
  process.execPath,
  ["--test", "--test-concurrency=1", ...testFiles],
  {
    env: process.env,
    stdio: "inherit",
  },
);

process.exit(result.status ?? 1);
