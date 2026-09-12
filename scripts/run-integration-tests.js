const { spawnSync } = require("node:child_process");

if (!process.env.TEST_DATABASE_URL) {
  console.error(
    "Для integration suite требуется TEST_DATABASE_URL с применёнными миграциями.",
  );
  process.exit(1);
}

const result = spawnSync(
  process.execPath,
  ["--test", "tests/repository.integration.test.js"],
  {
    env: process.env,
    stdio: "inherit",
  },
);

process.exit(result.status ?? 1);
