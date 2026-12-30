import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function walkFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      if (name === ".DS_Store" || name === "node_modules") return [];
      const fullPath = join(dir, name);
      return statSync(fullPath).isDirectory() ? walkFiles(fullPath) : [fullPath];
    });
}

function toPosix(filePath) {
  return filePath.split("\\").join("/");
}

export function normalizeSkillMarkdown(text) {
  const normalized = text.replace(/\r\n/g, "\n").trimEnd();
  const match = /^---\n([\s\S]*?)\n---\n*([\s\S]*)$/.exec(normalized);
  if (!match) return normalized;
  const [, frontmatter, body] = match;
  const normalizedFm = frontmatter
    .split("\n")
    .map((line) => {
      const doubleQuoted = /^([a-zA-Z0-9_-]+):\s*("(?:[^"\\]|\\.)*")\s*$/.exec(line);
      if (doubleQuoted) {
        try {
          return `${doubleQuoted[1]}: ${JSON.parse(doubleQuoted[2])}`;
        } catch {
          return line;
        }
      }
      const singleQuoted = /^([a-zA-Z0-9_-]+):\s*'((?:[^']|'')*)'\s*$/.exec(line);
      if (singleQuoted) {
        return `${singleQuoted[1]}: ${singleQuoted[2].replace(/''/g, "'")}`;
      }
      return line;
    })
    .join("\n");
  return `---\n${normalizedFm}\n---\n${body}`;
}

function collectFilesMap(dir) {
  const map = new Map();
  for (const absPath of walkFiles(dir)) {
    const relPath = toPosix(relative(dir, absPath));
    map.set(relPath, readFileSync(absPath));
  }
  return map;
}

function filesDiffer(relPath, wantBytes, haveBytes) {
  if (!wantBytes || !haveBytes) return true;
  if (relPath === "SKILL.md") {
    return normalizeSkillMarkdown(wantBytes.toString("utf8")) !== normalizeSkillMarkdown(haveBytes.toString("utf8"));
  }
  return !wantBytes.equals(haveBytes);
}

export function diffInstalledSkills({ repoDir, installedDir = join(homedir(), ".gemini", "skills") }) {
  const skillsRoot = join(repoDir, "skills");
  if (!existsSync(skillsRoot)) return [];

  const skills = readdirSync(skillsRoot)
    .filter((name) => existsSync(join(skillsRoot, name, "SKILL.md")))
    .sort();

  return skills.map((skill) => {
    const wantMap = collectFilesMap(join(skillsRoot, skill));
    const targetDir = join(installedDir, skill);
    if (!existsSync(targetDir)) {
      return {
        skill,
        status: "missing",
        changedFiles: [...wantMap.keys()].sort(),
      };
    }

    const haveMap = collectFilesMap(targetDir);
    const changedFiles = [...new Set([...wantMap.keys(), ...haveMap.keys()])]
      .sort()
      .filter((relPath) => filesDiffer(relPath, wantMap.get(relPath), haveMap.get(relPath)));

    return {
      skill,
      status: changedFiles.length === 0 ? "up-to-date" : "drifted",
      changedFiles,
    };
  });
}

export function buildSyncPrBody({ pstackManifest, securityAuditManifest, changedPaths }) {
  const changedSkills = [
    ...new Set(
      changedPaths
        .map((p) => /^skills\/([^/]+)\//.exec(p)?.[1] ?? null)
        .filter((name) => name !== null),
    ),
  ].sort();

  const pstackCommit = pstackManifest?.upstreamCommit?.slice(0, 7) ?? "unknown";
  const secAuditCommit = securityAuditManifest?.upstreamCommit?.slice(0, 7) ?? "unknown";

  const lines = [
    "## Upstream Sync Summary",
    "",
    `- **pstack**: v${pstackManifest?.pluginVersion ?? "unknown"} (\`${pstackCommit}\`, ${pstackManifest?.syncedSkills?.length ?? 0} skills)`,
    `- **security-audit**: \`${secAuditCommit}\` (${securityAuditManifest?.fileCount ?? 0} files)`,
    `- **Review & Create PR**: https://github.com/bi9dri/agentfiles/compare/main...chore/sync-upstream?expand=1`,
    "",
    "### Changed Skills",
    ...(changedSkills.length > 0 ? changedSkills.map((name) => `- \`${name}\``) : ["- (metadata / non-skill files only)"]),
    "",
    "### Sync Local & Remote Environments After Merge",
    "",
    "- **Local Antigravity (`plugins.json`)**: `git pull` in `bi9dri/agentfiles`",
    "- **Antigravity Remote**: run `node scripts/sync-all.mjs --diff-installed` and sync changed skills via `save_skill`",
  ];
  return `${lines.join("\n")}\n`;
}

function parseCliArgs(argv) {
  let checkOnly = false;
  let diffInstalled = false;
  let prBody = false;
  let json = false;
  let installedDir = join(homedir(), ".gemini", "skills");

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") {
      checkOnly = true;
    } else if (arg === "--diff-installed") {
      diffInstalled = true;
    } else if (arg === "--pr-body") {
      prBody = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--installed-dir") {
      const value = argv[i + 1];
      if (!value) throw new Error("--installed-dir requires a directory path.");
      installedDir = resolve(value);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { checkOnly, diffInstalled, prBody, json, installedDir };
}

function readJsonIfExists(filePath) {
  return existsSync(filePath) ? JSON.parse(readFileSync(filePath, "utf8")) : null;
}

export function listChangedPaths(repoDir) {
  const statusOut = execFileSync("git", ["-C", repoDir, "status", "--porcelain"], { encoding: "utf8" }).trimEnd();
  if (statusOut) {
    return statusOut
      .split("\n")
      .map((line) => line.slice(3).trim())
      .filter(Boolean);
  }
  try {
    const diffOut = execFileSync("git", ["-C", repoDir, "diff", "--name-only", "origin/main...HEAD"], {
      encoding: "utf8",
    }).trim();
    return diffOut ? diffOut.split("\n").filter(Boolean) : [];
  } catch {
    return [];
  }
}

function runCli() {
  const args = parseCliArgs(process.argv.slice(2));
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const repoDir = resolve(scriptDir, "..");

  if (args.prBody) {
    const body = buildSyncPrBody({
      pstackManifest: readJsonIfExists(join(repoDir, "harness/pstack-sync.json")),
      securityAuditManifest: readJsonIfExists(join(repoDir, "harness/security-audit-sync.json")),
      changedPaths: listChangedPaths(repoDir),
    });
    process.stdout.write(body);
    return;
  }

  if (args.diffInstalled) {
    const results = diffInstalledSkills({ repoDir, installedDir: args.installedDir });
    const pending = results.filter((entry) => entry.status !== "up-to-date");
    if (args.json) {
      console.log(JSON.stringify({ installedDir: args.installedDir, pending, total: results.length }, null, 2));
      return;
    }
    if (pending.length === 0) {
      console.log(`All ${results.length} skills in agentfiles match ${args.installedDir}.`);
      return;
    }
    for (const entry of pending) {
      console.log(`${entry.status.toUpperCase()} ${entry.skill} (${entry.changedFiles.length} file(s))`);
    }
    return;
  }

  const syncScripts = ["sync-pstack.mjs", "sync-security-audit.mjs"];
  const extraArgs = args.checkOnly ? ["--check"] : [];
  for (const script of syncScripts) {
    execFileSync(process.execPath, [join(scriptDir, script), ...extraArgs], {
      cwd: repoDir,
      stdio: "inherit",
    });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli();
}
