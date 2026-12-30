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
import { dirname, join, posix, relative, resolve } from "node:path";

export const UPSTREAM_REPO = "https://github.com/cursor/plugins.git";
export const UPSTREAM_GITHUB_BASE = "https://github.com/cursor/plugins";

export const SYNCED_SKILLS = [
  "poteto-mode",
  "interrogate",
  "no-comments",
  "unslop",
  "architect",
  "arena",
  "swarm",
  "show-me-your-work",
  "correct",
  "no-prose",
  "reflect",
  "create-verification-skill",
  "maintain-verification-skill",
  "create-formal-verification-skill",
  "maintain-formal-verification-skill",
  "blast-radius",
  "why",
  "ketchup",
  "figure-it-out",
  "benchmark-checklist",
];

export const BUNDLED_AGENTS = [
  { source: "agents/poteto-agent.md", target: "skills/poteto-mode/agents/poteto-agent.md" },
  { source: "agents/comment-sicko.md", target: "skills/no-comments/agents/comment-sicko.md" },
];

export const CURSOR_TERMS = [
  { key: "`Task`", re: /`Task`|\bTask (tool|subagent|call)/ },
  { key: "`AskQuestion`", re: /AskQuestion/ },
  { key: "todolist", re: /\btodo ?list\b/i },
  { key: "generalPurpose", re: /generalPurpose/ },
  { key: "poteto-agent", re: /poteto-agent/ },
  { key: "comment-sicko", re: /comment-sicko/ },
  { key: "`readonly: true`", re: /readonly: (true|false)|readonly\/Ask/ },
  { key: '`environment: "cloud"`', re: /environment: "(cloud|local)"/ },
  { key: "cloud_base_branch", re: /cloud_base_branch/ },
  { key: "`run_in_background: true`", re: /run_in_background/ },
  { key: "`resume`", re: /`resume`/ },
  { key: "`file_attachments`", re: /file_attachments/ },
  { key: "claude-", re: /\bclaude-[a-z]+-\d/ },
  { key: "gemini-", re: /\bgemini-\d/ },
  { key: "inherit-parent", re: /inherit-parent/ },
  { key: "pstack-models.mdc", re: /pstack-models\.mdc/ },
  { key: ".cursor/skills/", re: /\.cursor\/skills/ },
  { key: "~/.cursor/plugins/", re: /\.cursor\/plugins|\.cursor-plugin/ },
  { key: ".cursor/rules/", re: /\.cursor\/rules|always-applied rule/ },
  { key: "agent-transcripts", re: /agent-transcripts|\.cursor\/projects/ },
  { key: "/loop", re: /`\/loop`/ },
  { key: "/deslop", re: /\/deslop|`deslop`/ },
  { key: "control-ui", re: /control-ui/ },
  { key: "control-cli", re: /control-cli/ },
  {
    key: "Cursor-only features",
    re: /Bugbot|Cursor [Aa]utomation|cursor\.(sh|com)\/automations|[Cc]loud [Aa]gent|built-in PR tool/,
  },
];

const MARKDOWN_LINK = /\]\(([^)\s]+)\)/g;
const ADAPTER_REL_PATH = "references/antigravity.md";
const EXCLUDED_REL_PATTERNS = [
  /^skills\/poteto-mode\/scripts\/package\.json$/,
  /^skills\/poteto-mode\/scripts\/bun\.lock$/,
  /^skills\/poteto-mode\/scripts\/bootstrap\.ts$/,
  /^skills\/poteto-mode\/scripts\/watch-pr\//,
];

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

export function injectAdapterNotice(markdown, adapterRelativePath = ADAPTER_REL_PATH) {
  const notice =
    `In Antigravity, read [the Antigravity adapter](${adapterRelativePath}) once per session before following this skill. ` +
    "It maps Cursor names in pstack skills to Antigravity tools, worktrees, and subagents.";
  if (markdown.includes(notice)) return markdown;
  if (!/^# /m.test(markdown)) {
    throw new Error("Expected SKILL.md to contain an H1 heading before injecting adapter notice.");
  }
  return markdown.replace(/^(# .*)(?:\n+|$)/m, `$1\n\n${notice}\n\n`);
}

export function findUncoveredCursorTerms(texts, adapterText) {
  const used = new Set();
  for (const text of texts) {
    for (const term of CURSOR_TERMS) {
      if (term.re.test(text)) used.add(term.key);
    }
  }
  return [...used].filter((key) => !adapterText.includes(key));
}

export function rewriteRelativeLinks({
  markdown,
  upstreamPath,
  renderedPath,
  renderedPaths,
  upstreamPathMap,
  hasUpstreamPath,
  isUpstreamDir = () => false,
}) {
  return markdown.replace(MARKDOWN_LINK, (match, href) => {
    const suffixIndex = href.search(/[#?]/);
    const rawTarget = suffixIndex === -1 ? href : href.slice(0, suffixIndex);
    const suffix = suffixIndex === -1 ? "" : href.slice(suffixIndex);
    if (!rawTarget || /^[a-z][a-z0-9+.-]*:/i.test(rawTarget)) return match;

    const normalizedTarget = posix.normalize(posix.join(posix.dirname(upstreamPath), rawTarget)).replace(/\/$/, "");
    if (normalizedTarget.startsWith("..")) return match;

    const mappedTarget = upstreamPathMap.get(normalizedTarget);
    if (mappedTarget && renderedPaths.has(mappedTarget)) {
      const rel = posix.relative(posix.dirname(renderedPath), mappedTarget);
      const trailingSlash = rawTarget.endsWith("/") && !rel.endsWith("/") ? "/" : "";
      return `](${rel}${trailingSlash}${suffix})`;
    }

    if (renderedPaths.has(normalizedTarget) || hasDirPrefix(renderedPaths, normalizedTarget)) {
      const rel = posix.relative(posix.dirname(renderedPath), normalizedTarget);
      const trailingSlash = rawTarget.endsWith("/") && !rel.endsWith("/") ? "/" : "";
      return `](${rel}${trailingSlash}${suffix})`;
    }

    if (hasUpstreamPath(normalizedTarget)) {
      const kind = isUpstreamDir(normalizedTarget) ? "tree" : "blob";
      return `](${UPSTREAM_GITHUB_BASE}/${kind}/main/pstack/${normalizedTarget}${suffix})`;
    }

    return match;
  });
}

function hasDirPrefix(pathSet, prefix) {
  for (const candidate of pathSet) {
    if (candidate.startsWith(`${prefix}/`)) return true;
  }
  return false;
}

function collectPrincipleSkills(sourceDir) {
  const skillsDir = join(sourceDir, "skills");
  return readdirSync(skillsDir)
    .filter((name) => name.startsWith("principle-") && existsSync(join(skillsDir, name, "SKILL.md")))
    .sort();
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

function buildRenderedTree(sourceDir, adapterEntry) {
  const rendered = new Map();
  const upstreamPathMap = new Map();
  const markdownSources = new Map();

  for (const skill of SYNCED_SKILLS) {
    const skillDir = join(sourceDir, "skills", skill);
    if (!existsSync(join(skillDir, "SKILL.md"))) {
      throw new Error(`Missing upstream skill: skills/${skill}/SKILL.md`);
    }

    for (const absPath of walkFiles(skillDir)) {
      const relFromPstack = toPosix(relative(sourceDir, absPath));
      if (isExcludedRelPath(relFromPstack)) continue;
      const renderedPath = relFromPstack;
      const entry = readFileEntry(absPath);
      if (renderedPath === `skills/${skill}/SKILL.md`) {
        entry.bytes = Buffer.from(injectAdapterNotice(entry.bytes.toString("utf8"), ADAPTER_REL_PATH), "utf8");
      }
      rendered.set(renderedPath, entry);
      upstreamPathMap.set(relFromPstack, renderedPath);
      if (renderedPath.endsWith(".md")) {
        markdownSources.set(renderedPath, relFromPstack);
      }
    }

    rendered.set(`skills/${skill}/${ADAPTER_REL_PATH}`, {
      bytes: Buffer.from(adapterEntry.bytes),
      executable: false,
    });
  }

  for (const principle of collectPrincipleSkills(sourceDir)) {
    const upstreamPath = `skills/${principle}/SKILL.md`;
    const renderedPath = `skills/poteto-mode/principles/${principle}.md`;
    const entry = readFileEntry(join(sourceDir, upstreamPath));
    rendered.set(renderedPath, entry);
    upstreamPathMap.set(upstreamPath, renderedPath);
    markdownSources.set(renderedPath, upstreamPath);
  }

  for (const agent of BUNDLED_AGENTS) {
    const absPath = join(sourceDir, agent.source);
    if (!existsSync(absPath)) {
      throw new Error(`Missing upstream agent file: ${agent.source}`);
    }
    const entry = readFileEntry(absPath);
    rendered.set(agent.target, entry);
    upstreamPathMap.set(agent.source, agent.target);
    markdownSources.set(agent.target, agent.source);
  }

  const renderedPaths = new Set(rendered.keys());
  const hasUpstreamPath = (relPath) => existsSync(join(sourceDir, relPath));
  const isUpstreamDir = (relPath) => existsSync(join(sourceDir, relPath)) && statSync(join(sourceDir, relPath)).isDirectory();

  for (const [renderedPath, upstreamPath] of markdownSources) {
    const entry = rendered.get(renderedPath);
    const rewritten = rewriteRelativeLinks({
      markdown: entry.bytes.toString("utf8"),
      upstreamPath,
      renderedPath,
      renderedPaths,
      upstreamPathMap,
      hasUpstreamPath,
      isUpstreamDir,
    });
    entry.bytes = Buffer.from(rewritten, "utf8");
  }

  return rendered;
}

function collectOnDiskSyncedFiles(repoDir) {
  const onDisk = new Map();
  for (const skill of SYNCED_SKILLS) {
    const skillDir = join(repoDir, "skills", skill);
    for (const absPath of walkFiles(skillDir)) {
      const relPath = toPosix(relative(repoDir, absPath));
      onDisk.set(relPath, readFileEntry(absPath));
    }
  }
  return onDisk;
}

export function syncPstack({ sourceDir, repoDir, checkOnly = false }) {
  const pluginJsonPath = join(sourceDir, "plugin.json");
  if (!existsSync(pluginJsonPath)) {
    throw new Error(`Invalid pstack source directory (missing plugin.json): ${sourceDir}`);
  }

  const adapterPath = join(repoDir, "harness/antigravity.md");
  if (!existsSync(adapterPath)) {
    throw new Error(`Missing Antigravity adapter file: ${adapterPath}`);
  }
  const adapterEntry = readFileEntry(adapterPath);
  const adapterText = adapterEntry.bytes.toString("utf8");

  const rendered = buildRenderedTree(sourceDir, adapterEntry);

  const markdownTexts = [];
  for (const [relPath, entry] of rendered) {
    if (relPath.endsWith(".md") && !relPath.endsWith(ADAPTER_REL_PATH)) {
      markdownTexts.push(entry.bytes.toString("utf8"));
    }
  }
  const missingTerms = findUncoveredCursorTerms(markdownTexts, adapterText);
  if (missingTerms.length > 0) {
    throw new Error(`harness/antigravity.md is missing mappings for Cursor terms: ${missingTerms.join(", ")}`);
  }

  const pluginMeta = JSON.parse(readFileSync(pluginJsonPath, "utf8"));
  const principles = collectPrincipleSkills(sourceDir);
  const upstreamCommit = resolveUpstreamCommit(sourceDir);
  const syncManifest = {
    upstream: UPSTREAM_GITHUB_BASE,
    pluginVersion: pluginMeta.version,
    upstreamCommit,
    syncedSkills: SYNCED_SKILLS,
    bundledPrinciplesCount: principles.length,
    bundledAgents: BUNDLED_AGENTS.map((a) => a.target),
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

  const manifestPath = join(repoDir, "harness/pstack-sync.json");
  if (drifted.length === 0 && existsSync(manifestPath)) {
    return { drifted: [], syncManifest };
  }

  for (const skill of SYNCED_SKILLS) {
    rmSync(join(repoDir, "skills", skill), { recursive: true, force: true });
  }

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

function cloneUpstreamPstack(tempRoot) {
  const cloneDir = join(tempRoot, "cursor-plugins");
  execFileSync("git", ["clone", "--filter=blob:none", "--no-checkout", "--depth=1", UPSTREAM_REPO, cloneDir], {
    stdio: "inherit",
  });
  execFileSync("git", ["-C", cloneDir, "sparse-checkout", "set", "pstack"], { stdio: "inherit" });
  execFileSync("git", ["-C", cloneDir, "checkout"], { stdio: "inherit" });
  return join(cloneDir, "pstack");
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
  const scriptDir = import.meta.dirname;
  const repoDir = resolve(scriptDir, "..");

  let tempRoot = null;
  try {
    let sourceDir = explicitSource;
    if (!sourceDir) {
      tempRoot = mkdtempSync(join(tmpdir(), "pstack-sync-"));
      sourceDir = cloneUpstreamPstack(tempRoot);
    }

    const result = syncPstack({ sourceDir, repoDir, checkOnly });
    if (checkOnly) {
      if (result.drifted.length > 0) {
        for (const path of result.drifted.slice(0, 30)) console.error(`DRIFT ${path}`);
        console.error(`${result.drifted.length} synced file(s) drifted. Run node scripts/sync-pstack.mjs.`);
        process.exit(1);
      }
      console.log(
        `pstack sync is up to date (${result.syncManifest.syncedSkills.length} skills, ${result.syncManifest.bundledPrinciplesCount} bundled principles).`,
      );
      return;
    }

    console.log(
      `Synced pstack v${result.syncManifest.pluginVersion}: ${result.syncManifest.syncedSkills.length} skills, ${result.syncManifest.bundledPrinciplesCount} bundled principles.`,
    );
  } finally {
    if (tempRoot) rmSync(tempRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  runCli();
}
