const buckets = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const state = { startedAt: Date.now(), series: new Map() };
const telemetry = require("../services/telemetry-service");

function labelsFor(req, statusCode) {
  return {
    method: req.method,
    route: String(req.route?.path ?? "unmatched"),
    statusClass: `${Math.floor(statusCode / 100)}xx`,
  };
}

function seriesKey(labels) {
  return `${labels.method}\u0000${labels.route}\u0000${labels.statusClass}`;
}

function metrics(req, res, next) {
  const started = process.hrtime.bigint();
  res.on("finish", () => {
    const duration = Number(process.hrtime.bigint() - started) / 1e9;
    const labels = labelsFor(req, res.statusCode);
    const key = seriesKey(labels);
    const current = state.series.get(key) ?? {
      labels,
      count: 0,
      sum: 0,
      bucketCounts: buckets.map(() => 0),
    };
    current.count += 1;
    current.sum += duration;
    buckets.forEach((upperBound, index) => {
      if (duration <= upperBound) current.bucketCounts[index] += 1;
    });
    state.series.set(key, current);
  });
  next();
}

const escapeLabel = (value) =>
  String(value)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n");
const renderLabels = ({ method, route, statusClass }, extra = "") =>
  `{method="${escapeLabel(method)}",route="${escapeLabel(route)}",status_class="${escapeLabel(statusClass)}"${extra}}`;

function render() {
  const lines = [
    "# HELP content_http_requests_total Total HTTP requests completed by Content.",
    "# TYPE content_http_requests_total counter",
  ];
  for (const item of state.series.values()) {
    lines.push(
      `content_http_requests_total${renderLabels(item.labels)} ${item.count}`,
    );
  }
  lines.push(
    "# HELP content_http_request_duration_seconds HTTP request duration in seconds.",
    "# TYPE content_http_request_duration_seconds histogram",
  );
  for (const item of state.series.values()) {
    buckets.forEach((upperBound, index) => {
      const labels = renderLabels(item.labels, `,le="${upperBound}"`);
      lines.push(
        `content_http_request_duration_seconds_bucket${labels} ${item.bucketCounts[index]}`,
      );
    });
    lines.push(
      `content_http_request_duration_seconds_bucket${renderLabels(item.labels, ',le="+Inf"')} ${item.count}`,
    );
    lines.push(
      `content_http_request_duration_seconds_sum${renderLabels(item.labels)} ${item.sum}`,
    );
    lines.push(
      `content_http_request_duration_seconds_count${renderLabels(item.labels)} ${item.count}`,
    );
  }
  lines.push(
    "# HELP content_process_uptime_seconds Content process uptime in seconds.",
    "# TYPE content_process_uptime_seconds gauge",
    `content_process_uptime_seconds ${(Date.now() - state.startedAt) / 1000}`,
  );
  lines.push(...telemetry.render());
  return `${lines.join("\n")}\n`;
}

module.exports = { metrics, render };
