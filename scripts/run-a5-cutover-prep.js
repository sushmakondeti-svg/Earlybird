#!/usr/bin/env node
/*
 * Track A - A5 Release Cutover Prep
 * Produces a machine-readable checklist report for release readiness.
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'data', 'reports');
const OUT_FILE = path.join(OUT_DIR, 'a5-cutover-prep.latest.json');
const CHECKLIST_FILE = path.join(ROOT, 'RELEASE_CHECKLIST_PHASE8.md');

const REQUIRED_RUNTIME = 'serve-local-v7.js';
const REQUIRED_WRAPPERS = [
  'serve-local.js',
  'serve-local-v6.js',
  'serve-v3.js',
  'serve-local-real.js',
  'serve-local-real-v2.js',
  'serve-minimal.js'
];

const REQUIRED_NPM_SCRIPTS = [
  'test:release:full-gate',
  'test:phase8:runtime-freeze',
  'test:phase7:migration',
  'test:phase8:smoke'
];

function run(cmd) {
  try {
    return cp.execSync(cmd, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  } catch (e) {
    return '';
  }
}

function exists(p) {
  return fs.existsSync(path.join(ROOT, p));
}

function fileIncludes(p, needle) {
  try {
    const full = path.join(ROOT, p);
    const src = fs.readFileSync(full, 'utf8');
    return src.includes(needle);
  } catch {
    return false;
  }
}

function getPackageScripts() {
  try {
    const pkgPath = path.join(ROOT, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return pkg.scripts || {};
  } catch {
    return {};
  }
}

function main() {
  const now = new Date().toISOString();
  const branch = run('git branch --show-current');
  const commitSha = run('git rev-parse HEAD');
  const shortSha = run('git rev-parse --short HEAD');
  const status = run('git status --short');
  const cleanWorktree = status === '';

  const scripts = getPackageScripts();
  const scriptsCheck = REQUIRED_NPM_SCRIPTS.map((name) => ({
    script: name,
    present: Object.prototype.hasOwnProperty.call(scripts, name)
  }));

  const runtimeCheck = {
    canonicalRuntime: REQUIRED_RUNTIME,
    canonicalExists: exists(REQUIRED_RUNTIME),
    wrappers: REQUIRED_WRAPPERS.map((file) => ({
      file,
      exists: exists(file),
      forwardsToCanonical: fileIncludes(file, REQUIRED_RUNTIME)
    }))
  };

  const checklistCheck = {
    file: 'RELEASE_CHECKLIST_PHASE8.md',
    exists: fs.existsSync(CHECKLIST_FILE)
  };

  const backupHint = {
    note: 'Production backup must be taken in deployment environment before cutover.',
    localBackupArtifactsPresent: fs.existsSync(path.join(ROOT, 'data', 'backups'))
  };

  const pass =
    checklistCheck.exists &&
    runtimeCheck.canonicalExists &&
    runtimeCheck.wrappers.every((w) => w.exists && w.forwardsToCanonical) &&
    scriptsCheck.every((s) => s.present);

  const report = {
    gate: 'A5_RELEASE_CUTOVER_PREP',
    generatedAt: now,
    git: {
      branch,
      commitSha,
      shortSha,
      cleanWorktree
    },
    checklist: checklistCheck,
    runtime: runtimeCheck,
    npmScripts: scriptsCheck,
    backup: backupHint,
    status: pass ? 'PASS' : 'ACTION_REQUIRED'
  };

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(report, null, 2));

  console.log(`[A5] Report: ${path.relative(ROOT, OUT_FILE)}`);
  console.log(`[A5] Commit: ${shortSha || 'UNKNOWN'}`);
  console.log(`[A5] Status: ${report.status}`);

  if (!pass) {
    console.log('[A5] One or more checklist controls need attention.');
    process.exitCode = 1;
  }
}

main();
