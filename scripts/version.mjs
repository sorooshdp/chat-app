#!/usr/bin/env node
/**
 * Keep the app version in one place and mirror it into both package.json
 * files. The root VERSION file is the source of truth.
 *
 * Usage:
 *   node scripts/version.mjs                      # print version (and check)
 *   node scripts/version.mjs check                # fail if files disagree
 *   node scripts/version.mjs set 0.2.0            # set an explicit version
 *   node scripts/version.mjs bump patch|minor|major
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VERSION_FILE = path.join(root, "VERSION");
const PACKAGE_FILES = ["backend/package.json", "frontend/package.json"];
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

function fail(message) {
  console.error(`version: ${message}`);
  process.exit(1);
}

function readFileVersion() {
  let raw;
  try {
    raw = readFileSync(VERSION_FILE, "utf8").trim();
  } catch {
    fail("VERSION file is missing");
  }
  if (!SEMVER.test(raw)) {
    fail(`VERSION must be MAJOR.MINOR.PATCH, got "${raw}"`);
  }
  return raw;
}

function readPackageVersion(relativePath) {
  const fullPath = path.join(root, relativePath);
  const pkg = JSON.parse(readFileSync(fullPath, "utf8"));
  return { fullPath, pkg, version: pkg.version };
}

function check() {
  const version = readFileVersion();
  const mismatches = [];
  for (const relativePath of PACKAGE_FILES) {
    const { version: packageVersion } = readPackageVersion(relativePath);
    if (packageVersion !== version) {
      mismatches.push(`${relativePath} is ${packageVersion}, expected ${version}`);
    }
  }
  if (mismatches.length > 0) {
    fail(
      `${mismatches.join("; ")}. Run "node scripts/version.mjs set ${version}" to sync.`,
    );
  }
  return version;
}

function writeVersion(nextVersion) {
  if (!SEMVER.test(nextVersion)) {
    fail(`invalid version "${nextVersion}" (expected MAJOR.MINOR.PATCH)`);
  }
  writeFileSync(VERSION_FILE, `${nextVersion}\n`);
  for (const relativePath of PACKAGE_FILES) {
    const { fullPath, pkg } = readPackageVersion(relativePath);
    pkg.version = nextVersion;
    writeFileSync(fullPath, `${JSON.stringify(pkg, null, 2)}\n`);
  }
  console.log(`Nexus version set to ${nextVersion}`);
}

function bump(part) {
  const current = check();
  const match = SEMVER.exec(current);
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);

  if (part === "major") return writeVersion(`${major + 1}.0.0`);
  if (part === "minor") return writeVersion(`${major}.${minor + 1}.0`);
  if (part === "patch") return writeVersion(`${major}.${minor}.${patch + 1}`);
  return fail(`bump expects patch, minor, or major (got "${part ?? ""}")`);
}

const [command = "check", argument] = process.argv.slice(2);

if (command === "check" || command === "show") {
  console.log(`Nexus v${check()}`);
} else if (command === "set") {
  if (!argument) fail("set requires a version, e.g. 0.2.0");
  writeVersion(argument);
} else if (command === "bump") {
  bump(argument);
} else {
  fail(`unknown command "${command}". Use check, set, or bump.`);
}
