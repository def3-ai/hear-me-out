import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const resultsDirectory = resolve(
  process.argv[2] || "generated-artifacts/browser-cache-benchmark/results",
);
const summaryPath = resolve(
  process.argv[3] || "generated-artifacts/browser-cache-benchmark/summary.md",
);

function readJsonLinesRecursively(directory) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return [];
  }

  return entries.flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return readJsonLinesRecursively(path);
    if (!entry.isFile() || !entry.name.endsWith(".jsonl")) return [];
    return readFileSync(path, "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .flatMap((line) => {
        try {
          return [JSON.parse(line)];
        } catch {
          console.warn(`Skipping invalid browser-cache measurement in ${path}`);
          return [];
        }
      });
  });
}

const measurements = readJsonLinesRecursively(resultsDirectory)
  .filter((item) => item.status === "success" && Number.isFinite(item.setupMs));

const valuesFor = (phase) => measurements.filter((item) => item.phase === phase);
const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
};
const formatMs = (value) => value === null ? "not measured" : `${value.toLocaleString()} ms`;

const cold = valuesFor("cold-download-and-launch");
const warm = valuesFor("warm-local-launch");
const remote = valuesFor("remote-cache-restore-and-launch");
const coldMedian = median(cold.map((item) => item.setupMs));
const warmMedian = median(warm.map((item) => item.setupMs));
const remoteRestoreMedian = median(
  remote.map((item) => item.externalRestoreMs).filter(Number.isFinite),
);
const remoteLaunchMedian = median(remote.map((item) => item.setupMs));
const remoteTotalMedian = median(
  remote
    .filter((item) => Number.isFinite(item.externalRestoreMs))
    .map((item) => item.externalRestoreMs + item.setupMs),
);

let recommendation;
if (cold.length < 3 || warm.length < 3 || remote.length < 3 || coldMedian === null || remoteTotalMedian === null) {
  recommendation =
    `Not enough complete measurements to recommend remote browser caching. Found ${cold.length} cold, ${warm.length} warm-local, and ${remote.length} remote-restore samples; collect at least three of each on the Ubuntu runner.`;
} else if (remoteTotalMedian < coldMedian) {
  const improvementPercent = Math.round(((coldMedian - remoteTotalMedian) / coldMedian) * 100);
  recommendation =
    `Remote restore plus browser validation was ${improvementPercent}% faster than cold install plus validation by median in this benchmark. This is evidence for a speedup, not a change to the release workflow; review the artifact and confirm the result in a separate workflow run before enabling automatic restores.`;
} else {
  recommendation =
    "Remote restore plus browser validation did not beat cold install plus validation by median. Keep automatic browser-binary caching disabled.";
}

const rows = [
  ["Cold browser install + first launch", cold.length, formatMs(coldMedian)],
  ["Warm local cache + launch", warm.length, formatMs(warmMedian)],
  ["Remote cache restore only", remote.filter((item) => Number.isFinite(item.externalRestoreMs)).length, formatMs(remoteRestoreMedian)],
  ["Launch after remote restore", remote.length, formatMs(remoteLaunchMedian)],
  ["Remote restore + launch", remoteTotalMedian === null ? remote.length : remote.length, formatMs(remoteTotalMedian)],
];

const summary = [
  "# Playwright browser-cache benchmark",
  "",
  "Measurements are from the opt-in Ubuntu GitHub Actions benchmark. Browser setup and renderer validation are timed; npm installation and Linux system-library setup are excluded.",
  "",
  "| Scenario | Samples | Median |",
  "| --- | ---: | ---: |",
  ...rows.map(([name, count, value]) => `| ${name} | ${count} | ${value} |`),
  "",
  `**Recommendation:** ${recommendation}`,
  "",
  "Remote browser caching remains disabled in the regular release jobs. Benchmark cache entries are isolated to this opt-in workflow and expire under GitHub's normal cache-retention policy.",
  "",
  "Raw timings are available in the `browser-cache-benchmark-results` artifact.",
  "",
];

const markdown = summary.join("\n");
mkdirSync(dirname(summaryPath), { recursive: true });
writeFileSync(summaryPath, markdown);
console.log(markdown);

if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
}
