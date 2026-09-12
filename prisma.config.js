require("./src/config/load-env");

const { defineConfig, env } = require("prisma/config");

module.exports = defineConfig({
  schema: "src/api/models",
  migrations: {
    path: "src/api/models/migrations",
  },
  datasource: {
    url: env("DATABASE_URL"),
  },
});
