const state = {
  counters: new Map(),
  gauges: new Map(),
  durations: new Map(),
};

const key = (name, labels = {}) =>
  `${name}\u0000${Object.entries(labels)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([label, value]) => `${label}=${value}`)
    .join("\u0000")}`;

function increment(name, labels = {}, amount = 1) {
  const id = key(name, labels);
  const current = state.counters.get(id) ?? { name, labels, value: 0 };
  current.value += amount;
  state.counters.set(id, current);
}

function gauge(name, value, labels = {}) {
  state.gauges.set(key(name, labels), {
    name,
    labels,
    value: Number(value) || 0,
  });
}

function observe(operation, durationMs, ok, extraLabels = {}) {
  const safeLabels = {
    operation,
    result: ok ? "success" : "error",
    ...extraLabels,
  };
  increment("content_operation_total", safeLabels);
  const id = key("content_operation_duration_milliseconds", safeLabels);
  const current = state.durations.get(id) ?? {
    name: "content_operation_duration_milliseconds",
    labels: safeLabels,
    count: 0,
    sum: 0,
  };
  current.count += 1;
  current.sum += durationMs;
  state.durations.set(id, current);
}

const escape = (value) =>
  String(value)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n");
const renderLabels = (values) => {
  const entries = Object.entries(values);
  return entries.length
    ? `{${entries
        .map(([name, value]) => `${name}="${escape(value)}"`)
        .join(",")}}`
    : "";
};

function render() {
  const lines = [];
  for (const item of state.counters.values())
    lines.push(`${item.name}${renderLabels(item.labels)} ${item.value}`);
  for (const item of state.gauges.values())
    lines.push(`${item.name}${renderLabels(item.labels)} ${item.value}`);
  for (const item of state.durations.values()) {
    lines.push(`${item.name}_sum${renderLabels(item.labels)} ${item.sum}`);
    lines.push(`${item.name}_count${renderLabels(item.labels)} ${item.count}`);
  }
  return lines;
}

module.exports = { gauge, increment, observe, render };
