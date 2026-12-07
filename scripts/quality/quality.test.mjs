import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  copyFile,
  writeFile,
  readFile,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { toolPath } from "../lib/tool-path.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "mahe-quality-"));
  for (const file of [
    "scripts/quality/inventory.mjs",
    "scripts/quality/prepare-coverage.mjs",
    "scripts/quality/scan.mjs",
    "scripts/quality/sonar-audit.mjs",
    "scripts/lib/tool-path.mjs",
    "sonar-project.properties",
  ]) {
    await mkdir(dirname(join(directory, file)), { recursive: true });
    await copyFile(join(root, file), join(directory, file));
  }
  await mkdir(join(directory, "packages/app/src"), { recursive: true });
  await mkdir(join(directory, "packages/app/tests"), { recursive: true });
  await mkdir(join(directory, "native"), { recursive: true });
  await writeFile(join(directory, ".gitignore"), "artifacts/\n.env\n");
  await writeFile(
    join(directory, "packages/app/src/example.ts"),
    "export const example = 1;\n",
  );
  await writeFile(
    join(directory, "packages/app/tests/example.test.ts"),
    "// fixture test\n",
  );
  await writeFile(join(directory, "native/lib.rs"), "pub fn example() {}\n");
  await writeFile(
    join(directory, "native/Example.swift"),
    "struct Example {}\n",
  );
  await writeFile(join(directory, "native/Podfile"), "platform :ios, '17.4'\n");
  await writeFile(
    join(directory, "native/settings.gradle"),
    "include ':app'\n",
  );
  await writeFile(join(directory, "README.md"), "Fixture documentation\n");
  const wrapper = join(directory, "packages/app/src-tauri/gen/android");
  await mkdir(wrapper, { recursive: true });
  await writeFile(
    join(wrapper, "gradlew"),
    "#!/bin/sh\n# Vendor wrapper fixture\n",
  );
  await writeFile(join(wrapper, "gradlew.bat"), "@echo off\n");
  await writeFile(join(directory, ".env"), "SECRET=not-for-scanning\n");
  execFileSync(toolPath("git"), ["init", "-q", directory]);
  execFileSync(toolPath("git"), [
    "-C",
    directory,
    "add",
    "packages/app/src/example.ts",
  ]);
  // inventory requires a revision; this commit is confined to the disposable fixture.
  execFileSync(toolPath("git"), [
    "-C",
    directory,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@localhost",
    "commit",
    "-qm",
    "fixture",
  ]);
  return directory;
}
function run(directory, script, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(root, script)], {
      cwd: directory,
      env: {
        ...process.env,
        SONAR_HOST_URL: "",
        SONAR_TOKEN: "",
        SONAR_AUDIT_TOKEN: "",
        ...extraEnv,
      },
    });
    let stdout = "",
      stderr = "";
    child.stdout.on("data", (data) => {
      stdout += data;
    });
    child.stderr.on("data", (data) => {
      stderr += data;
    });
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, stdout, stderr }));
  });
}
async function report(directory, name) {
  return JSON.parse(
    await readFile(join(directory, "artifacts/code-quality", name), "utf8"),
  );
}
test("inventory covers staged, unstaged and untracked source, excluding ignored secrets", async (t) => {
  const directory = await fixture();
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(
    join(directory, "packages/app/src/example.ts"),
    "export const example = 2;\n",
  );
  assert.equal((await run(directory, "scripts/quality/inventory.mjs")).code, 0);
  const inventory = await report(directory, "inventory.json");
  for (const path of [
    "packages/app/src/example.ts",
    "packages/app/tests/example.test.ts",
    "native/lib.rs",
    "native/Example.swift",
    "native/Podfile",
    "native/settings.gradle",
  ])
    assert(inventory.files.some((file) => file.path === path));
  assert(
    inventory.files.find((file) => file.path.endsWith("example.test.ts")).test,
  );
  assert(!inventory.files.some((file) => file.path === ".env"));
  assert(inventory.nonCodeFiles.some((file) => file.path === "README.md"));
  for (const file of inventory.files.filter((file) =>
    /gradlew(?:\.bat)?$/.test(file.path),
  ))
    assert.equal(file.generated, true);
  assert.equal(
    inventory.files.find((file) => file.path === "native/Podfile").language,
    "Ruby",
  );
  const oldHash = inventory.files.find((file) =>
    file.path.endsWith("src/example.ts"),
  ).sha256;
  await writeFile(
    join(directory, "packages/app/src/example.ts"),
    "export const example = 3;\n",
  );
  await run(directory, "scripts/quality/inventory.mjs");
  assert.notEqual(
    (await report(directory, "inventory.json")).files.find((file) =>
      file.path.endsWith("src/example.ts"),
    ).sha256,
    oldHash,
  );
});
test("LCOV paths normalize to the repository and unresolved files fail instead of importing fake zero coverage", async (t) => {
  const directory = await fixture();
  t.after(() => rm(directory, { recursive: true, force: true }));
  const destination = join(directory, "artifacts/code-quality/coverage");
  await mkdir(destination, { recursive: true });
  await writeFile(
    join(destination, "lcov.info"),
    "SF:src/example.ts\nDA:1,1\nend_of_record\n",
  );
  assert.equal(
    (await run(directory, "scripts/quality/prepare-coverage.mjs")).code,
    0,
  );
  assert.match(
    await readFile(join(destination, "lcov.info"), "utf8"),
    /SF:packages\/app\/src\/example.ts/,
  );
  await writeFile(
    join(destination, "lcov.info"),
    "SF:src/missing.ts\nDA:1,1\n",
  );
  assert.notEqual(
    (await run(directory, "scripts/quality/prepare-coverage.mjs")).code,
    0,
  );
  await writeFile(join(destination, "lcov.info"), "");
  assert.notEqual(
    (await run(directory, "scripts/quality/prepare-coverage.mjs")).code,
    0,
  );
});
test("Rust LCOV records measured host coverage without claiming Swift or mobile runtime coverage", async (t) => {
  const directory = await fixture();
  t.after(() => rm(directory, { recursive: true, force: true }));
  const destination = join(directory, "artifacts/code-quality");
  await mkdir(join(destination, "coverage"), { recursive: true });
  await writeFile(
    join(destination, "coverage/lcov.info"),
    "SF:src/example.ts\nDA:1,1\nend_of_record\n",
  );
  await writeFile(
    join(directory, "native/lib.rs"),
    "pub fn example() {\n    let _ = 1;\n}\n",
  );
  await writeFile(
    join(destination, "rust-lcov.info"),
    `SF:${join(directory, "native/lib.rs")}\nDA:1,1\nDA:2,0\nend_of_record\n`,
  );
  await writeFile(
    join(destination, "native-summary.json"),
    JSON.stringify({
      coverage: { swift: "not collected", rust: "not collected" },
    }),
  );
  const result = await run(directory, "scripts/quality/prepare-coverage.mjs");
  assert.equal(result.code, 0, result.stderr);
  const { coverage } = await report(directory, "native-summary.json");
  assert.equal(coverage.swift, "not collected");
  assert.deepEqual(
    {
      collected: coverage.rust.collected,
      covered: coverage.rust.coveredLines,
      executable: coverage.rust.executableLines,
      platform: coverage.rust.platform,
    },
    { collected: true, covered: 1, executable: 2, platform: process.platform },
  );
  assert.match(
    coverage.rust.scope,
    /does not prove runtime coverage of conditional iOS\/Android code/,
  );
  assert.match(
    await readFile(join(destination, "rust-lcov.info"), "utf8"),
    /SF:native\/lib.rs/,
  );
});
test("LCOV rejects existing files outside the checkout", async (t) => {
  const directory = await fixture();
  const outside = await fixture();
  t.after(() =>
    Promise.all(
      [directory, outside].map((folder) =>
        rm(folder, { recursive: true, force: true }),
      ),
    ),
  );
  const destination = join(directory, "artifacts/code-quality/coverage");
  await mkdir(destination, { recursive: true });
  await writeFile(
    join(destination, "lcov.info"),
    `SF:${join(outside, "packages/app/src/example.ts")}\nDA:1,1\nend_of_record\n`,
  );
  const result = await run(directory, "scripts/quality/prepare-coverage.mjs");
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /outside the repository/);
});
test("scanner receives the explicit worktree scope and rejects a relative executable", async (t) => {
  const directory = await fixture();
  t.after(() => rm(directory, { recursive: true, force: true }));
  await run(directory, "scripts/quality/inventory.mjs");
  const fake = join(directory, "scanner");
  await writeFile(fake, '#!/bin/sh\nprintf "%s\\n" "$@" > "$ARGS_FILE"\n', {
    mode: 0o700,
  });
  const args = join(directory, "args.txt");
  const result = await run(directory, "scripts/quality/scan.mjs", {
    SONAR_SCANNER_BIN: fake,
    ARGS_FILE: args,
    SONAR_LOCAL_JAVA: "true",
    SONAR_NODE_EXECUTABLE: process.execPath,
  });
  assert.equal(result.code, 0, result.stderr);
  assert.match(await readFile(args, "utf8"), /sonar.qualitygate.wait=true/);
  const scope = await readFile(
    join(directory, "artifacts/code-quality/sonar-scope.properties"),
    "utf8",
  );
  assert.match(scope, /native\/lib.rs/);
  assert.match(scope, /sonar.tests=packages\/app\/tests\/example.test.ts/);
  await writeFile(
    fake,
    '#!/bin/sh\nprintf "WARN Could not resolve 2 file paths in lcov.info\\n"\n',
    { mode: 0o700 },
  );
  assert.notEqual(
    (
      await run(directory, "scripts/quality/scan.mjs", {
        SONAR_SCANNER_BIN: fake,
      })
    ).code,
    0,
  );
  assert.equal(
    (await report(directory, "coverage-import-audit.json")).warnings.length,
    1,
  );
  await writeFile(
    fake,
    '#!/bin/sh\nprintf "ERROR Failed to parse tsconfig missing.json\\n"\n',
    { mode: 0o700 },
  );
  assert.notEqual(
    (
      await run(directory, "scripts/quality/scan.mjs", {
        SONAR_SCANNER_BIN: fake,
      })
    ).code,
    0,
  );
  assert.equal(
    (await report(directory, "analysis-diagnostics.json")).errors.length,
    1,
  );
  assert.notEqual(
    (
      await run(directory, "scripts/quality/scan.mjs", {
        SONAR_SCANNER_BIN: "./scanner",
      })
    ).code,
    0,
  );
});
test("scope audit detects omitted Rust even when Sonar reports a green gate", async (t) => {
  const directory = await fixture();
  t.after(() => rm(directory, { recursive: true, force: true }));
  await run(directory, "scripts/quality/inventory.mjs");
  const inventory = await report(directory, "inventory.json");
  await writeFile(
    join(directory, "artifacts/code-quality/native-summary.json"),
    JSON.stringify({
      swift: { checkedFiles: ["native/Example.swift"], violations: 0 },
      ruby: { checkedFiles: ["native/Podfile"], successful: true },
      coverage: { rust: "not collected", swift: "not collected" },
    }),
  );
  let omitRust = false;
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    const components = inventory.files
      .filter(
        (file) =>
          file.language !== "Swift" && (!omitRust || file.language !== "Rust"),
      )
      .map((file) => ({ path: file.path }));
    const responses = {
      "/api/components/tree": {
        components,
        paging: { total: components.length },
      },
      "/api/issues/search": { issues: [], paging: { total: 0 } },
      "/api/languages/list": { languages: [{ key: "rust", name: "Rust" }] },
      "/api/qualitygates/project_status": {
        projectStatus: { status: "OK", conditions: [] },
      },
      "/api/metrics/search": {
        metrics: [
          { key: "coverage" },
          { key: "bugs" },
          { key: "vulnerabilities" },
        ],
      },
      "/api/measures/component": {
        component: {
          measures: [
            { metric: "coverage", value: "61.5" },
            { metric: "bugs", value: "0" },
            { metric: "vulnerabilities", value: "0" },
          ],
        },
      },
    };
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(responses[url.pathname]));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const env = {
    SONAR_HOST_URL: `http://127.0.0.1:${server.address().port}`,
    SONAR_AUDIT_TOKEN: "fixture-token",
  };
  assert.equal(
    (await run(directory, "scripts/quality/sonar-audit.mjs", env)).code,
    0,
  );
  assert.equal(
    (await report(directory, "scan-audit.json")).nativeCoverage.rust,
    "not collected",
  );
  omitRust = true;
  assert.notEqual(
    (await run(directory, "scripts/quality/sonar-audit.mjs", env)).code,
    0,
  );
  assert.deepEqual(
    (await report(directory, "scan-audit.json")).missingSupportedFiles,
    ["native/lib.rs"],
  );
  const nativeSummary = await report(directory, "native-summary.json");
  nativeSummary.ruby.checkedFiles = [];
  await writeFile(
    join(directory, "artifacts/code-quality/native-summary.json"),
    JSON.stringify(nativeSummary),
  );
  omitRust = false;
  assert.notEqual(
    (await run(directory, "scripts/quality/sonar-audit.mjs", env)).code,
    0,
  );
  assert.deepEqual((await report(directory, "scan-audit.json")).ruby.missing, [
    "native/Podfile",
  ]);
});
