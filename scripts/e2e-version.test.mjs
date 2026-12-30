import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  E2E_PACKAGE,
  E2E_WEB_PACKAGE,
  MIN_RELEASE_AGE_MS,
  compareSemver,
  parseSemver,
  resolveE2ePackages,
  resolveE2eVersion,
  resolveSafeVersion,
  selectMatureVersion,
} from "./e2e-version.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW_MS = Date.parse("2026-12-30T00:00:00.000Z");

test("parseSemver accepts only stable major.minor.patch versions", () => {
  assert.deepEqual(parseSemver("0.26.1"), { major: 0, minor: 26, patch: 1 });
  assert.equal(parseSemver("0.27.0-rc.1"), null);
  assert.equal(parseSemver("0.27.0-alpha.0"), null);
  assert.equal(parseSemver("modified"), null);
  assert.equal(parseSemver("created"), null);
});

test("compareSemver compares numeric components rather than lexicographical order", () => {
  assert.equal(compareSemver("0.9.0", "0.10.0"), -1);
  assert.equal(compareSemver("0.10.0", "0.9.0"), 1);
  assert.equal(compareSemver("1.0.0", "0.99.99"), 1);
  assert.equal(compareSemver("0.26.1", "0.26.1"), 0);
});

test("selectMatureVersion enforces exact 7-day release age boundary and skips prereleases", () => {
  const versionTimes = {
    created: "2026-01-01T00:00:00.000Z",
    modified: "2026-12-29T00:00:00.000Z",
    "0.9.0": new Date(NOW_MS - 10 * DAY_MS).toISOString(),
    "0.10.0": new Date(NOW_MS - MIN_RELEASE_AGE_MS).toISOString(),
    "0.11.0-rc.1": new Date(NOW_MS - 9 * DAY_MS).toISOString(),
    "0.11.0": new Date(NOW_MS - MIN_RELEASE_AGE_MS + 1).toISOString(),
  };

  assert.equal(selectMatureVersion({ versionTimes, nowMs: NOW_MS }), "0.10.0");
});

test("selectMatureVersion returns null when no stable version meets release age", () => {
  const versionTimes = {
    "0.26.1": new Date(NOW_MS - 6 * DAY_MS).toISOString(),
    "0.26.2": new Date(NOW_MS - 1 * DAY_MS).toISOString(),
  };

  assert.equal(selectMatureVersion({ versionTimes, nowMs: NOW_MS }), null);
});

test("resolveSafeVersion returns mature version when OSV reports no vulnerabilities", () => {
  const versionTimes = {
    "0.26.1": new Date(NOW_MS - 10 * DAY_MS).toISOString(),
    "0.27.0": new Date(NOW_MS - 2 * DAY_MS).toISOString(),
  };

  const resolved = resolveSafeVersion({
    versionTimes,
    vulnsResponse: {},
    nowMs: NOW_MS,
  });

  assert.deepEqual(resolved, {
    version: "0.26.1",
    reason: "release-age",
    publishedAt: versionTimes["0.26.1"],
    advisories: [],
  });
});

test("resolveSafeVersion bypasses 7-day wait only to apply minimal published security fix", () => {
  const versionTimes = {
    "0.26.1": new Date(NOW_MS - 10 * DAY_MS).toISOString(),
    "0.26.2": new Date(NOW_MS - 3 * DAY_MS).toISOString(),
    "0.26.3": new Date(NOW_MS - 2 * DAY_MS).toISOString(),
    "0.27.0": new Date(NOW_MS - 1 * DAY_MS).toISOString(),
  };
  const vulnsResponse = {
    vulns: [
      {
        id: "GHSA-aaaa-1111",
        affected: [
          {
            package: { name: "e2e", ecosystem: "npm" },
            ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "0.26.2" }] }],
          },
        ],
      },
      {
        id: "GHSA-bbbb-2222",
        affected: [
          {
            package: { name: "e2e", ecosystem: "npm" },
            ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "0.26.3" }] }],
          },
        ],
      },
    ],
  };

  const resolved = resolveSafeVersion({
    versionTimes,
    vulnsResponse,
    nowMs: NOW_MS,
  });

  assert.deepEqual(resolved, {
    version: "0.26.3",
    reason: "security",
    baseMatureVersion: "0.26.1",
    publishedAt: versionTimes["0.26.3"],
    advisories: ["GHSA-aaaa-1111", "GHSA-bbbb-2222"],
  });
});

test("resolveSafeVersion keeps mature version when advisory has no published fix yet", () => {
  const versionTimes = {
    "0.26.1": new Date(NOW_MS - 10 * DAY_MS).toISOString(),
    "0.26.2": new Date(NOW_MS - 1 * DAY_MS).toISOString(),
  };
  const vulnsResponse = {
    vulns: [
      {
        id: "GHSA-unfixed",
        affected: [
          {
            package: { name: "e2e", ecosystem: "npm" },
            ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "0.26.9" }] }],
          },
        ],
      },
    ],
  };

  const resolved = resolveSafeVersion({
    versionTimes,
    vulnsResponse,
    nowMs: NOW_MS,
  });

  assert.deepEqual(resolved, {
    version: "0.26.1",
    reason: "release-age",
    publishedAt: versionTimes["0.26.1"],
    advisories: [],
    pendingAdvisories: ["GHSA-unfixed"],
  });
});

test("resolveE2eVersion caches results within TTL and falls back to stale cache on network error", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "e2e-version-test-"));
  const cachePath = join(tempDir, "cache.json");
  let metadataCalls = 0;

  try {
    const versionTimes = {
      "0.26.1": new Date(NOW_MS - 10 * DAY_MS).toISOString(),
    };

    const first = await resolveE2eVersion({
      nowMs: NOW_MS,
      cachePath,
      fetchVersionTimes: async () => {
        metadataCalls += 1;
        return versionTimes;
      },
      fetchOsvVulnerabilities: async () => ({}),
    });
    assert.equal(first?.version, "0.26.1");
    assert.equal(metadataCalls, 1);

    const second = await resolveE2eVersion({
      nowMs: NOW_MS + 60 * 1000,
      cachePath,
      fetchVersionTimes: async () => {
        metadataCalls += 1;
        return versionTimes;
      },
      fetchOsvVulnerabilities: async () => ({}),
    });
    assert.equal(second?.version, "0.26.1");
    assert.equal(metadataCalls, 1);

    const offlineFallback = await resolveE2eVersion({
      nowMs: NOW_MS + 10 * 60 * 60 * 1000,
      cachePath,
      fetchVersionTimes: async () => null,
      fetchOsvVulnerabilities: async () => null,
    });
    assert.equal(offlineFallback?.version, "0.26.1");
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("resolveE2ePackages resolves both e2e and @e2e-dev/web with release-age policy", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "e2e-packages-test-"));
  const cachePath = join(tempDir, "cache.json");

  try {
    const map = {
      [E2E_PACKAGE]: {
        "0.26.1": new Date(NOW_MS - 10 * DAY_MS).toISOString(),
        "0.27.0": new Date(NOW_MS - 1 * DAY_MS).toISOString(),
      },
      [E2E_WEB_PACKAGE]: {
        "0.17.2": new Date(NOW_MS - 10 * DAY_MS).toISOString(),
        "0.18.0": new Date(NOW_MS - 2 * DAY_MS).toISOString(),
      },
    };
    const resolved = await resolveE2ePackages({
      nowMs: NOW_MS,
      cachePath,
      fetchVersionTimes: async (pkg) => map[pkg] ?? null,
      fetchOsvVulnerabilities: async () => ({}),
    });
    assert.equal(resolved?.cli?.version, "0.26.1");
    assert.equal(resolved?.web?.version, "0.17.2");
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("resolveE2ePackages refreshes @e2e-dev/web independently when resolveE2eVersion refreshes CLI cache", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "e2e-packages-independent-ttl-"));
  const cachePath = join(tempDir, "cache.json");
  const ttlMs = 60 * 60 * 1000;

  try {
    let cliVersion = "0.26.1";
    let webVersion = "0.17.2";
    const fetchVersionTimes = async (pkg) => {
      if (pkg === E2E_PACKAGE) {
        return { [cliVersion]: new Date(NOW_MS - 10 * DAY_MS).toISOString() };
      }
      if (pkg === E2E_WEB_PACKAGE) {
        return { [webVersion]: new Date(NOW_MS - 10 * DAY_MS).toISOString() };
      }
      return null;
    };

    const initial = await resolveE2ePackages({
      nowMs: NOW_MS,
      ttlMs,
      cachePath,
      fetchVersionTimes,
      fetchOsvVulnerabilities: async () => ({}),
    });
    assert.equal(initial?.cli?.version, "0.26.1");
    assert.equal(initial?.web?.version, "0.17.2");

    cliVersion = "0.26.2";
    webVersion = "0.18.0";

    const cliRefresh = await resolveE2eVersion({
      nowMs: NOW_MS + ttlMs + 1000,
      ttlMs,
      cachePath,
      fetchVersionTimes,
      fetchOsvVulnerabilities: async () => ({}),
    });
    assert.equal(cliRefresh?.version, "0.26.2");

    const refreshedPackages = await resolveE2ePackages({
      nowMs: NOW_MS + ttlMs + 2000,
      ttlMs,
      cachePath,
      fetchVersionTimes,
      fetchOsvVulnerabilities: async () => ({}),
    });
    assert.equal(refreshedPackages?.cli?.version, "0.26.2");
    assert.equal(refreshedPackages?.web?.version, "0.18.0");
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
