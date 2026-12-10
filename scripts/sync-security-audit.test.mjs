import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  EXPLICIT_ONLY_DESCRIPTION,
  rewriteFrontmatterForExplicitOnly,
  syncSecurityAudit,
} from "./sync-security-audit.mjs";

function writeFile(root, relPath, content, executable = false) {
  const fullPath = join(root, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
  if (executable) chmodSync(fullPath, 0o755);
}

function buildMinimalSecurityAuditSource(root) {
  writeFile(
    root,
    "skills/security-audit/SKILL.md",
    "---\nname: security-audit\ndescription: Very long default description that triggers automatically.\n---\n\n# Security Audit\n\nBody text.\n",
  );
  writeFile(root, "skills/security-audit/HUNTING.md", "# Hunting\n");
  writeFile(root, "skills/security-audit/advise.cjs", "#!/usr/bin/env node\nconsole.log('ok');\n", true);
  writeFile(root, "skills/security-audit/advise.test.cjs", "test();\n");
  writeFile(root, "skills/security-audit/delegate/omp-source.py", "print('ok')\n");
  writeFile(root, "skills/security-audit/delegate/omp-source.test.py", "assert True\n");
}

test("rewriteFrontmatterForExplicitOnly sets short description, disable-model-invocation, preserves body, and is idempotent", () => {
  const input =
    "---\nname: security-audit\ndescription: Long automatic trigger description.\n---\n\n# Security Audit\n\nKeep this body verbatim.\n";
  const once = rewriteFrontmatterForExplicitOnly(input);
  assert.equal(
    once,
    `---\nname: security-audit\ndescription: ${JSON.stringify(EXPLICIT_ONLY_DESCRIPTION)}\ndisable-model-invocation: true\n---\n\n# Security Audit\n\nKeep this body verbatim.\n`,
  );
  assert.equal(rewriteFrontmatterForExplicitOnly(once), once);
});

test("rewriteFrontmatterForExplicitOnly throws when SKILL.md lacks YAML frontmatter", () => {
  assert.throws(() => rewriteFrontmatterForExplicitOnly("# Security Audit\n"), /frontmatter/);
});

test("syncSecurityAudit copies runtime files, excludes test files, rewrites SKILL.md frontmatter, preserves other skills, and passes check mode", () => {
  const root = mkdtempSync(join(tmpdir(), "sync-security-audit-test-"));
  try {
    const sourceDir = join(root, "upstream");
    const repoDir = join(root, "repo");
    buildMinimalSecurityAuditSource(sourceDir);
    writeFile(repoDir, "skills/deslop/SKILL.md", "---\nname: deslop\n---\n\n# Deslop\n");
    writeFile(repoDir, "skills/security-audit/stale.md", "stale\n");

    const first = syncSecurityAudit({ sourceDir, repoDir, checkOnly: false });
    assert.deepEqual(first.drifted, []);
    assert.equal(first.syncManifest.fileCount, 4);
    assert.equal(first.syncManifest.explicitOnly, true);

    assert.equal(existsSync(join(repoDir, "skills/deslop/SKILL.md")), true);
    assert.equal(existsSync(join(repoDir, "skills/security-audit/stale.md")), false);
    assert.equal(existsSync(join(repoDir, "skills/security-audit/HUNTING.md")), true);
    assert.equal(existsSync(join(repoDir, "skills/security-audit/advise.cjs")), true);
    assert.equal(existsSync(join(repoDir, "skills/security-audit/delegate/omp-source.py")), true);
    assert.equal(existsSync(join(repoDir, "skills/security-audit/advise.test.cjs")), false);
    assert.equal(existsSync(join(repoDir, "skills/security-audit/delegate/omp-source.test.py")), false);

    const scriptMode = statSync(join(repoDir, "skills/security-audit/advise.cjs")).mode;
    assert.equal((scriptMode & 0o111) !== 0, true);

    const skillMd = readFileSync(join(repoDir, "skills/security-audit/SKILL.md"), "utf8");
    assert.match(skillMd, /^disable-model-invocation: true$/m);
    assert.match(skillMd, /^# Security Audit$/m);

    const manifest = JSON.parse(readFileSync(join(repoDir, "harness/security-audit-sync.json"), "utf8"));
    assert.equal(manifest.skill, "security-audit");
    assert.equal(manifest.explicitOnly, true);
    assert.equal(manifest.fileCount, 4);

    const cleanCheck = syncSecurityAudit({ sourceDir, repoDir, checkOnly: true });
    assert.deepEqual(cleanCheck.drifted, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("syncSecurityAudit checkOnly detects mutated files, extra files, and executable-bit drift", () => {
  const root = mkdtempSync(join(tmpdir(), "sync-security-audit-drift-"));
  try {
    const sourceDir = join(root, "upstream");
    const repoDir = join(root, "repo");
    buildMinimalSecurityAuditSource(sourceDir);
    syncSecurityAudit({ sourceDir, repoDir, checkOnly: false });

    writeFile(repoDir, "skills/security-audit/HUNTING.md", "mutated\n");
    writeFile(repoDir, "skills/security-audit/extra.md", "extra\n");
    chmodSync(join(repoDir, "skills/security-audit/advise.cjs"), 0o644);

    const drift = syncSecurityAudit({ sourceDir, repoDir, checkOnly: true });
    assert.deepEqual(drift.drifted, [
      "skills/security-audit/HUNTING.md",
      "skills/security-audit/advise.cjs",
      "skills/security-audit/extra.md",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("syncSecurityAudit throws when source directory lacks skills/security-audit/SKILL.md", () => {
  const root = mkdtempSync(join(tmpdir(), "sync-security-audit-invalid-"));
  try {
    const sourceDir = join(root, "upstream");
    const repoDir = join(root, "repo");
    mkdirSync(sourceDir, { recursive: true });
    assert.throws(() => syncSecurityAudit({ sourceDir, repoDir, checkOnly: true }), /Missing upstream skill/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("syncSecurityAudit keeps existing manifest untouched when rendered skill files have no drift", () => {
  const root = mkdtempSync(join(tmpdir(), "sync-security-audit-noop-"));
  try {
    const sourceDir = join(root, "upstream");
    const repoDir = join(root, "repo");
    buildMinimalSecurityAuditSource(sourceDir);

    syncSecurityAudit({ sourceDir, repoDir, checkOnly: false });
    const manifestPath = join(repoDir, "harness/security-audit-sync.json");
    const sentinelManifest = `${JSON.stringify({ upstreamCommit: "old-commit" }, null, 2)}\n`;
    writeFileSync(manifestPath, sentinelManifest, "utf8");

    const second = syncSecurityAudit({ sourceDir, repoDir, checkOnly: false });
    assert.deepEqual(second.drifted, []);
    assert.equal(readFileSync(manifestPath, "utf8"), sentinelManifest);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
