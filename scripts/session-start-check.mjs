import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareSemver, parseSemver, readE2eCache, resolveE2eVersion } from "./e2e-version.mjs";

export const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 3500;

export function checkAgentfilesStatus({ localHead, remoteHead }) {
  if (!localHead || !remoteHead) {
    return { synced: null, localHead: localHead ?? null, remoteHead: remoteHead ?? null };
  }
  return {
    synced: localHead === remoteHead,
    localHead,
    remoteHead,
  };
}

export async function checkUpstreamUpdates({ targets, fetchLatestCommit }) {
  const results = await Promise.all(
    targets.map(async (target) => {
      if (!target.recordedCommit) return null;
      const latest = await fetchLatestCommit(target);
      if (!latest?.sha || latest.sha === target.recordedCommit) return null;
      return {
        name: target.name,
        currentCommit: target.recordedCommit,
        latestCommit: latest.sha,
        latestMessage: latest.message ?? "",
        latestDate: latest.date ?? "",
      };
    }),
  );
  return results.filter((item) => item !== null);
}

export async function checkE2eUpdate({ activeVersion, resolveLatest }) {
  if (!activeVersion || !resolveLatest) return null;
  const resolved = await resolveLatest();
  if (!resolved?.version || resolved.version === activeVersion) return null;
  if (
    parseSemver(resolved.version) &&
    parseSemver(activeVersion) &&
    compareSemver(resolved.version, activeVersion) <= 0
  ) {
    return null;
  }
  return {
    currentVersion: activeVersion,
    targetVersion: resolved.version,
    reason: resolved.reason ?? "release-age",
    advisories: Array.isArray(resolved.advisories) ? resolved.advisories : [],
  };
}

export async function runSessionCheck({
  localHead,
  fetchRemoteHead,
  targets,
  fetchLatestCommit,
  activeE2eVersion = null,
  resolveLatestE2e = null,
}) {
  const remoteHead = await fetchRemoteHead();
  const agentfilesStatus = checkAgentfilesStatus({ localHead, remoteHead });
  if (agentfilesStatus.synced !== true) {
    return { agentfilesStatus, upstreamUpdates: [], e2eUpdate: null };
  }
  const [upstreamUpdates, e2eUpdate] = await Promise.all([
    checkUpstreamUpdates({ targets, fetchLatestCommit }),
    checkE2eUpdate({ activeVersion: activeE2eVersion, resolveLatest: resolveLatestE2e }),
  ]);
  return { agentfilesStatus, upstreamUpdates, e2eUpdate };
}

export function isCacheFresh(cache, localHead, nowMs = Date.now(), ttlMs = DEFAULT_TTL_MS) {
  if (!cache || typeof cache.checkedAt !== "number") return false;
  if (cache.localHead !== localHead) return false;
  return nowMs - cache.checkedAt <= ttlMs;
}

export function formatMarkdownNotice({ agentfilesStatus, upstreamUpdates, e2eUpdate = null }) {
  if (agentfilesStatus.synced === false) {
    const localShort = agentfilesStatus.localHead.slice(0, 7);
    const remoteShort = agentfilesStatus.remoteHead.slice(0, 7);
    return (
      `> **agentfiles 更新あり**: ローカル (\`${localShort}\`) が \`origin/main\` (\`${remoteShort}\`) と同期されていません。` +
      `\`bi9dri/agentfiles\` で \`git pull\` を実行してください。`
    );
  }

  const sections = [];

  if (upstreamUpdates.length > 0) {
    sections.push(
      [
        "> **上流スキルの更新が検出されました** (`bi9dri/agentfiles` は最新です):",
        ...upstreamUpdates.map((u) => {
          const cur = u.currentCommit.slice(0, 7);
          const lat = u.latestCommit.slice(0, 7);
          const summary = u.latestMessage ? ` — ${u.latestMessage}` : "";
          return `> - \`${u.name}\`: \`${cur}\` → \`${lat}\`${summary}`;
        }),
        "> 更新するには `bi9dri/agentfiles` で `node scripts/sync-all.mjs` を実行してください。",
      ].join("\n"),
    );
  }

  if (e2eUpdate) {
    if (e2eUpdate.reason === "security") {
      const advisorySuffix =
        e2eUpdate.advisories.length > 0 ? ` (${e2eUpdate.advisories.map((id) => `\`${id}\``).join(", ")})` : "";
      sections.push(
        `> **e2e セキュリティアップデートあり**: \`${e2eUpdate.currentVersion}\` → \`${e2eUpdate.targetVersion}\`${advisorySuffix}。次回の \`scripts/e2e-run.mjs\` 実行時に自動適用されます。`,
      );
    } else {
      sections.push(
        `> **e2e 更新あり（7 日経過済み）**: \`${e2eUpdate.currentVersion}\` → \`${e2eUpdate.targetVersion}\`。次回の \`scripts/e2e-run.mjs\` 実行時に自動適用されます。`,
      );
    }
  }

  return sections.length > 0 ? sections.join("\n>\n") : null;
}

export function formatHookOutput({ agentfilesStatus, upstreamUpdates, e2eUpdate = null }) {
  const markdown = formatMarkdownNotice({ agentfilesStatus, upstreamUpdates, e2eUpdate });
  if (!markdown) return { injectSteps: [] };
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: "",
          metadata: {
            user_markdown: markdown,
          },
        },
      },
    ],
  };
}

function readLocalHead(repoDir) {
  try {
    return execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: REQUEST_TIMEOUT_MS,
    }).trim();
  } catch {
    return null;
  }
}

async function fetchOriginMainHead(repoDir) {
  try {
    const output = execFileSync("git", ["-C", repoDir, "ls-remote", "origin", "refs/heads/main"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: REQUEST_TIMEOUT_MS,
    }).trim();
    return output.split(/\s+/)[0] || null;
  } catch {
    return null;
  }
}

async function fetchGithubPathLatestCommit({ repo, path }) {
  const url = `https://api.github.com/repos/${repo}/commits?path=${encodeURIComponent(path)}&per_page=1`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "agentfiles-session-start-check",
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const commits = await res.json();
    const head = Array.isArray(commits) ? commits[0] : null;
    if (!head?.sha) return null;
    return {
      sha: head.sha,
      message: (head.commit?.message ?? "").split("\n")[0],
      date: head.commit?.committer?.date ?? "",
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function readJsonIfExists(filePath) {
  try {
    return existsSync(filePath) ? JSON.parse(readFileSync(filePath, "utf8")) : null;
  } catch {
    return null;
  }
}

function resolveTargets(repoDir) {
  const pstack = readJsonIfExists(join(repoDir, "harness/pstack-sync.json"));
  const secAudit = readJsonIfExists(join(repoDir, "harness/security-audit-sync.json"));
  return [
    {
      name: "pstack",
      repo: "cursor/plugins",
      path: "pstack",
      recordedCommit: pstack?.upstreamPathCommit ?? pstack?.upstreamCommit ?? null,
    },
    {
      name: "security-audit",
      repo: "cloudflare/security-audit-skill",
      path: "skills/security-audit",
      recordedCommit: secAudit?.upstreamPathCommit ?? secAudit?.upstreamCommit ?? null,
    },
  ];
}

function resolveCachePath() {
  if (process.env.PLUGIN_DATA) {
    return join(process.env.PLUGIN_DATA, "session-start-check.json");
  }
  return join(tmpdir(), "agentfiles-session-start-check.json");
}

function writeCacheSafe(cachePath, data) {
  try {
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, JSON.stringify(data), "utf8");
  } catch {}
}

async function runCli() {
  const argv = process.argv.slice(2);
  const plain = argv.includes("--plain");
  const noCache = argv.includes("--no-cache");

  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const repoDir = resolve(scriptDir, "..");
  const localHead = readLocalHead(repoDir);
  const cachePath = resolveCachePath();

  let result = null;
  if (!noCache) {
    const cached = readJsonIfExists(cachePath);
    if (isCacheFresh(cached, localHead)) {
      result = cached.result;
    }
  }

  if (!result) {
    const e2eCache = readE2eCache();
    result = await runSessionCheck({
      localHead,
      fetchRemoteHead: () => fetchOriginMainHead(repoDir),
      targets: resolveTargets(repoDir),
      fetchLatestCommit: fetchGithubPathLatestCommit,
      activeE2eVersion: e2eCache?.activeVersion ?? null,
      resolveLatestE2e: () => resolveE2eVersion({ noCache }),
    });
    if (result.agentfilesStatus.synced !== null) {
      writeCacheSafe(cachePath, { checkedAt: Date.now(), localHead, result });
    }
  }

  if (plain) {
    const notice = formatMarkdownNotice(result);
    console.log(notice ?? "agentfiles and upstream skills are up to date.");
    return;
  }

  console.log(JSON.stringify(formatHookOutput(result)));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch(() => {
    if (process.argv.includes("--plain")) {
      console.log("Skipped check due to error.");
    } else {
      console.log(JSON.stringify({ injectSteps: [] }));
    }
  });
}
