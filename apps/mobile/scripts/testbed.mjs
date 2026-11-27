#!/usr/bin/env node
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(mobileRoot, "../..");
const distDir = path.join(mobileRoot, ".testbed-dist");

function run(cmd, cwd = mobileRoot, extraEnv = {}) {
  console.log(`\n▶ ${cmd}`);
  execSync(cmd, {
    cwd,
    stdio: "inherit",
    env: { ...process.env, ...extraEnv },
  });
}

console.log("=== Lekt Mobile Testbed & Android Compile Workspace ===");

// 1. Shared package build
run("pnpm --filter @lekt/shared build", repoRoot);

// 2. TypeScript typecheck
run("pnpm --filter @lekt/mobile typecheck", repoRoot);

// 3. Unit & contract tests
run("node --test tests/mobile.test.mjs", mobileRoot);

// 4. Lean Hermes Android JS bundle compile check
if (fs.existsSync(distDir)) {
  fs.rmSync(distDir, { recursive: true, force: true });
}
run(
  "npx expo export --platform android --output-dir .testbed-dist",
  mobileRoot,
  { EXPO_PUBLIC_API_URL: "https://lekt.onrender.com" }
);

const hbcDir = path.join(distDir, "_expo/static/js/android");
const hbcFiles = fs.existsSync(hbcDir)
  ? fs.readdirSync(hbcDir).filter((f) => f.endsWith(".hbc"))
  : [];

if (hbcFiles.length === 0) {
  throw new Error("Android Hermes bundle (.hbc) was not produced.");
}

const hbcSizeBytes = fs.statSync(path.join(hbcDir, hbcFiles[0])).size;
const hbcSizeMb = (hbcSizeBytes / (1024 * 1024)).toFixed(2);
console.log(`✔ Hermes Android bundle compiled: ${hbcFiles[0]} (${hbcSizeMb} MB)`);

if (hbcSizeBytes > 8 * 1024 * 1024) {
  throw new Error(`Hermes bundle exceeded 8 MB lean budget (${hbcSizeMb} MB).`);
}

fs.rmSync(distDir, { recursive: true, force: true });

// 5. Optional native Gradle APK build when ANDROID_HOME is installed and --native is passed
const runNative = process.argv.includes("--native");
if (runNative && process.env.ANDROID_HOME) {
  console.log("\n✔ ANDROID_HOME detected — running native Gradle compile check...");
  run("npx expo prebuild --platform android --clean", mobileRoot, { CI: "1" });
  run("./gradlew assembleRelease --no-daemon", path.join(mobileRoot, "android"), {
    CI: "1",
  });
} else if (process.env.ANDROID_HOME) {
  console.log(
    "\nℹ ANDROID_HOME detected — pass --native to also run full Gradle assembleRelease."
  );
} else {
  console.log(
    "\nℹ ANDROID_HOME not set locally — skipped native Gradle APK step (runs in .github/workflows/android-apk.yml)."
  );
}

console.log("\n✅ Mobile testbed passed!");
