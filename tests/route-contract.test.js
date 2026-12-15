const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const routes = path.resolve(__dirname, "../src/api/routes");
const adminModules = fs
  .readdirSync(routes)
  .filter((name) => /^admin-.*\.js$/.test(name));

test("every administrative route declares permission authorization", () => {
  const source = adminModules
    .map((name) => fs.readFileSync(path.join(routes, name), "utf8"))
    .join("\n");
  const declarations = source.match(
    /router\.(?:get|post|patch|delete)\([\s\S]*?\n  \);/g,
  );
  assert.ok(declarations.length > 40);
  for (const declaration of declarations) {
    assert.match(
      declaration,
      /authorize(?:Any|Revision)?\(\s*(?:["']content\.|landingPermission\))/,
      declaration,
    );
  }
});

test("every implemented API route exists in OpenAPI", () => {
  const specification = fs.readFileSync(
    path.resolve(__dirname, "../openapi.yaml"),
    "utf8",
  );
  const documented = new Set(
    [...specification.matchAll(/^  (\/[^:]+):$/gm)].map((match) =>
      match[1].replace(/\{[^}]+\}/g, ":"),
    ),
  );
  const routeFiles = [
    ["public.js", "/api/v1"],
    ...adminModules.map((name) => [name, "/api/v1/admin"]),
    ["internal.js", "/api/v1/internal"],
  ];
  for (const [filename, prefix] of routeFiles) {
    const source = fs.readFileSync(
      path.resolve(__dirname, `../src/api/routes/${filename}`),
      "utf8",
    );
    for (const match of source.matchAll(
      /router\.(?:get|post|patch|delete)\(\s*["']([^"']+)["']/g,
    )) {
      const route = `${prefix}${match[1]}`.replace(/:[^/]+/g, ":");
      if (route.startsWith("/api/v1/me/personal-prayers")) continue;
      assert.ok(documented.has(route), `Undocumented route: ${route}`);
    }
  }
});

test("only the legacy landing contact form is an anonymous business mutation", () => {
  const publicRoutes = fs.readFileSync(
    path.resolve(__dirname, "../src/api/routes/public.js"),
    "utf8",
  );
  const internalRoutes = fs.readFileSync(
    path.resolve(__dirname, "../src/api/routes/internal.js"),
    "utf8",
  );
  assert.match(
    publicRoutes,
    /router\.post\(\s*["']\/contact-requests["'],\s*noStore,\s*optionalAuthenticate,/,
  );
  assert.doesNotMatch(
    publicRoutes,
    /router\.(?:post|put|patch|delete)\(\s*["'](?!\/contact-requests)[^"']+["'][\s\S]{0,80}optionalAuthenticate/,
  );
  assert.match(internalRoutes, /router\.use\(noStore, internal\)/);
});
