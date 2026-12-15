const { spawnSync } = require("node:child_process");

if (!process.env.TEST_DATABASE_URL) {
  console.error(
    "Для integration suite требуется TEST_DATABASE_URL с применёнными миграциями.",
  );
  process.exit(1);
}

const result = spawnSync(
  process.execPath,
  [
    "--test",
    "--test-concurrency=1",
    "tests/repository.integration.test.js",
    "tests/catalog.integration.test.js",
  ],
  {
    env: process.env,
    stdio: "inherit",
  },
);

process.exit(result.status ?? 1);
