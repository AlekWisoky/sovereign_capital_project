#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");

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
        // Continue to the parent package directory.
      }
    }
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  throw new Error("Could not locate package root for " + expectedName);
}

async function main() {
  const expoCli = locatePackageRoot(
    require.resolve("@expo/cli"),
    "@expo/cli",
  );
  const cliRequire = createRequire(expoCli.packagePath);
  const tarPackagePath = cliRequire.resolve("tar/package.json");
  const tarPackage = JSON.parse(fs.readFileSync(tarPackagePath, "utf8"));
  const tar = cliRequire("tar");
  const defaultImport = tar.__esModule === true ? tar.default : tar;

  assert.equal(
    typeof defaultImport?.extract,
    "function",
    "Expo CLI's default-import form must expose tar.extract().",
  );
  assert.equal(
    typeof defaultImport?.create,
    "function",
    "Expo CLI's default-import form must expose tar.create().",
  );

  const tempRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "xdv-expo-tar-interop-"),
  );
  const sourceDir = path.join(tempRoot, "source");
  const targetDir = path.join(tempRoot, "target");
  const archivePath = path.join(tempRoot, "interop-probe.tgz");

  try {
    fs.mkdirSync(sourceDir, { recursive: true });
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(
      path.join(sourceDir, "probe.txt"),
      "tar default interop verified\n",
      "utf8",
    );

    await defaultImport.create(
      { file: archivePath, cwd: sourceDir, portable: true },
      ["probe.txt"],
    );
    await defaultImport.extract({ file: archivePath, cwd: targetDir });

    assert.equal(
      fs.readFileSync(path.join(targetDir, "probe.txt"), "utf8"),
      "tar default interop verified\n",
      "tar archive extraction must preserve the fixture file.",
    );
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }

  console.log(
    "[mobile] Expo tar interop verified (@expo/cli " +
    expoCli.metadata.version +
    ", tar " +
    tarPackage.version +
    ")."
  );
}

main().catch((error) => {
  console.error("[mobile] Expo tar interop verification failed:", error);
  process.exitCode = 1;
});
