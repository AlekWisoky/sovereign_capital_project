#!/usr/bin/env node
"use strict";

/*
 * Expo SDK 50's @expo/cli uses a default import for "tar". The security-patched
 * tar 7 CommonJS entry marks itself __esModule=true but exposes extract as a
 * named export without a default export. Expo CLI's generated interop code
 * therefore reads undefined.extract.
 *
 * Add a CommonJS-only default alias to the exact tar entry resolved from
 * @expo/cli. The ESM entry, named exports, and tar version are not changed.
 * This lets us keep the patched tar 7 line instead of downgrading to vulnerable
 * tar 6 releases. Remove this shim when the Expo SDK/CLI no longer needs it.
 */

const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

const PATCH_MARKER = "xdv:tar-cjs-default-interop-v1";
const MIN_SAFE_TAR = [7, 5, 21];

function locatePackageRoot(entryPath, expectedName) {
  let directory = path.dirname(entryPath);
  while (true) {
    const packagePath = path.join(directory, "package.json");
    if (fs.existsSync(packagePath)) {
      try {
        const metadata = JSON.parse(fs.readFileSync(packagePath, "utf8"));
        if (metadata.name === expectedName) {
          return { directory, packagePath, metadata };
        }
      } catch {
        // Continue walking; the next parent may contain the package manifest.
      }
    }

    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  throw new Error("Could not locate package root for " + expectedName);
}

function versionAtLeast(version, floor) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version));
  if (!match) return false;
  const actual = match.slice(1).map(Number);
  for (let index = 0; index < floor.length; index += 1) {
    if (actual[index] > floor[index]) return true;
    if (actual[index] < floor[index]) return false;
  }
  return true;
}

function main() {
  const expoCliEntry = require.resolve("@expo/cli");
  const expoCli = locatePackageRoot(expoCliEntry, "@expo/cli");
  const cliRequire = createRequire(expoCli.packagePath);

  const tarPackagePath = cliRequire.resolve("tar/package.json");
  const tarEntryPath = cliRequire.resolve("tar");
  const tarPackage = JSON.parse(fs.readFileSync(tarPackagePath, "utf8"));
  const tarExports = cliRequire("tar");

  if (typeof tarExports.extract !== "function") {
    throw new Error(
      "The tar module resolved by @expo/cli does not expose extract(); refusing to patch an unknown module shape."
    );
  }

  if (tarExports.default && typeof tarExports.default.extract === "function") {
    console.log(
      "[mobile] Expo CLI tar interop already compatible (@expo/cli " +
      expoCli.metadata.version +
      ", tar " +
      tarPackage.version +
      ")."
    );
    return;
  }

  // Without __esModule, Babel/SWC default-import interop wraps the CommonJS
  // export automatically. Only the __esModule + missing-default shape is bad.
  if (tarExports.__esModule !== true) {
    console.log(
      "[mobile] Expo CLI tar interop uses ordinary CommonJS wrapping (@expo/cli " +
      expoCli.metadata.version +
      ", tar " +
      tarPackage.version +
      ")."
    );
    return;
  }

  if (!versionAtLeast(tarPackage.version, MIN_SAFE_TAR)) {
    throw new Error(
      "Refusing to patch tar@" +
      tarPackage.version +
      ": the Expo interop shim requires the security-patched tar 7.5.21+ line."
    );
  }

  const original = fs.readFileSync(tarEntryPath, "utf8");
  if (original.includes(PATCH_MARKER)) {
    throw new Error(
      "The tar compatibility marker exists but the module still has no default export; refusing to append a duplicate patch."
    );
  }

  const patch = [
    "",
    "/* " + PATCH_MARKER + " */",
    ";(() => {",
    "  const exported = module.exports;",
    "  if (",
    "    exported &&",
    "    exported.__esModule === true &&",
    "    exported.default == null &&",
    '    typeof exported.extract === "function"',
    "  ) {",
    '    Object.defineProperty(exported, "default", { value: exported, configurable: true, enumerable: true });',
    "  }",
    "})();",
    "",
  ].join("\n");

  const fileMode = fs.statSync(tarEntryPath).mode;
  fs.writeFileSync(tarEntryPath, original + patch, { mode: fileMode });

  // Re-load the exact module used by @expo/cli and assert the patched contract.
  delete require.cache[tarEntryPath];
  const patchedTar = cliRequire("tar");
  if (
    patchedTar.default !== patchedTar ||
    typeof patchedTar.default.extract !== "function"
  ) {
    throw new Error(
      "The tar CommonJS default-interop patch did not establish default.extract."
    );
  }

  console.log(
    "[mobile] applied Expo tar CJS default-interop shim (@expo/cli " +
    expoCli.metadata.version +
    ", tar " +
    tarPackage.version +
    ")."
  );
}

try {
  main();
} catch (error) {
  console.error("[mobile] Expo tar compatibility patch failed:", error);
  process.exitCode = 1;
}
