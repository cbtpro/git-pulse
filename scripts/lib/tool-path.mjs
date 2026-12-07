import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Resolve our trusted build tools without searching the worktree-controlled PATH. */
export function toolPath(name) {
  const unix = {
    git: ["/usr/bin/git"],
    ruby: ["/usr/bin/ruby", "/opt/homebrew/bin/ruby", "/usr/local/bin/ruby"],
    tar: ["/usr/bin/tar", "/bin/tar"],
    python3: [
      "/usr/bin/python3",
      "/opt/homebrew/bin/python3",
      "/usr/local/bin/python3",
    ],
    xcrun: ["/usr/bin/xcrun"],
    xcodebuild: ["/usr/bin/xcodebuild"],
    defaults: ["/usr/bin/defaults"],
    plutil: ["/usr/bin/plutil"],
    gh: ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"],
    xcodegen: ["/opt/homebrew/bin/xcodegen", "/usr/local/bin/xcodegen"],
    shellcheck: [
      "/opt/homebrew/bin/shellcheck",
      "/usr/local/bin/shellcheck",
      "/usr/bin/shellcheck",
    ],
    swiftlint: ["/opt/homebrew/bin/swiftlint", "/usr/local/bin/swiftlint"],
    cargo: [
      join(homedir(), ".cargo/bin/cargo"),
      "/usr/local/cargo/bin/cargo",
      "/usr/bin/cargo",
    ],
  };
  const windows = {
    tar: [join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")],
    git: [
      join(
        process.env.ProgramFiles || "C:\\Program Files",
        "Git",
        "cmd",
        "git.exe",
      ),
    ],
  };
  const candidates =
    (process.platform === "win32" ? windows : unix)[name] || [];
  const binary = candidates.find((candidate) => existsSync(candidate));
  if (!binary)
    throw new Error(
      `Trusted ${name} executable not found; install it in a standard location.`,
    );
  return binary;
}
