import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const UPSTREAM_REPO = "https://github.com/cloudflare/security-audit-skill.git";
export const UPSTREAM_GITHUB_BASE = "https://github.com/cloudflare/security-audit-skill";
export const SKILL_NAME = "security-audit";
export const EXPLICIT_ONLY_DESCRIPTION =
  "Explicit invocation only: Cloudflare security-audit workflow (full audit, diff review, threat model). Use only when the user explicitly requests /security-audit or security-audit.";

const FRONTMATTER_BLOCK = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const EXCLUDED_REL_PATTERNS = [/\.test\.[^/]+$/];

function isExcludedRelPath(relPath) {
  return EXCLUDED_REL_PATTERNS.some((re) => re.test(relPath));
}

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

function readFileEntry(filePath) {
  return {
    bytes: readFileSync(filePath),
    executable: (statSync(filePath).mode & 0o111) !== 0,
  };
}

function toPosix(filePath) {
  return filePath.split("\\").join("/");
}

export function rewriteFrontmatterForExplicitOnly(markdown) {
  if (!FRONTMATTER_BLOCK.test(markdown)) {
    throw new Error("Expected SKILL.md to start with a YAML frontmatter block.");
  }
  const replacement = [
    "---",
    `name: ${SKILL_NAME}`,
    `description: ${JSON.stringify(EXPLICIT_ONLY_DESCRIPTION)}`,
    "disable-model-invocation: true",
    "---",
    "",
  ].join("\n");
  return markdown.replace(FRONTMATTER_BLOCK, replacement);
}

function resolveUpstreamCommit(sourceDir) {
  try {
    return execFileSync("git", ["-C", sourceDir, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

function buildRenderedTree(sourceDir) {
  const skillDir = join(sourceDir, "skills", SKILL_NAME);
  if (!existsSync(join(skillDir, "SKILL.md"))) {
    throw new Error(`Missing upstream skill: skills/${SKILL_NAME}/SKILL.md`);
  }

  const rendered = new Map();
  for (const absPath of walkFiles(skillDir)) {
    const relPath = toPosix(relative(sourceDir, absPath));
    if (isExcludedRelPath(relPath)) continue;
    const entry = readFileEntry(absPath);
    if (relPath === `skills/${SKILL_NAME}/SKILL.md`) {
      entry.bytes = Buffer.from(rewriteFrontmatterForExplicitOnly(entry.bytes.toString("utf8")), "utf8");
    }
    rendered.set(relPath, entry);
  }
  return rendered;
}

function collectOnDiskSyncedFiles(repoDir) {
  const onDisk = new Map();
  const skillDir = join(repoDir, "skills", SKILL_NAME);
  for (const absPath of walkFiles(skillDir)) {
    const relPath = toPosix(relative(repoDir, absPath));
    onDisk.set(relPath, readFileEntry(absPath));
  }
  return onDisk;
}

export function syncSecurityAudit({ sourceDir, repoDir, checkOnly = false }) {
  const rendered = buildRenderedTree(sourceDir);
  const upstreamCommit = resolveUpstreamCommit(sourceDir);
  const syncManifest = {
    upstream: UPSTREAM_GITHUB_BASE,
    upstreamCommit,
    skill: SKILL_NAME,
    explicitOnly: true,
    fileCount: rendered.size,
  };

  const onDisk = collectOnDiskSyncedFiles(repoDir);
  const drifted = [...new Set([...rendered.keys(), ...onDisk.keys()])]
    .sort()
    .filter((relPath) => {
      const want = rendered.get(relPath);
      const have = onDisk.get(relPath);
      return !want || !have || !want.bytes.equals(have.bytes) || want.executable !== have.executable;
    });

  if (checkOnly) {
    return { drifted, syncManifest };
  }

  const manifestPath = join(repoDir, "harness/security-audit-sync.json");
  if (drifted.length === 0 && existsSync(manifestPath)) {
    return { drifted: [], syncManifest };
  }

  rmSync(join(repoDir, "skills", SKILL_NAME), { recursive: true, force: true });

  for (const [relPath, entry] of rendered) {
    const destPath = join(repoDir, relPath);
    mkdirSync(dirname(destPath), { recursive: true });
    writeFileSync(destPath, entry.bytes);
    chmodSync(destPath, entry.executable ? 0o755 : 0o644);
  }

  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, `${JSON.stringify(syncManifest, null, 2)}\n`, "utf8");

  return { drifted: [], syncManifest };
}

function cloneUpstreamSecurityAudit(tempRoot) {
  const cloneDir = join(tempRoot, "security-audit-skill");
  execFileSync("git", ["clone", "--filter=blob:none", "--no-checkout", "--depth=1", UPSTREAM_REPO, cloneDir], {
    stdio: "inherit",
  });
  execFileSync("git", ["-C", cloneDir, "sparse-checkout", "set", `skills/${SKILL_NAME}`], { stdio: "inherit" });
  execFileSync("git", ["-C", cloneDir, "checkout"], { stdio: "inherit" });
  return cloneDir;
}

function parseCliArgs(argv) {
  let sourceDir = null;
  let checkOnly = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") {
      checkOnly = true;
    } else if (arg === "--source") {
      sourceDir = argv[i + 1] ?? null;
      if (!sourceDir) throw new Error("--source requires a directory path.");
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { sourceDir: sourceDir ? resolve(sourceDir) : null, checkOnly };
}

function runCli() {
  const { sourceDir: explicitSource, checkOnly } = parseCliArgs(process.argv.slice(2));
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const repoDir = resolve(scriptDir, "..");

  let tempRoot = null;
  try {
    let sourceDir = explicitSource;
    if (!sourceDir) {
      tempRoot = mkdtempSync(join(tmpdir(), "security-audit-sync-"));
      sourceDir = cloneUpstreamSecurityAudit(tempRoot);
    }

    const result = syncSecurityAudit({ sourceDir, repoDir, checkOnly });
    if (checkOnly) {
      if (result.drifted.length > 0) {
        for (const path of result.drifted.slice(0, 30)) console.error(`DRIFT ${path}`);
        console.error(`${result.drifted.length} synced file(s) drifted. Run node scripts/sync-security-audit.mjs.`);
        process.exit(1);
      }
      console.log(`security-audit sync is up to date (${result.syncManifest.fileCount} files).`);
      return;
    }

    console.log(
      `Synced ${SKILL_NAME} (${result.syncManifest.fileCount} files, commit ${result.syncManifest.upstreamCommit ?? "unknown"}).`,
    );
  } finally {
    if (tempRoot) rmSync(tempRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli();
}
