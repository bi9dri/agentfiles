import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { buildSyncPrBody, diffInstalledSkills, listChangedPaths, normalizeSkillMarkdown } from "./sync-all.mjs";

function writeFile(root, relPath, content, executable = false) {
  const fullPath = join(root, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
  if (executable) chmodSync(fullPath, 0o755);
}

test("normalizeSkillMarkdown ignores save_skill frontmatter quoting, blank line after frontmatter, and trailing newline", () => {
  const repoSkill =
    "---\nname: demo\ndescription: \"Explicit: use for 'demo'.\"\ndisable-model-invocation: true\n---\n\n# Demo\n\nBody.\n";
  const savedUnquoted =
    "---\nname: demo\ndescription: Explicit: use for 'demo'.\ndisable-model-invocation: true\n---\n# Demo\n\nBody.";
  const savedSingleQuoted =
    "---\nname: demo\ndescription: 'Explicit: use for ''demo''.'\ndisable-model-invocation: true\n---\n# Demo\n\nBody.";
  assert.equal(normalizeSkillMarkdown(repoSkill), normalizeSkillMarkdown(savedUnquoted));
  assert.equal(normalizeSkillMarkdown(repoSkill), normalizeSkillMarkdown(savedSingleQuoted));
});

test("diffInstalledSkills classifies up-to-date, missing, and drifted skills while ignoring save_skill normalization and unrelated skills", () => {
  const root = mkdtempSync(join(tmpdir(), "sync-all-diff-"));
  try {
    const repoDir = join(root, "repo");
    const installedDir = join(root, "installed");

    writeFile(repoDir, "skills/alpha/SKILL.md", '---\nname: alpha\ndescription: "Alpha"\n---\n\n# Alpha\n');
    writeFile(repoDir, "skills/alpha/run.cjs", "#!/usr/bin/env node\nconsole.log(1);\n", false);
    writeFile(repoDir, "skills/beta/SKILL.md", "---\nname: beta\n---\n\n# Beta v2\n");
    writeFile(repoDir, "skills/gamma/SKILL.md", "---\nname: gamma\n---\n\n# Gamma\n");

    writeFile(installedDir, "alpha/SKILL.md", "---\nname: alpha\ndescription: Alpha\n---\n# Alpha");
    writeFile(installedDir, "alpha/run.cjs", "#!/usr/bin/env node\nconsole.log(1);\n", true);
    writeFile(installedDir, "beta/SKILL.md", "---\nname: beta\n---\n# Beta v1");
    writeFile(installedDir, "beta/stale.md", "old\n");
    writeFile(installedDir, "external-only/SKILL.md", "---\nname: external-only\n---\n");

    const results = diffInstalledSkills({ repoDir, installedDir });
    assert.deepEqual(results, [
      { skill: "alpha", status: "up-to-date", changedFiles: [] },
      { skill: "beta", status: "drifted", changedFiles: ["SKILL.md", "stale.md"] },
      { skill: "gamma", status: "missing", changedFiles: ["SKILL.md"] },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("diffInstalledSkills marks all repo skills as missing when installedDir does not exist", () => {
  const root = mkdtempSync(join(tmpdir(), "sync-all-missing-dir-"));
  try {
    const repoDir = join(root, "repo");
    writeFile(repoDir, "skills/deslop/SKILL.md", "---\nname: deslop\n---\n");

    const results = diffInstalledSkills({ repoDir, installedDir: join(root, "nonexistent") });
    assert.deepEqual(results, [{ skill: "deslop", status: "missing", changedFiles: ["SKILL.md"] }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("buildSyncPrBody includes upstream commits, versions, and changed skill names", () => {
  const body = buildSyncPrBody({
    pstackManifest: {
      upstream: "https://github.com/cursor/plugins",
      pluginVersion: "0.16.0",
      upstreamCommit: "11111112222222",
      syncedSkills: ["poteto-mode", "swarm"],
    },
    securityAuditManifest: {
      upstream: "https://github.com/cloudflare/security-audit-skill",
      upstreamCommit: "aaaaaaaabbbbbbbb",
      fileCount: 59,
    },
    changedPaths: ["skills/poteto-mode/SKILL.md", "skills/security-audit/HUNTING.md", "harness/pstack-sync.json"],
  });

  assert.match(body, /0\.16\.0/);
  assert.match(body, /1111111/);
  assert.match(body, /aaaaaaa/);
  assert.match(body, /poteto-mode/);
  assert.match(body, /security-audit/);
  assert.match(body, /https:\/\/github\.com\/bi9dri\/agentfiles\/compare\/main\.\.\.chore\/sync-upstream\?expand=1/);
  assert.match(body, /sync-all\.mjs --diff-installed/);
});

test("listChangedPaths preserves full path when first porcelain line has a leading space", () => {
  const root = mkdtempSync(join(tmpdir(), "sync-all-porcelain-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: root });
    writeFile(root, "skills/demo/SKILL.md", "# Demo v1\n");
    execFileSync("git", ["add", "skills/demo/SKILL.md"], { cwd: root });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: root });
    writeFile(root, "skills/demo/SKILL.md", "# Demo v2\n");

    const paths = listChangedPaths(root);
    assert.deepEqual(paths, ["skills/demo/SKILL.md"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
