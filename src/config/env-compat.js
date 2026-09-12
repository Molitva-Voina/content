const warned = new Set();

function warnDeprecated(oldName, newName) {
  const key = `${oldName}:${newName}`;
  if (warned.has(key)) return;
  warned.add(key);
  process.emitWarning(`${oldName} устарел; используйте ${newName}.`, {
    code: "CONFIG_DEPRECATED",
  });
}

function resolveAlias(newName, oldName, environment = process.env) {
  const current = environment[newName];
  const legacy = environment[oldName];
  if (current && legacy && current !== legacy) {
    throw new Error(`Conflicting configuration: ${newName} and ${oldName}`);
  }
  if (legacy) warnDeprecated(oldName, newName);
  return current ?? legacy;
}

function trimUrl(value) {
  return value?.replace(/\/$/, "");
}

function joinUrl(baseUrl, path) {
  return baseUrl ? `${trimUrl(baseUrl)}${path}` : undefined;
}

function resolveBaseUrl({
  newName,
  legacyEndpoints,
  environment = process.env,
}) {
  let baseUrl = trimUrl(environment[newName]);
  for (const { oldName, path } of legacyEndpoints) {
    const legacy = trimUrl(environment[oldName]);
    if (!legacy) continue;
    warnDeprecated(oldName, newName);
    if (!legacy.endsWith(path)) {
      throw new Error(`Invalid deprecated configuration: ${oldName}`);
    }
    const legacyBase = legacy.slice(0, -path.length);
    if (baseUrl && baseUrl !== legacyBase) {
      throw new Error(`Conflicting configuration: ${newName} and ${oldName}`);
    }
    baseUrl = legacyBase;
  }
  return baseUrl;
}

function resolveEndpoint({
  newBaseName,
  path,
  oldName,
  environment = process.env,
}) {
  const baseUrl = trimUrl(environment[newBaseName]);
  const legacy = trimUrl(environment[oldName]);
  const current = joinUrl(baseUrl, path);
  if (legacy) warnDeprecated(oldName, newBaseName);
  if (current && legacy && current !== legacy) {
    throw new Error(`Conflicting configuration: ${newBaseName} and ${oldName}`);
  }
  return current ?? legacy;
}

module.exports = {
  joinUrl,
  resolveAlias,
  resolveBaseUrl,
  resolveEndpoint,
};
