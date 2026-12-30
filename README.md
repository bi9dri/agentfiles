# agentfiles

AI コーディングエージェント向けのグローバルルール・自作スキル・Antigravity 向け上流同期構成の正本リポジトリ。

## 構成

- `plugin.json`: Antigravity プラグインマニフェスト（`rules/AGENTS.md` と `skills/` を一括ロード）
- `rules/AGENTS.md`: 全エージェント共通のグローバルルール
- `harness/antigravity.md`: `pstack` スキルの Cursor 語彙を Antigravity へ読み替える対応表
- `harness/pstack-sync.json` / `harness/security-audit-sync.json`: 上流同期のメタデータと対象スキル一覧
- `scripts/sync-all.mjs` / `sync-pstack.mjs` / `sync-security-audit.mjs`: 上流スキルの同期・整合検証（`--check`）・`~/.gemini/skills` との差分確認（`--diff-installed`）
- `hooks.json` / `scripts/session-start-check.mjs`: Antigravity の `SessionStart` Hook
- `scripts/e2e-version.mjs` / `scripts/e2e-run.mjs`: 公開から 7 日以上経過した安定版（OSV 脆弱性検出時は最小修正版）を解決し、`E2E_TELEMETRY_DISABLED=1` 付きでローカル `e2e` を起動するラッパー
- `skills/`: 自作スキル（`deslop`・`code-upkeep`・`deps-followup`）および上流同期スキル（一覧は `harness/*-sync.json` を参照）

## 導入・復元

### Antigravity（プラグイン同期）

ローカルに clone した本リポジトリを `~/.gemini/config/plugins.json` に登録すると、`rules/AGENTS.md`・`skills/`・`hooks.json` がグローバル適用される。マシン固有ルールは `~/.gemini/config/AGENTS.md` に併用できる。

`~/.gemini/config/plugins.json`（`path` は `agentfiles` 親ディレクトリの絶対パス）:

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

Windows 環境では Directory Junction (`mklink /J`) や `~/` 表記が Antigravity GUI App の Language Server に認識されないため、`plugins.json` にはスラッシュ区切りの絶対パスを記述する。

### その他のエージェント

[skills CLI](https://github.com/vercel-labs/skills) で導入し、`rules/AGENTS.md` は各エージェントのグローバルルール配置先へコピーまたはシンボリックリンクする。

```bash
npx skills add bi9dri/agentfiles -g
npx skills add GoogleChrome/modern-web-guidance -g
npx skills add vercel-labs/agent-skills --skill react-best-practices -g
npx skills add cloudflare/skills --skill wrangler --skill workers-best-practices -g
```

## 上流同期と環境への追従

`SessionStart` Hook（`scripts/session-start-check.mjs`）はセッション開始時に `origin/main` との同期状態、上流スキル（`pstack`・`security-audit`）の更新、ローカル `e2e` の更新を 6 時間キャッシュ付きで軽量チェックし、更新があるときだけ `user_markdown` で通知する（モデルコンテキスト消費ゼロ）。

```bash
node scripts/session-start-check.mjs --plain --no-cache
node --test scripts/*.test.mjs
node scripts/sync-all.mjs
node scripts/sync-all.mjs --check
node scripts/sync-all.mjs --diff-installed
```

- ローカル Antigravity（`plugins.json` 参照）: `git pull` で反映される。
- Antigravity remote 環境: `node scripts/sync-all.mjs --diff-installed` で差分のあるスキルを確認し、`save_skill` で更新する。
- 個別同期: `node scripts/sync-pstack.mjs [--check] [--source <path>]` または `node scripts/sync-security-audit.mjs [--check] [--source <path>]` を実行する。
