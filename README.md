# agentfiles

AI コーディングエージェント向けの個人グローバルルール・自作スキル・Antigravity 向け [pstack](https://github.com/cursor/plugins/tree/main/pstack) 同期構成の正本リポジトリ。

## 構成

- `plugin.json`: Antigravity ネイティブプラグインのマニフェスト（`rules/AGENTS.md` と `skills/` を一括ロード）
- `rules/AGENTS.md`: 全エージェント共通のグローバルルール
- `harness/antigravity.md`: `pstack` スキルの Cursor 語彙を Antigravity のツール・`git worktree`・サブエージェントへ読み替えるランタイム対応表
- `harness/pstack-sync.json`: 同期済み `pstack` バージョン・コミット・対象スキル一覧
- `harness/security-audit-sync.json`: 同期済み `cloudflare/security-audit-skill` コミット・ファイル数
- `scripts/sync-pstack.mjs`: 上流 `cursor/plugins/pstack` から選定スキルを取り込み、アダプター参照・24 原則・サブエージェント定義を同梱する同期スクリプト（`--check` 検証対応）
- `scripts/sync-security-audit.mjs`: 上流 `cloudflare/security-audit-skill` から `security-audit` を取り込み、明示呼び出し専用（`disable-model-invocation: true`・極短 `description`）へ変換して同期するスクリプト（`--check` 検証対応）
- `scripts/sync-all.mjs`: 全上流スキルの一括同期・検証・`~/.gemini/skills` との差分チェック（`--diff-installed`）を行うオーケストレーター
- `hooks.json` / `scripts/session-start-check.mjs`: Antigravity の `SessionStart` Hook。セッション開始時に `agentfiles` の `origin/main` 同期状態と、同期済みであれば `pstack` / `security-audit` の上流更新およびローカル利用中 `e2e` の更新有無を軽量チェックし、更新があるときだけ `user_markdown` で通知（モデルコンテキスト消費ゼロ・6 時間キャッシュ付き）
- `scripts/e2e-version.mjs` / `scripts/e2e-run.mjs`: 固定バージョンをリポジトリに書かず、公開から 7 日以上経過した最新安定版（および OSV 脆弱性検出時の最小修正版）を自動解決して `E2E_TELEMETRY_DISABLED=1` 付きでローカル `e2e`（`mcp` / `session` / `explore`）を起動するラッパー
- `skills/<skill-name>/SKILL.md`: Agent Skills 標準レイアウトのスキル群
  - **自作スキル**: `deslop`（PR 前の過剰設計・制作痕跡・暗黙前提・テスト品質清掃、`pstack` の `/deslop` 枠を兼ねる）、`code-upkeep`、`deps-followup`
  - **pstack 同期スキル（20 スキル）**: `poteto-mode`（22 Playbooks・24 原則・`worker.md`・`worktree-audit.sh` 同梱）、`interrogate`、`no-comments`（`comment-sicko` 同梱）、`unslop`、`architect`、`arena`、`swarm`、`show-me-your-work`、`correct`、`no-prose`、`reflect`、`create-verification-skill`、`maintain-verification-skill`、`create-formal-verification-skill`、`maintain-formal-verification-skill`、`blast-radius`、`why`、`ketchup`、`figure-it-out`、`benchmark-checklist`
  - **外部同期スキル（明示呼び出し専用）**: `security-audit`（[cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill) 由来、`disable-model-invocation: true`・テストファイル除外）

## 導入・復元

### Antigravity（プラグイン同期）

ローカルに clone したこのリポジトリを `~/.gemini/config/plugins.json` に登録することで、`rules/AGENTS.md`・`skills/`・`hooks.json` を一括でグローバル適用し、`git pull` / `git push` で GitHub と同期できます。マシン固有のルールは `~/.gemini/config/AGENTS.md` に残して併用できます。

`~/.gemini/config/plugins.json`（`path` には `agentfiles` の親ディレクトリの絶対パスを指定）:

```json
{
  "entries": [
    {
      "path": "C:/Users/<user>/go/src/github.com/bi9dri",
      "include_only": ["agentfiles"]
    }
  ]
}
```

※ Windows 環境では Directory Junction (`mklink /J`) や `~/` 表記が Antigravity GUI App の Language Server に認識されないため、`plugins.json` に絶対パス（スラッシュ区切り）を記述してください。

### その他のエージェント（スキル単体導入）

[skills CLI](https://github.com/vercel-labs/skills) を使ってグローバル導入します。

```bash
npx skills add bi9dri/agentfiles -g

npx skills add GoogleChrome/modern-web-guidance -g
npx skills add vercel-labs/agent-skills --skill react-best-practices -g
npx skills add cloudflare/skills --skill wrangler --skill workers-best-practices -g
```

### グローバルルール

`rules/AGENTS.md` を利用するエージェントのグローバルルール配置先へ配置（コピーまたはシンボリックリンク）します。

## 上流同期と手元・remote 環境への追従

Antigravity の `SessionStart` Hook（`hooks.json` → `scripts/session-start-check.mjs`）がセッション開始時に以下を軽量チェックし、更新が必要なときだけインライン通知します（最新なら無表示・モデルコンテキスト消費ゼロ・6 時間キャッシュ付き）。

1. ローカルの `agentfiles` が `origin/main` と同期されているか（遅れていれば `git pull` を案内）
2. `agentfiles` が最新なら、`pstack` と `security-audit` の対象ディレクトリに上流更新があるか（更新があれば `node scripts/sync-all.mjs` を案内）

### 手動チェック・一括同期・インストール差分チェック

```bash
node scripts/session-start-check.mjs --plain --no-cache
node --test scripts/*.test.mjs
node scripts/sync-all.mjs
node scripts/sync-all.mjs --check
node scripts/sync-all.mjs --diff-installed
```

- **ローカル Antigravity（`plugins.json` 参照）**: `git pull` で即反映されます。
- **Antigravity remote 環境（クラウド保存スキル）**: `node scripts/sync-all.mjs --diff-installed` で差分のあるスキルだけを確認し、該当スキルを `save_skill` で更新します。

### 個別同期

```bash
node scripts/sync-pstack.mjs [--check] [--source <path-to-pstack>]
node scripts/sync-security-audit.mjs [--check] [--source <path-to-security-audit-skill>]
```
