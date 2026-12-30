import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const E2E_PACKAGE = "e2e";
export const E2E_WEB_PACKAGE = "@e2e-dev/web";
export const MIN_RELEASE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const VERSION_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 4000;

export function parseSemver(version) {
  if (typeof version !== "string") return null;
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    throw new Error(`Invalid semver comparison: ${a} vs ${b}`);
  }
  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
  return 0;
}

export function selectMatureVersion({ versionTimes, nowMs = Date.now(), minReleaseAgeMs = MIN_RELEASE_AGE_MS }) {
  if (!versionTimes || typeof versionTimes !== "object") return null;

  let best = null;
  for (const [version, publishedAt] of Object.entries(versionTimes)) {
    if (!parseSemver(version)) continue;
    const publishedMs = Date.parse(publishedAt);
    if (!Number.isFinite(publishedMs)) continue;
    if (nowMs - publishedMs < minReleaseAgeMs) continue;
    if (!best || compareSemver(version, best) > 0) {
      best = version;
    }
  }
  return best;
}

function collectPublishedFixVersionForVuln({ vuln, matureVersion, versionTimes, packageName }) {
  const candidates = [];
  for (const affected of vuln?.affected ?? []) {
    if (affected?.package?.name !== packageName) continue;
    if (affected?.package?.ecosystem && affected.package.ecosystem.toLowerCase() !== "npm") continue;
    for (const range of affected?.ranges ?? []) {
      for (const event of range?.events ?? []) {
        const fixed = event?.fixed;
        if (!parseSemver(fixed)) continue;
        if (!Object.hasOwn(versionTimes, fixed)) continue;
        if (compareSemver(fixed, matureVersion) > 0) {
          candidates.push(fixed);
        }
      }
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort(compareSemver);
  return candidates[0];
}

export function resolveSafeVersion({
  versionTimes,
  vulnsResponse,
  nowMs = Date.now(),
  minReleaseAgeMs = MIN_RELEASE_AGE_MS,
  packageName = E2E_PACKAGE,
}) {
  const mature = selectMatureVersion({ versionTimes, nowMs, minReleaseAgeMs });
  if (!mature) return null;

  const vulns = Array.isArray(vulnsResponse?.vulns) ? vulnsResponse.vulns : [];
  if (vulns.length === 0) {
    return {
      version: mature,
      reason: "release-age",
      publishedAt: versionTimes[mature],
      advisories: [],
    };
  }

  let requiredFix = null;
  const fixedAdvisories = [];
  const pendingAdvisories = [];

  for (const vuln of vulns) {
    const id = typeof vuln?.id === "string" && vuln.id ? vuln.id : "UNKNOWN";
    const fixVersion = collectPublishedFixVersionForVuln({
      vuln,
      matureVersion: mature,
      versionTimes,
      packageName,
    });
    if (fixVersion) {
      fixedAdvisories.push(id);
      if (!requiredFix || compareSemver(fixVersion, requiredFix) > 0) {
        requiredFix = fixVersion;
      }
    } else {
      pendingAdvisories.push(id);
    }
  }

  if (requiredFix) {
    const resolved = {
      version: requiredFix,
      reason: "security",
      baseMatureVersion: mature,
      publishedAt: versionTimes[requiredFix],
      advisories: fixedAdvisories,
    };
    if (pendingAdvisories.length > 0) {
      resolved.pendingAdvisories = pendingAdvisories;
    }
    return resolved;
  }

  return {
    version: mature,
    reason: "release-age",
    publishedAt: versionTimes[mature],
    advisories: [],
    pendingAdvisories,
  };
}

export function resolveE2eCachePath() {
  if (process.env.PLUGIN_DATA) {
    return join(process.env.PLUGIN_DATA, "e2e-version-cache.json");
  }
  return join(tmpdir(), "agentfiles-e2e-version-cache.json");
}

export function readE2eCache(cachePath = resolveE2eCachePath()) {
  try {
    return existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : null;
  } catch {
    return null;
  }
}

export function writeE2eCache(data, cachePath = resolveE2eCachePath()) {
  try {
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, JSON.stringify(data), "utf8");
  } catch {}
}

export async function fetchNpmVersionTimes(packageName = E2E_PACKAGE) {
  const url = `https://registry.npmjs.org/${encodeURIComponent(packageName)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.time && typeof data.time === "object" ? data.time : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchOsvForVersion(version, packageName = E2E_PACKAGE) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch("https://api.osv.dev/v1/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        package: { name: packageName, ecosystem: "npm" },
        version,
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveSinglePackage({
  packageName,
  nowMs,
  minReleaseAgeMs,
  fetchVersionTimes,
  fetchOsvVulnerabilities,
}) {
  const versionTimes = await fetchVersionTimes(packageName);
  if (!versionTimes) return null;

  const mature = selectMatureVersion({ versionTimes, nowMs, minReleaseAgeMs });
  if (!mature) return null;

  const vulnsResponse = (await fetchOsvVulnerabilities(mature, packageName)) ?? {};
  return resolveSafeVersion({
    versionTimes,
    vulnsResponse,
    nowMs,
    minReleaseAgeMs,
    packageName,
  });
}

export async function resolveE2ePackages({
  nowMs = Date.now(),
  noCache = false,
  cachePath = resolveE2eCachePath(),
  minReleaseAgeMs = MIN_RELEASE_AGE_MS,
  ttlMs = VERSION_CACHE_TTL_MS,
  fetchVersionTimes = fetchNpmVersionTimes,
  fetchOsvVulnerabilities = fetchOsvForVersion,
} = {}) {
  const cached = readE2eCache(cachePath);
  if (
    !noCache &&
    cached?.resolved?.version &&
    cached?.webResolved?.version &&
    typeof cached.checkedAt === "number" &&
    nowMs - cached.checkedAt <= ttlMs &&
    typeof cached.webCheckedAt === "number" &&
    nowMs - cached.webCheckedAt <= ttlMs
  ) {
    return { cli: cached.resolved, web: cached.webResolved };
  }

  const [cli, web] = await Promise.all([
    resolveSinglePackage({
      packageName: E2E_PACKAGE,
      nowMs,
      minReleaseAgeMs,
      fetchVersionTimes,
      fetchOsvVulnerabilities,
    }),
    resolveSinglePackage({
      packageName: E2E_WEB_PACKAGE,
      nowMs,
      minReleaseAgeMs,
      fetchVersionTimes,
      fetchOsvVulnerabilities,
    }),
  ]);

  if (!cli || !web) {
    if (cached?.resolved?.version && cached?.webResolved?.version) {
      return { cli: cached.resolved, web: cached.webResolved };
    }
    return null;
  }

  writeE2eCache(
    {
      ...cached,
      checkedAt: nowMs,
      webCheckedAt: nowMs,
      resolved: cli,
      webResolved: web,
    },
    cachePath,
  );
  return { cli, web };
}

export async function resolveE2eVersion({
  nowMs = Date.now(),
  noCache = false,
  cachePath = resolveE2eCachePath(),
  minReleaseAgeMs = MIN_RELEASE_AGE_MS,
  ttlMs = VERSION_CACHE_TTL_MS,
  fetchVersionTimes = fetchNpmVersionTimes,
  fetchOsvVulnerabilities = fetchOsvForVersion,
} = {}) {
  const cached = readE2eCache(cachePath);
  if (
    !noCache &&
    cached?.resolved?.version &&
    typeof cached.checkedAt === "number" &&
    nowMs - cached.checkedAt <= ttlMs
  ) {
    return cached.resolved;
  }

  const resolved = await resolveSinglePackage({
    packageName: E2E_PACKAGE,
    nowMs,
    minReleaseAgeMs,
    fetchVersionTimes,
    fetchOsvVulnerabilities,
  });
  if (!resolved) {
    return cached?.resolved ?? null;
  }

  writeE2eCache(
    {
      ...cached,
      checkedAt: nowMs,
      resolved,
    },
    cachePath,
  );
  return resolved;
}

export function recordActiveE2eVersion(version, cachePath = resolveE2eCachePath()) {
  const cached = readE2eCache(cachePath) ?? {};
  writeE2eCache({ ...cached, activeVersion: version }, cachePath);
}
