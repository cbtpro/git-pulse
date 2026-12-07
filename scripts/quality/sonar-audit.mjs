import { readFile, writeFile } from "node:fs/promises";
const base = process.env.SONAR_HOST_URL;
const token = process.env.SONAR_AUDIT_TOKEN || process.env.SONAR_TOKEN;
if (!base || !token) throw new Error("SONAR_HOST_URL and a token are required");
async function api(endpoint, params = {}) {
  const url = new URL(endpoint, base);
  url.search = new URLSearchParams(params);
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok)
    throw new Error(
      `${endpoint}: HTTP ${response.status} ${await response.text()}`,
    );
  return response.json();
}
async function pages(endpoint, params, field) {
  const result = [];
  for (let p = 1; ; p++) {
    const data = await api(endpoint, { ...params, ps: "500", p: String(p) });
    result.push(...data[field]);
    if (result.length >= (data.paging?.total ?? data.total ?? result.length))
      return result;
  }
}
const inventory = JSON.parse(
  await readFile("artifacts/code-quality/inventory.json", "utf8"),
);
const [components, issues, languages, gate, allMetrics] = await Promise.all([
  pages(
    "/api/components/tree",
    { component: "mahe", qualifiers: "FIL,UTS", strategy: "leaves" },
    "components",
  ),
  pages(
    "/api/issues/search",
    { componentKeys: "mahe", resolved: "false" },
    "issues",
  ),
  api("/api/languages/list"),
  api("/api/qualitygates/project_status", { projectKey: "mahe" }),
  api("/api/metrics/search", { ps: "500" }),
]);
const desired = [
  "ncloc",
  "files",
  "coverage",
  "lines_to_cover",
  "uncovered_lines",
  "duplicated_lines_density",
  "bugs",
  "vulnerabilities",
  "code_smells",
  "security_hotspots",
  "reliability_rating",
  "security_rating",
  "sqale_rating",
  "new_coverage",
  "new_lines",
];
const available = new Set(allMetrics.metrics.map((metric) => metric.key));
const measures = await api("/api/measures/component", {
  component: "mahe",
  metricKeys: desired.filter((key) => available.has(key)).join(","),
});
const indexed = new Set(components.map((file) => file.path));
const native = JSON.parse(
  await readFile("artifacts/code-quality/native-summary.json", "utf8"),
);
const swift = new Set(native.swift.checkedFiles);
const requiredSonar = new Set([
  "TypeScript",
  "JavaScript",
  "Rust",
  "Kotlin",
  "CSS",
  "HTML",
  "XML",
]);
const missing = inventory.files.filter(
  (file) =>
    !file.generated &&
    !file.path.endsWith(".d.ts") &&
    requiredSonar.has(file.language) &&
    !indexed.has(file.path),
);
const missingSwift = inventory.files.filter(
  (file) => file.language === "Swift" && !swift.has(file.path),
);
const shell = new Set(native.shell?.checkedFiles || []);
const missingShell = inventory.files.filter(
  (file) =>
    file.language === "Shell" && !file.generated && !shell.has(file.path),
);
const ruby = new Set(native.ruby?.checkedFiles || []);
const missingRuby = inventory.files.filter(
  (file) => file.language === "Ruby" && !ruby.has(file.path),
);
const classified = inventory.files
  .filter(
    (file) =>
      file.generated ||
      file.path.endsWith(".d.ts") ||
      !requiredSonar.has(file.language),
  )
  .map((file) => ({
    path: file.path,
    language: file.language,
    disposition: file.generated
      ? "generated scaffold or vendor wrapper"
      : file.path.endsWith(".d.ts")
        ? "ambient declaration"
        : file.language === "Swift"
          ? "SwiftLint and iOS SDK typecheck"
          : file.language === "Shell"
            ? "ShellCheck"
            : file.language === "Ruby"
              ? "Ruby syntax check only; no semantic analyzer"
              : file.language === "Groovy"
                ? "Gradle include configuration; no semantic analyzer"
                : "No semantic analyzer; configuration only",
  }));
const report = {
  generatedAt: new Date().toISOString(),
  revision: inventory.revision,
  gate: gate.projectStatus,
  measures: Object.fromEntries(
    measures.component.measures.map((metric) => [
      metric.metric,
      metric.value ?? metric.period?.value ?? null,
    ]),
  ),
  inventory: inventory.counts,
  indexedFiles: components.length,
  nonCodeFileCount: inventory.nonCodeFiles?.length || 0,
  ruby: {
    checkedFiles: ruby.size,
    missing: missingRuby.map((file) => file.path),
    semanticAnalyzer: false,
  },
  languages: languages.languages.map((language) => ({
    key: language.key,
    name: language.name,
  })),
  missingSupportedFiles: missing.map((file) => file.path),
  classifiedOutsideSemanticSonar: classified,
  shell: {
    checkedFiles: shell.size,
    missing: missingShell.map((file) => file.path),
  },
  swift: {
    indexedBySonar: inventory.files.filter(
      (file) => file.language === "Swift" && indexed.has(file.path),
    ).length,
    checkedBySwiftLint: swift.size,
    missing: missingSwift.map((file) => file.path),
    issues: native.swift.violations,
    semanticAnalyzer:
      "Not available in SonarQube Community; SwiftLint and iOS SDK typecheck supplement it.",
  },
  nativeCoverage: native.coverage,
  issues: {
    total: issues.length,
    bySeverity: issues.reduce(
      (counts, issue) => ({
        ...counts,
        [issue.severity]: (counts[issue.severity] || 0) + 1,
      }),
      {},
    ),
  },
  note: "A passed first-analysis new-code gate does not prove high overall coverage or zero existing issues. Unsupported/generated files are classified, not silently treated as clean.",
};
await writeFile(
  "artifacts/code-quality/sonar-components.json",
  JSON.stringify(components, null, 2),
);
await writeFile(
  "artifacts/code-quality/sonar-issues.json",
  JSON.stringify(issues, null, 2),
);
await writeFile(
  "artifacts/code-quality/scan-audit.json",
  JSON.stringify(report, null, 2),
);
console.log(JSON.stringify(report, null, 2));
if (
  missing.length ||
  missingSwift.length ||
  missingShell.length ||
  missingRuby.length ||
  native.ruby?.successful === false ||
  gate.projectStatus.status === "ERROR" ||
  Number(report.measures.bugs || 0) > 0 ||
  Number(report.measures.vulnerabilities || 0) > 0 ||
  native.swift.violations > 0 ||
  native.rust?.violations > 0 ||
  native.shell?.violations > 0
)
  process.exitCode = 1;
