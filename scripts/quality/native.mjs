import { toolPath } from "../lib/tool-path.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
mkdirSync("artifacts/code-quality", { recursive: true });
const files = execFileSync(
  toolPath("git"),
  ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  { encoding: "utf8" },
)
  .split("\0")
  .filter((file) => file.endsWith(".swift"));
if (!files.length) throw new Error("No Swift files discovered");
const shellFiles = execFileSync(
  toolPath("git"),
  ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  { encoding: "utf8" },
)
  .split("\0")
  .filter((file) => file.endsWith(".sh"));
const rubyFiles = execFileSync(
  toolPath("git"),
  ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  { encoding: "utf8" },
)
  .split("\0")
  .filter((file) => file.endsWith(".rb") || path.basename(file) === "Podfile");
let rubyLog = "";
for (const file of rubyFiles) {
  const check = spawnSync(toolPath("ruby"), ["-c", file], { encoding: "utf8" });
  rubyLog += `${file}: ${(check.stdout || "") + (check.stderr || "")}`;
  if (check.error || check.status !== 0)
    throw check.error || new Error(`Ruby syntax check failed: ${file}`);
}
writeFileSync("artifacts/code-quality/ruby-syntax.log", rubyLog);
const shell = spawnSync(toolPath("shellcheck"), ["-f", "json", ...shellFiles], {
  encoding: "utf8",
});
if (shell.error || !shell.stdout?.trim())
  throw (
    shell.error || new Error(shell.stderr || "ShellCheck returned no report")
  );
const shellIssues = JSON.parse(shell.stdout);
writeFileSync(
  "artifacts/code-quality/shellcheck.json",
  JSON.stringify(shellIssues, null, 2),
);
const swift = spawnSync(
  toolPath("swiftlint"),
  ["lint", "--quiet", "--no-cache", "--reporter", "json", ...files],
  { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
);
if (swift.error || !swift.stdout?.trim())
  throw (
    swift.error || new Error(swift.stderr || "SwiftLint returned no report")
  );
const swiftIssues = JSON.parse(swift.stdout).map((issue) => ({
  ...issue,
  file: path.relative(process.cwd(), issue.file),
}));
writeFileSync(
  "artifacts/code-quality/swiftlint.json",
  JSON.stringify(swiftIssues, null, 2),
);
const productionSwift = files.filter((file) => !file.includes("/Tests/"));
const sdk = execFileSync(
  toolPath("xcrun"),
  ["--sdk", "iphonesimulator", "--show-sdk-path"],
  { encoding: "utf8" },
).trim();
const swiftTypecheck = spawnSync(
  toolPath("xcrun"),
  [
    "swiftc",
    "-typecheck",
    "-parse-as-library",
    "-swift-version",
    "5",
    "-sdk",
    sdk,
    "-target",
    "arm64-apple-ios17.4-simulator",
    ...productionSwift,
  ],
  { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
);
writeFileSync(
  "artifacts/code-quality/swift-typecheck.log",
  (swiftTypecheck.stdout || "") + (swiftTypecheck.stderr || ""),
);
if (swiftTypecheck.error || swiftTypecheck.status !== 0)
  throw (
    swiftTypecheck.error ||
    new Error("iOS SDK typecheck failed; inspect swift-typecheck.log")
  );
const rust = spawnSync(
  toolPath("cargo"),
  [
    "clippy",
    "--manifest-path",
    "packages/app/src-tauri/Cargo.toml",
    "--all-targets",
    "--message-format=json",
    "--",
    "-W",
    "clippy::all",
  ],
  { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
);
writeFileSync("artifacts/code-quality/clippy.jsonl", rust.stdout || "");
writeFileSync("artifacts/code-quality/clippy.log", rust.stderr || "");
if (rust.error || rust.status !== 0)
  throw rust.error || new Error("Clippy failed; inspect clippy.log");
const rustIssues = rust.stdout
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line))
  .filter(
    (item) =>
      item.reason === "compiler-message" &&
      ["warning", "error"].includes(item.message.level),
  );
const distinctRustIssues = [
  ...new Map(
    rustIssues.map((item) => [
      JSON.stringify([
        item.message.code?.code,
        item.message.spans.filter((span) => span.is_primary),
      ]),
      item,
    ]),
  ).values(),
];
writeFileSync(
  "artifacts/code-quality/native-summary.json",
  JSON.stringify(
    {
      swift: {
        checkedFiles: files,
        violations: swiftIssues.length,
        errors: swiftIssues.filter((issue) => issue.severity === "Error")
          .length,
        typecheck: {
          successful: true,
          checkedFiles: productionSwift,
          target: "arm64-apple-ios17.4-simulator",
        },
        version: execFileSync(toolPath("swiftlint"), ["version"], {
          encoding: "utf8",
        }).trim(),
      },
      rust: { violations: distinctRustIssues.length, successful: true },
      shell: { checkedFiles: shellFiles, violations: shellIssues.length },
      ruby: {
        checkedFiles: rubyFiles,
        successful: true,
        semanticAnalyzer: false,
      },
      coverage: {
        swift: "not collected",
        rust: "not collected",
        note: "Native static analysis is not test coverage; no native coverage percentage is claimed.",
      },
    },
    null,
    2,
  ),
);
console.log(
  `SwiftLint: ${files.length} files, ${swiftIssues.length} violations; Clippy: ${distinctRustIssues.length} distinct warnings`,
);

if (swiftIssues.length || distinctRustIssues.length || shellIssues.length)
  process.exitCode = 1;
