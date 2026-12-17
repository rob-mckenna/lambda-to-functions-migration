// Structured log lines and Embedded Metric Format lines become `log.entry` and `metric.emit` effects.
//
// Powertools writes both as one JSON object per line on stdout: a log line has `level` and `message`; an EMF line has
// an `_aws.CloudWatchMetrics` block and the metric values at the root. A line that isn't JSON, or is JSON of neither
// shape, is not an effect and is ignored.

export const METRIC_POLICY = Object.freeze({ namespace: "BatchExchange", unit: "Count", dimensions: ["Status"] });

const LEVELS = new Map([
  ["DEBUG", "DEBUG"],
  ["INFO", "INFO"],
  ["WARN", "WARN"],
  ["WARNING", "WARN"],
  ["ERROR", "ERROR"],
]);

// The default dimension Powertools adds; the golden file drops it (README, Normalization 7).
const POWERTOOLS_DIMENSIONS = new Set(["service"]);

function parseLine(line) {
  const text = line.trim();
  if (!text.startsWith("{") || !text.endsWith("}")) return undefined;
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function logEffect(entry, problems) {
  const level = LEVELS.get(String(entry.level).toUpperCase());
  if (!level) {
    problems.push(`log level ${JSON.stringify(entry.level)} isn't one of DEBUG, INFO, WARN, ERROR; the golden file has no place for it`);
    return undefined;
  }
  const effect = { kind: "log.entry", level, message: String(entry.message) };
  if (entry.batchId !== undefined) effect.correlation = { batchId: String(entry.batchId) };
  return effect;
}

function metricEffects(entry, policy, problems) {
  const blocks = entry._aws?.CloudWatchMetrics;
  if (!Array.isArray(blocks)) return [];
  const effects = [];
  for (const block of blocks) {
    const sets = block.Dimensions ?? [];
    if (sets.length > 1) problems.push(`a metric block has ${sets.length} dimension sets; the golden file records one set (DP-4)`);
    const names = (sets[0] ?? []).filter((name) => !POWERTOOLS_DIMENSIONS.has(name));
    if (policy) {
      if (block.Namespace !== policy.namespace) problems.push(`metric namespace ${JSON.stringify(block.Namespace)}; DP-4 requires ${policy.namespace}`);
      if (JSON.stringify([...names].sort()) !== JSON.stringify([...policy.dimensions].sort())) {
        problems.push(`metric dimensions [${names.join(", ")}]; DP-4 requires exactly [${policy.dimensions.join(", ")}] (no FunctionName)`);
      }
    }
    const dimensions = Object.fromEntries(names.map((name) => [name, String(entry[name])]));
    for (const metric of block.Metrics ?? []) {
      const unit = metric.Unit ?? "None";
      const value = entry[metric.Name];
      if (typeof value !== "number" && !(Array.isArray(value) && value.length === 1 && typeof value[0] === "number")) {
        problems.push(`metric ${metric.Name} has no single numeric value`);
        continue;
      }
      const scalar = Array.isArray(value) ? value[0] : value;
      if (policy && unit !== policy.unit) problems.push(`metric ${metric.Name} has unit ${unit}; DP-4 requires ${policy.unit}`);
      if (policy && policy.unit === "Count" && !Number.isInteger(scalar)) problems.push(`metric ${metric.Name} is ${scalar}; a Count metric value is an integer`);
      effects.push({ kind: "metric.emit", namespace: String(block.Namespace), name: metric.Name, unit, value: scalar, ...(names.length > 0 ? { dimensions } : {}) });
    }
  }
  return effects;
}

// Returns the effects of one output line and the problems it has.
export function effectsOfLine(line, { metricPolicy = METRIC_POLICY } = {}) {
  const entry = parseLine(line);
  const problems = [];
  if (!entry) return { effects: [], problems };
  if (entry._aws?.CloudWatchMetrics) return { effects: metricEffects(entry, metricPolicy, problems), problems };
  if ("level" in entry && "message" in entry) {
    const effect = logEffect(entry, problems);
    return { effects: effect ? [effect] : [], problems };
  }
  return { effects: [], problems };
}
