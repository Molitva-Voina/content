const { spawnSync } = require("node:child_process");

const mode = process.argv[2];
const supportedModes = new Set(["--check", "--write"]);

if (!supportedModes.has(mode)) {
  console.error("Использование: node scripts/run-prettier.js --check|--write");
  process.exit(2);
}

const targets = [
  "package.json",
  "README.md",
  "openapi.yaml",
  "docker-compose.yml",
  "pnpm-workspace.yaml",
  "eslint.config.js",
  "index.js",
  "prisma.config.js",
  "scripts/**/*.js",
  "src/**/*.js",
  "src/**/*.md",
  "tests/**/*.js",
];

const prettierCli = require.resolve("prettier/bin/prettier.cjs");
const result = spawnSync(process.execPath, [prettierCli, mode, ...targets], {
  stdio: "inherit",
});

process.exit(result.status ?? 1);
