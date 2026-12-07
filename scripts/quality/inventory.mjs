import { toolPath } from "../lib/tool-path.mjs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, stat, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
const root = process.cwd();
const files = [
  ...new Set(
    execFileSync(
      toolPath("git"),
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
      { encoding: "utf8" },
    )
      .split("\0")
      .filter(Boolean),
  ),
];
const language = {
  ".ts": "TypeScript",
  ".tsx": "TypeScript",
  ".js": "JavaScript",
  ".mjs": "JavaScript",
  ".cjs": "JavaScript",
  ".rs": "Rust",
  ".swift": "Swift",
  ".kt": "Kotlin",
  ".kts": "Kotlin",
  ".css": "CSS",
  ".html": "HTML",
  ".sh": "Shell",
  ".yml": "YAML",
  ".yaml": "YAML",
  ".xml": "XML",
  ".mm": "Objective-C++",
  ".h": "C header",
  ".gradle": "Groovy",
  ".rb": "Ruby",
  ".bat": "Batch",
};
const records = [];
const nonCodeFiles = [];
for (const file of files) {
  const kind =
    path.basename(file) === "Podfile"
      ? "Ruby"
      : path.basename(file) === "gradlew"
        ? "Shell"
        : language[path.extname(file)];
  if (!kind) {
    if (
      await stat(file).then(
        (info) => info.isFile(),
        (error) => {
          if (error.code === "ENOENT") return false;
          throw error;
        },
      )
    )
      nonCodeFiles.push({
        path: file,
        extension: path.extname(file) || "[no extension]",
        disposition:
          "Data, documentation, asset or configuration; not counted as analyzed source",
      });
    continue;
  }
  try {
    if (!(await stat(file)).isFile()) continue;
    const bytes = await readFile(file);
    records.push({
      path: file,
      language: kind,
      test:
        /(^|\/)(tests|Tests)\//.test(file) ||
        /\.test\.(ts|tsx|mjs)$/.test(file),
      generated:
        file.includes("/bindings/") ||
        file.endsWith("gen/apple/Sources/gitpulse/main.mm") ||
        [
          "packages/app/src-tauri/gen/android/gradlew",
          "packages/app/src-tauri/gen/android/gradlew.bat",
        ].includes(file),
      legacy: file.startsWith("src/"),
      lines: bytes.toString("utf8").split("\n").length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
const counts = {};
for (const file of records)
  counts[file.language] = (counts[file.language] || 0) + 1;
await mkdir("artifacts/code-quality", { recursive: true });
await writeFile(
  "artifacts/code-quality/inventory.json",
  JSON.stringify(
    {
      root,
      revision: execFileSync(toolPath("git"), ["rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim(),
      generatedAt: new Date().toISOString(),
      counts,
      files: records,
      nonCodeFiles,
    },
    null,
    2,
  ) + "\n",
);
console.log(JSON.stringify({ codeFiles: records.length, byLanguage: counts }));
