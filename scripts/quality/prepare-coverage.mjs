import { readFile, writeFile, realpath } from "node:fs/promises";
import path from "node:path";
const root = await realpath(process.cwd());
const reports = [
  ["artifacts/code-quality/coverage/lcov.info", "packages/app/", true],
  ["artifacts/code-quality/scripts-coverage/lcov.info", "", false],
  ["artifacts/code-quality/native-scripts-coverage/lcov.info", "", false],
  ["artifacts/code-quality/rust-lcov.info", "", false],
  ["artifacts/code-quality/browser-scripts-coverage/lcov.info", "", false],
];
for (const [report, prefix, required] of reports) {
  let raw;
  try {
    raw = await readFile(report, "utf8");
  } catch (error) {
    if (!required && error.code === "ENOENT") continue;
    throw error;
  }
  const lines = raw.split("\n");
  let sources = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("SF:")) continue;
    let file = lines[i].slice(3);
    if (!path.isAbsolute(file) && prefix && !file.startsWith(prefix))
      file = `${prefix}${file}`;
    file = path.relative(root, await realpath(file));
    if (
      file === ".." ||
      file.startsWith(`..${path.sep}`) ||
      path.isAbsolute(file)
    )
      throw new Error(`LCOV source is outside the repository: ${file}`);
    lines[i] = `SF:${file.split(path.sep).join("/")}`;
    sources++;
  }
  if (!sources) throw new Error(`LCOV has no source files: ${report}`);
  await writeFile(report, lines.join("\n"));
  console.log(`Normalized ${sources} source paths in ${report}`);
  if (report.endsWith("rust-lcov.info")) {
    const hits = lines
      .filter((line) => line.startsWith("DA:"))
      .map((line) => Number(line.split(",")[1]));
    const summaryPath = "artifacts/code-quality/native-summary.json";
    const summary = JSON.parse(await readFile(summaryPath, "utf8"));
    summary.coverage.rust = {
      platform: process.platform,
      collected: true,
      coveredLines: hits.filter((hit) => hit > 0).length,
      executableLines: hits.length,
      scope:
        "Host target only; does not prove runtime coverage of conditional iOS/Android code.",
    };
    await writeFile(summaryPath, JSON.stringify(summary, null, 2));
  }
}
