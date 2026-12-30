import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_TTL_MS,
  checkAgentfilesStatus,
  checkE2eUpdate,
  checkUpstreamUpdates,
  formatHookOutput,
  isCacheFresh,
  runSessionCheck,
} from "./session-start-check.mjs";

test("checkAgentfilesStatus reports out-of-sync when localHead differs from remoteHead", () => {
  assert.deepEqual(checkAgentfilesStatus({ localHead: "aaaaaaa1", remoteHead: "bbbbbbb2" }), {
    synced: false,
    localHead: "aaaaaaa1",
    remoteHead: "bbbbbbb2",
  });
  assert.deepEqual(checkAgentfilesStatus({ localHead: "aaaaaaa1", remoteHead: "aaaaaaa1" }), {
    synced: true,
    localHead: "aaaaaaa1",
    remoteHead: "aaaaaaa1",
  });
  assert.deepEqual(checkAgentfilesStatus({ localHead: "aaaaaaa1", remoteHead: null }), {
    synced: null,
    localHead: "aaaaaaa1",
    remoteHead: null,
  });
});

test("checkUpstreamUpdates detects only targets whose latest path commit differs from recorded commit", async () => {
  const targets = [
    { name: "pstack", repo: "cursor/plugins", path: "pstack", recordedCommit: "1111111" },
    { name: "security-audit", repo: "cloudflare/security-audit-skill", path: "skills/security-audit", recordedCommit: "2222222" },
  ];
  const latestMap = {
    pstack: { sha: "1111111", message: "unchanged", date: "2026-12-01T00:00:00Z" },
    "security-audit": { sha: "3333333", message: "fix: tighten rule", date: "2026-12-10T00:00:00Z" },
  };

  const updates = await checkUpstreamUpdates({
    targets,
    fetchLatestCommit: async (target) => latestMap[target.name],
  });

  assert.deepEqual(updates, [
    {
      name: "security-audit",
      currentCommit: "2222222",
      latestCommit: "3333333",
      latestMessage: "fix: tighten rule",
      latestDate: "2026-12-10T00:00:00Z",
    },
  ]);
});

test("formatHookOutput returns empty injectSteps when everything is up to date", () => {
  const out = formatHookOutput({
    agentfilesStatus: { synced: true, localHead: "aaaaaaa", remoteHead: "aaaaaaa" },
    upstreamUpdates: [],
  });
  assert.deepEqual(out, { injectSteps: [] });
});

test("formatHookOutput injects zero-context user_markdown notice when agentfiles is behind origin/main", () => {
  const out = formatHookOutput({
    agentfilesStatus: { synced: false, localHead: "aaaaaaa111", remoteHead: "bbbbbbb222" },
    upstreamUpdates: [],
  });
  assert.equal(out.injectSteps.length, 1);
  assert.equal(out.injectSteps[0].systemMessage.systemMessage, "");
  assert.match(out.injectSteps[0].systemMessage.metadata.user_markdown, /aaaaaaa/);
  assert.match(out.injectSteps[0].systemMessage.metadata.user_markdown, /bbbbbbb/);
  assert.match(out.injectSteps[0].systemMessage.metadata.user_markdown, /git pull/);
});

test("formatHookOutput injects zero-context user_markdown notice when upstream skills have updates", () => {
  const out = formatHookOutput({
    agentfilesStatus: { synced: true, localHead: "aaaaaaa", remoteHead: "aaaaaaa" },
    upstreamUpdates: [
      {
        name: "pstack",
        currentCommit: "1111111aaa",
        latestCommit: "9999999bbb",
        latestMessage: "feat: new skill",
        latestDate: "2026-12-10T00:00:00Z",
      },
    ],
  });
  assert.equal(out.injectSteps.length, 1);
  assert.equal(out.injectSteps[0].systemMessage.systemMessage, "");
  assert.match(out.injectSteps[0].systemMessage.metadata.user_markdown, /pstack/);
  assert.match(out.injectSteps[0].systemMessage.metadata.user_markdown, /1111111/);
  assert.match(out.injectSteps[0].systemMessage.metadata.user_markdown, /9999999/);
  assert.match(out.injectSteps[0].systemMessage.metadata.user_markdown, /sync-all\.mjs/);
});

test("runSessionCheck skips upstream API calls when agentfiles itself is behind origin/main", async () => {
  let upstreamCalled = false;
  const result = await runSessionCheck({
    localHead: "aaaaaaa",
    fetchRemoteHead: async () => "bbbbbbb",
    targets: [{ name: "pstack", repo: "cursor/plugins", path: "pstack", recordedCommit: "1111111" }],
    fetchLatestCommit: async () => {
      upstreamCalled = true;
      return { sha: "9999999", message: "update", date: "2026-12-10T00:00:00Z" };
    },
  });

  assert.equal(upstreamCalled, false);
  assert.equal(result.agentfilesStatus.synced, false);
  assert.deepEqual(result.upstreamUpdates, []);
});

test("isCacheFresh respects TTL and localHead invalidation", () => {
  const now = 1_000_000_000;
  assert.equal(isCacheFresh({ checkedAt: now - 1000, localHead: "aaa" }, "aaa", now, DEFAULT_TTL_MS), true);
  assert.equal(isCacheFresh({ checkedAt: now - DEFAULT_TTL_MS - 1, localHead: "aaa" }, "aaa", now, DEFAULT_TTL_MS), false);
  assert.equal(isCacheFresh({ checkedAt: now - 1000, localHead: "aaa" }, "bbb", now, DEFAULT_TTL_MS), false);
  assert.equal(isCacheFresh(null, "aaa", now, DEFAULT_TTL_MS), false);
});

test("runSessionCheck detects e2e release-age and security updates when activeE2eVersion is set", async () => {
  const securityResult = await runSessionCheck({
    localHead: "aaaaaaa",
    fetchRemoteHead: async () => "aaaaaaa",
    targets: [],
    fetchLatestCommit: async () => null,
    activeE2eVersion: "0.26.1",
    resolveLatestE2e: async () => ({
      version: "0.26.2",
      reason: "security",
      advisories: ["GHSA-test-1234"],
    }),
  });
  assert.deepEqual(securityResult.e2eUpdate, {
    currentVersion: "0.26.1",
    targetVersion: "0.26.2",
    reason: "security",
    advisories: ["GHSA-test-1234"],
  });

  const secOut = formatHookOutput(securityResult);
  assert.equal(secOut.injectSteps.length, 1);
  assert.match(secOut.injectSteps[0].systemMessage.metadata.user_markdown, /セキュリティアップデート/);
  assert.match(secOut.injectSteps[0].systemMessage.metadata.user_markdown, /GHSA-test-1234/);

  const noActive = await runSessionCheck({
    localHead: "aaaaaaa",
    fetchRemoteHead: async () => "aaaaaaa",
    targets: [],
    fetchLatestCommit: async () => null,
    activeE2eVersion: null,
    resolveLatestE2e: async () => ({ version: "0.26.2", reason: "release-age", advisories: [] }),
  });
  assert.equal(noActive.e2eUpdate, null);
  assert.deepEqual(formatHookOutput(noActive), { injectSteps: [] });
});

test("checkE2eUpdate ignores downgrades and equal versions using semver comparison", async () => {
  const downgrade = await checkE2eUpdate({
    activeVersion: "0.26.2",
    resolveLatest: async () => ({ version: "0.26.1", reason: "release-age", advisories: [] }),
  });
  assert.equal(downgrade, null);

  const numericDowngrade = await checkE2eUpdate({
    activeVersion: "0.10.0",
    resolveLatest: async () => ({ version: "0.9.0", reason: "release-age", advisories: [] }),
  });
  assert.equal(numericDowngrade, null);

  const equal = await checkE2eUpdate({
    activeVersion: "0.26.2",
    resolveLatest: async () => ({ version: "0.26.2", reason: "release-age", advisories: [] }),
  });
  assert.equal(equal, null);

  const upgrade = await checkE2eUpdate({
    activeVersion: "0.9.0",
    resolveLatest: async () => ({ version: "0.10.0", reason: "release-age", advisories: [] }),
  });
  assert.equal(upgrade?.targetVersion, "0.10.0");
});
