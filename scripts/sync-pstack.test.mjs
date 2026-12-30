import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  CURSOR_TERMS,
  SYNCED_SKILLS,
  findUncoveredCursorTerms,
  injectAdapterNotice,
  rewriteRelativeLinks,
  syncPstack,
} from "./sync-pstack.mjs";

function writeFile(root, relPath, content, executable = false) {
  const fullPath = join(root, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
  if (executable) chmodSync(fullPath, 0o755);
}

function buildMinimalPstackSource(root) {
  writeFile(root, "plugin.json", JSON.stringify({ name: "pstack", version: "0.15.51" }));
  writeFile(root, "agents/poteto-agent.md", "---\nname: poteto-agent\n---\n\n# Poteto\n");
  writeFile(root, "agents/comment-sicko.md", "---\nname: comment-sicko\n---\n\n# Comment Sicko\n");

  for (const skill of SYNCED_SKILLS) {
    let body = `---\nname: ${skill}\ndescription: ${skill}\n---\n\n# ${skill}\n\nUse \`Task\` tool.\n`;
    if (skill === "ketchup") {
      body = `---\nname: ketchup\ndescription: ketchup\n---\n\n# Ketchup\n\nSee [bro](../bro/SKILL.md).\n`;
    }
    if (skill === "no-prose") {
      body = `---\nname: no-prose\ndescription: no-prose\n---\n\n# No prose\n\nSee [eval](../poteto-mode/playbooks/eval.md).\n`;
    }
    writeFile(root, `skills/${skill}/SKILL.md`, body);
  }

  writeFile(root, "skills/poteto-mode/playbooks/eval.md", "### Eval\n");
  writeFile(root, "skills/poteto-mode/scripts/run.sh", "#!/usr/bin/env bash\necho ok\n", true);
  writeFile(root, "skills/poteto-mode/scripts/package.json", '{"name":"tools"}\n');
  writeFile(root, "skills/poteto-mode/scripts/bun.lock", "lock\n");
  writeFile(root, "skills/poteto-mode/scripts/watch-pr/cli.ts", "export {};\n");
  writeFile(root, "skills/bro/SKILL.md", "---\nname: bro\ndescription: bro\n---\n\nRestate.\n");
  writeFile(
    root,
    "skills/principle-explain-the-number/SKILL.md",
    "---\nname: principle-explain-the-number\ndescription: explain\n---\n\n# Explain\n\nSee [benchmark](../benchmark-checklist/SKILL.md).\n",
  );
  writeFile(
    root,
    "skills/principle-prove-it-works/SKILL.md",
    "---\nname: principle-prove-it-works\ndescription: prove\n---\n\n# Prove\n\nCheck real output.\n",
  );
}

function buildCompleteAdapterText() {
  return `# pstack in Antigravity\n\n${CURSOR_TERMS.map((term) => `- ${term.key}`).join("\n")}\n`;
}

test("injectAdapterNotice inserts notice once right after H1 and is idempotent", () => {
  const input = "---\nname: demo\n---\n\n# Demo\n\nBody text.\n";
  const once = injectAdapterNotice(input, "references/antigravity.md");
  assert.match(once, /^# Demo\n\nIn Antigravity, read \[the Antigravity adapter\]\(references\/antigravity\.md\)/m);
  const twice = injectAdapterNotice(once, "references/antigravity.md");
  assert.equal(twice, once);
});

test("injectAdapterNotice throws when SKILL.md has no H1 heading", () => {
  const input = "---\nname: demo\n---\n\nNo heading here.\n";
  assert.throws(() => injectAdapterNotice(input, "references/antigravity.md"), /H1/);
});

test("injectAdapterNotice inserts notice when H1 has no trailing newline and is idempotent", () => {
  const input = "# Skill Title";
  const once = injectAdapterNotice(input, "references/antigravity.md");
  assert.match(once, /^# Skill Title\n\nIn Antigravity, read \[the Antigravity adapter\]\(references\/antigravity\.md\)/m);
  const twice = injectAdapterNotice(once, "references/antigravity.md");
  assert.equal(twice, once);
});

test("findUncoveredCursorTerms detects missing adapter rows", () => {
  const missing = findUncoveredCursorTerms(
    ["Use `Task` and `AskQuestion` with `environment: \"cloud\"`."],
    "Maps `Task` and `AskQuestion` only.",
  );
  assert.deepEqual(missing, ['`environment: "cloud"`']);
});

test("rewriteRelativeLinks keeps in-tree links relative and rewrites unbundled upstream links to GitHub", () => {
  const renderedPaths = new Set([
    "skills/poteto-mode/principles/principle-explain-the-number.md",
    "skills/benchmark-checklist/SKILL.md",
    "skills/ketchup/SKILL.md",
  ]);
  const existingUpstream = new Set([
    "skills/benchmark-checklist/SKILL.md",
    "skills/bro/SKILL.md",
  ]);

  const rewrittenBundled = rewriteRelativeLinks({
    markdown: "See [benchmark](../benchmark-checklist/SKILL.md).",
    upstreamPath: "skills/principle-explain-the-number/SKILL.md",
    renderedPath: "skills/poteto-mode/principles/principle-explain-the-number.md",
    renderedPaths,
    upstreamPathMap: new Map([["skills/benchmark-checklist/SKILL.md", "skills/benchmark-checklist/SKILL.md"]]),
    hasUpstreamPath: (p) => existingUpstream.has(p),
  });
  assert.equal(rewrittenBundled, "See [benchmark](../../benchmark-checklist/SKILL.md).");

  const rewrittenExternal = rewriteRelativeLinks({
    markdown: "See [bro](../bro/SKILL.md).",
    upstreamPath: "skills/ketchup/SKILL.md",
    renderedPath: "skills/ketchup/SKILL.md",
    renderedPaths,
    upstreamPathMap: new Map(),
    hasUpstreamPath: (p) => existingUpstream.has(p),
  });
  assert.equal(
    rewrittenExternal,
    "See [bro](https://github.com/cursor/plugins/blob/main/pstack/skills/bro/SKILL.md).",
  );
});

test("syncPstack bundles principles and agents, preserves custom skills, executable bits, and passes check mode", () => {
  const root = mkdtempSync(join(tmpdir(), "sync-pstack-test-"));
  try {
    const sourceDir = join(root, "upstream");
    const repoDir = join(root, "repo");
    buildMinimalPstackSource(sourceDir);
    writeFile(repoDir, "harness/antigravity.md", buildCompleteAdapterText());
    writeFile(repoDir, "skills/deslop/SKILL.md", "---\nname: deslop\n---\n\n# Deslop\n");
    writeFile(repoDir, "skills/poteto-mode/stale.md", "stale file to prune\n");

    const first = syncPstack({ sourceDir, repoDir, checkOnly: false });
    assert.equal(first.drifted.length, 0);
    assert.equal(existsSync(join(repoDir, "skills/poteto-mode/stale.md")), false);
    assert.equal(existsSync(join(repoDir, "skills/deslop/SKILL.md")), true);
    assert.equal(existsSync(join(repoDir, "skills/poteto-mode/principles/principle-prove-it-works.md")), true);
    assert.equal(existsSync(join(repoDir, "skills/poteto-mode/agents/poteto-agent.md")), true);
    assert.equal(existsSync(join(repoDir, "skills/no-comments/agents/comment-sicko.md")), true);
    assert.equal(existsSync(join(repoDir, "skills/interrogate/references/antigravity.md")), true);
    assert.equal(existsSync(join(repoDir, "skills/poteto-mode/scripts/package.json")), false);
    assert.equal(existsSync(join(repoDir, "skills/poteto-mode/scripts/bun.lock")), false);
    assert.equal(existsSync(join(repoDir, "skills/poteto-mode/scripts/watch-pr/cli.ts")), false);

    const scriptMode = statSync(join(repoDir, "skills/poteto-mode/scripts/run.sh")).mode;
    assert.equal((scriptMode & 0o111) !== 0, true);

    const principleText = readFileSync(
      join(repoDir, "skills/poteto-mode/principles/principle-explain-the-number.md"),
      "utf8",
    );
    assert.match(principleText, /\(\.\.\/\.\.\/benchmark-checklist\/SKILL\.md\)/);

    const ketchupText = readFileSync(join(repoDir, "skills/ketchup/SKILL.md"), "utf8");
    assert.match(ketchupText, /https:\/\/github\.com\/cursor\/plugins\/blob\/main\/pstack\/skills\/bro\/SKILL\.md/);

    const cleanCheck = syncPstack({ sourceDir, repoDir, checkOnly: true });
    assert.deepEqual(cleanCheck.drifted, []);

    writeFile(repoDir, "skills/ketchup/SKILL.md", "mutated\n");
    const dirtyCheck = syncPstack({ sourceDir, repoDir, checkOnly: true });
    assert.deepEqual(dirtyCheck.drifted, ["skills/ketchup/SKILL.md"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rewriteRelativeLinks preserves URL anchors and external links", () => {
  const renderedPaths = new Set(["skills/no-prose/SKILL.md", "skills/poteto-mode/playbooks/eval.md"]);
  const result = rewriteRelativeLinks({
    markdown: "See [eval](../poteto-mode/playbooks/eval.md#rubric) and [docs](https://example.com/a#b).",
    upstreamPath: "skills/no-prose/SKILL.md",
    renderedPath: "skills/no-prose/SKILL.md",
    renderedPaths,
    upstreamPathMap: new Map([["skills/poteto-mode/playbooks/eval.md", "skills/poteto-mode/playbooks/eval.md"]]),
    hasUpstreamPath: () => false,
  });
  assert.equal(
    result,
    "See [eval](../poteto-mode/playbooks/eval.md#rubric) and [docs](https://example.com/a#b).",
  );
});

test("syncPstack checkOnly detects stale extra files and executable-bit drift", () => {
  const root = mkdtempSync(join(tmpdir(), "sync-pstack-drift-"));
  try {
    const sourceDir = join(root, "upstream");
    const repoDir = join(root, "repo");
    buildMinimalPstackSource(sourceDir);
    writeFile(repoDir, "harness/antigravity.md", buildCompleteAdapterText());
    syncPstack({ sourceDir, repoDir, checkOnly: false });

    writeFile(repoDir, "skills/ketchup/extra.md", "unexpected\n");
    chmodSync(join(repoDir, "skills/poteto-mode/scripts/run.sh"), 0o644);

    const drift = syncPstack({ sourceDir, repoDir, checkOnly: true });
    assert.deepEqual(drift.drifted, ["skills/ketchup/extra.md", "skills/poteto-mode/scripts/run.sh"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("syncPstack fails when harness/antigravity.md misses a Cursor term used by synced skills", () => {
  const root = mkdtempSync(join(tmpdir(), "sync-pstack-missing-term-"));
  try {
    const sourceDir = join(root, "upstream");
    const repoDir = join(root, "repo");
    buildMinimalPstackSource(sourceDir);
    writeFile(repoDir, "harness/antigravity.md", "# Incomplete adapter\n");

    assert.throws(() => syncPstack({ sourceDir, repoDir, checkOnly: true }), /`Task`/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("syncPstack keeps existing manifest untouched when rendered skills have no drift", () => {
  const root = mkdtempSync(join(tmpdir(), "sync-pstack-noop-"));
  try {
    const sourceDir = join(root, "upstream");
    const repoDir = join(root, "repo");
    buildMinimalPstackSource(sourceDir);
    writeFile(repoDir, "harness/antigravity.md", buildCompleteAdapterText());

    syncPstack({ sourceDir, repoDir, checkOnly: false });
    const manifestPath = join(repoDir, "harness/pstack-sync.json");
    const sentinelManifest = `${JSON.stringify({ upstreamCommit: "old-commit" }, null, 2)}\n`;
    writeFileSync(manifestPath, sentinelManifest, "utf8");

    const second = syncPstack({ sourceDir, repoDir, checkOnly: false });
    assert.deepEqual(second.drifted, []);
    assert.equal(readFileSync(manifestPath, "utf8"), sentinelManifest);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
