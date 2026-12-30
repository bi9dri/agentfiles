---
name: deps-followup
description: ワークスペース配下のリポジトリ（単一または複数）を対象に、CI失敗やコンフリクトで滞留しているRenovate PRの修復、依存更新により不要になった一時的なoverrides/patchedDependenciesの整理、直近の依存更新に伴う非推奨API・破壊的変更への追従を「1テーマ=1PR」で実施するスキル。「滞留PRを直して」「Renovateが落ちている」「依存更新の後追いをして」などのリクエストや定期Automationで使用する。
---

# deps-followup

## 基本原則

1. `main` に直接 push しない。すべての変更はフィーチャーブランチまたは既存の `renovate/*` ブランチで行い、PR 経由でレビューする（自動マージしない）。
2. 1 テーマ = 1 PR。異なる種類の変更を混ぜない。
3. 1 回の実行あたり各リポジトリ最大 1〜2 PR まで。優先度の高いものから対応する。
4. 各リポジトリのローカルチェック（`AGENTS.md` / `package.json`）と GitHub Actions CI をすべて通す。

## ステップ 0: 対象リポジトリの特定

明示指定があればそれに従い、未指定なら現在のワークスペース配下の Git リポジトリを対象とする。各リポジトリの `owner/repo` は `gh repo view --json nameWithOwner -q .nameWithOwner`（または `git remote get-url origin`）で取得する。

## ステップ 1: 滞留している Renovate PR の救済（最優先）

自動マージ有効環境でオープンなまま残る Renovate PR は、CI 失敗・コンフリクト・承認待ち（`dependencyDashboardApproval`）のいずれかに該当する。

1. `gh pr list --repo <owner/repo>` でオープン PR を確認する。
2. `renovate/*` ブランチの PR が残っている場合:
   - `gh pr view <num> --repo <owner/repo> --json body,title,headRefName` と `gh run list --repo <owner/repo> --branch <headRefName>` で原因と CI ログを確認する。
   - 破壊的変更（API・型変更、削除されたオプション等）が原因なら、`renovate/*` ブランチをチェックアウトして新 API に適合させ、テストと CI を通して push する。
   - ツールチェーンのバンドル依存と Renovate 対象外（`enabled: false`）で個別ピン留めしている関連パッケージのバージョン不一致（例: `vite-plus` 更新でバンドルされた `vitest` が上がり、`@vitest/coverage-v8` が旧版のまま `vp test` が起動エラーになる）が原因なら、リリース経過日数（7 日ルール等）を確認したうえで該当パッケージをバンドル版に合わせて更新し、`pnpm-lock.yaml` を再生成して同じ `renovate/*` ブランチへ push する。
   - 親パッケージ更新済みで不要になった `overrides` 等との不整合が原因なら、`package.json` 側の `overrides` 整理を別 PR で行う。

## ステップ 2: 直近マージされた依存更新の後追い確認

1. `git -C <repo_dir> log --since="30 days ago" --oneline --grep="deps"` で直近の依存更新を確認する。
2. 以下を抽出する:
   - 不要になった一時的 `overrides` / `patchedDependencies` / `minimumReleaseAgeExclude`: `package.json` や `pnpm-workspace.yaml` に残る一時的な回避策が直接依存の更新や 7 日経過で不要になっていれば削除する。
   - `@deprecated`・破壊的変更: 直近更新されたライブラリやツールチェーンで非推奨となった設定・型・API を新仕様へ移行する。

## ステップ 3: PR 作成と検証

新規 PR は候補ごとにブランチ（`chore/deps-followup-<topic>`）を切り、以下の内容で作成する:

- Title: 変更内容が簡潔にわかるタイトル
- Body: 背景・目的（対象の依存更新・PR）、変更内容（API・設定の要点）、検証結果（テスト・ビルド・CI）
