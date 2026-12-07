import { isAbsolute } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
const inventory = JSON.parse(
  await readFile("artifacts/code-quality/inventory.json", "utf8"),
);
const sources = inventory.files
  .filter((file) => !file.test && !file.generated)
  .map((file) => file.path);
const tests = inventory.files
  .filter((file) => file.test)
  .map((file) => file.path);
for (const file of [...sources, ...tests])
  if (/[\r\n,]/.test(file)) throw new Error(`Unsupported scan path: ${file}`);
// Enumerate Git's worktree files so huge ignored native build trees are never walked.
// The audit separately checks this explicit scope against Sonar's indexed files.
const settings = await readFile("sonar-project.properties", "utf8");
await writeFile(
  "artifacts/code-quality/sonar-scope.properties",
  `${settings}\nsonar.sources=${sources.join(",")}\nsonar.tests=${tests.join(",")}\n`,
);
const scanner =
  process.env.SONAR_SCANNER_BIN ||
  "/opt/sonar-scanner-8.5.0.16571/bin/sonar-scanner";
if (!isAbsolute(scanner))
  throw new Error("SONAR_SCANNER_BIN must be an absolute path");
const args = [
  "-Dproject.settings=artifacts/code-quality/sonar-scope.properties",
  "-Dsonar.qualitygate.wait=true",
  "-Dsonar.qualitygate.timeout=600",
];
if (process.env.SONAR_LOCAL_JAVA === "true")
  args.push("-Dsonar.scanner.skipJreProvisioning=true");
if (process.env.SONAR_NODE_EXECUTABLE)
  args.push(`-Dsonar.nodejs.executable=${process.env.SONAR_NODE_EXECUTABLE}`);
const result = spawnSync(scanner, args, {
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
  env: process.env,
});
const log = (result.stdout || "") + (result.stderr || "");
await writeFile("artifacts/code-quality/sonar-scanner.log", log);
process.stdout.write(log);
const importWarnings = log
  .split("\n")
  .filter((line) =>
    /Could not resolve .*file paths|unresolved paths|Found .*inconsistencies.*coverage|coverage.*report.*not found/i.test(
      line,
    ),
  );
await writeFile(
  "artifacts/code-quality/coverage-import-audit.json",
  JSON.stringify({ warnings: importWarnings }, null, 2),
);
const analysisErrors = log
  .split("\n")
  .filter(
    (line) => /\bERROR\b/.test(line) && !/\[stderr\] WARNING:/.test(line),
  );
const runtimeWarnings = log
  .split("\n")
  .filter((line) => /\[stderr\] WARNING:/.test(line));
await writeFile(
  "artifacts/code-quality/analysis-diagnostics.json",
  JSON.stringify({ errors: analysisErrors, runtimeWarnings }, null, 2),
);
if (analysisErrors.length)
  console.error("Analyzer errors detected; inspect analysis-diagnostics.json.");
if (importWarnings.length)
  console.error(
    "Coverage report import is incomplete; inspect coverage-import-audit.json.",
  );
if (result.error) throw result.error;
let auditStatus = 0;
if (process.env.SONAR_AUDIT_TOKEN) {
  const audit = spawnSync(
    process.execPath,
    ["scripts/quality/sonar-audit.mjs"],
    { stdio: "inherit", env: process.env },
  );
  if (audit.error) throw audit.error;
  auditStatus = audit.status ?? 1;
}
process.exitCode =
  result.status ||
  auditStatus ||
  (importWarnings.length || analysisErrors.length ? 1 : 0);
