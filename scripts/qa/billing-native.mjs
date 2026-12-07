import { toolPath } from "../lib/tool-path.mjs";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
if (process.platform !== "darwin")
  throw new Error("StoreKit 原生测试需要 macOS、Xcode 和已安装的 iOS 模拟器。");
const probe = spawnSync(
  toolPath("xcrun"),
  ["simctl", "list", "devices", "available", "--json"],
  { encoding: "utf8" },
);
if (probe.status) throw new Error(probe.stderr);
const devices = JSON.parse(probe.stdout).devices;
const requested = process.argv.slice(2).find((arg) => arg !== "--");
const candidates = Object.entries(devices)
  .sort(([a], [b]) => a.localeCompare(b))
  .flatMap(([, values]) => values);
const device =
  candidates.find((item) => item.udid === requested) ||
  (!requested &&
    (candidates.find((item) => item.state === "Booted") ||
      candidates.find((item) => item.name.includes("iPhone"))));
if (!device) throw new Error("找不到指定的 iOS 模拟器。");
const output = join(root, "review-artifacts/billing-native");
mkdirSync(output, { recursive: true });
const directory = mkdtempSync(join(output, "run-"));
writeFileSync(
  join(directory, "Host.swift"),
  'import SwiftUI\n@main struct BillingTestHost: App { var body: some Scene { WindowGroup { Text("GitPulse StoreKit QA") } } }\n',
);
const source = join(root, "packages/app/src-tauri/billing/ios");
const spec = {
  name: "GitPulseBillingQA",
  options: { deploymentTarget: { iOS: "17.4" } },
  settings: {
    base: {
      SWIFT_VERSION: "5.9",
      CODE_SIGN_IDENTITY: "-",
      CODE_SIGN_STYLE: "Automatic",
      GENERATE_INFOPLIST_FILE: true,
    },
  },
  targets: {
    BillingTestHost: {
      type: "application",
      platform: "iOS",
      sources: [join(directory, "Host.swift")],
      settings: {
        base: { PRODUCT_BUNDLE_IDENTIFIER: "com.chenbitao.gitpulse.billingqa" },
      },
    },
    BillingTests: {
      type: "bundle.unit-test",
      platform: "iOS",
      sources: [
        join(root, "packages/app/src-tauri/apple-sign-in/ios"),
        join(source, "Host"),
        join(source, "Shared"),
        join(source, "Tests/GitPulseBillingTests.swift"),
        {
          path: join(source, "Tests/GitPulse.storekit"),
          buildPhase: "resources",
        },
      ],
      settings: {
        base: {
          PRODUCT_BUNDLE_IDENTIFIER: "com.chenbitao.gitpulse.billingqa.tests",
        },
      },
      dependencies: [
        { target: "BillingTestHost" },
        { sdk: "AuthenticationServices.framework" },
        { sdk: "StoreKit.framework" },
        { sdk: "StoreKitTest.framework" },
        { sdk: "WidgetKit.framework" },
      ],
    },
  },
  schemes: {
    BillingTests: {
      build: { targets: { BillingTestHost: "all", BillingTests: "test" } },
      test: { targets: ["BillingTests"], gatherCoverageData: false },
    },
  },
};
writeFileSync(join(directory, "project.json"), JSON.stringify(spec, null, 2));
for (const [command, args] of [
  ...(device.state === "Booted"
    ? []
    : [
        ["xcrun", ["simctl", "boot", device.udid]],
        ["xcrun", ["simctl", "bootstatus", device.udid, "-b"]],
      ]),
  ["xcodegen", ["generate", "--spec", join(directory, "project.json")]],
  [
    "xcodebuild",
    [
      "-project",
      join(directory, "GitPulseBillingQA.xcodeproj"),
      "-scheme",
      "BillingTests",
      "-destination",
      `platform=iOS Simulator,id=${device.udid}`,
      "-derivedDataPath",
      join(directory, "build"),
      "-resultBundlePath",
      join(directory, "StoreKit.xcresult"),
      "-parallel-testing-enabled",
      "NO",
      "test",
    ],
  ],
]) {
  const result = spawnSync(command, args, { cwd: directory, stdio: "inherit" });
  if (result.error || result.status !== 0)
    throw new Error(
      result.error?.message || `${command} 失败，报告：${directory}`,
    );
}
console.log(`StoreKit 本地测试通过（不产生真实扣款）：${directory}`);
