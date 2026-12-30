---
name: deps-followup
description: ワークスペース配下のリポジトリ（単一または複数）を対象に、CI失敗やコンフリクトで滞留しているRenovate PRの修復、依存更新により不要になった一時的なoverrides/patchedDependenciesの整理、直近の依存更新に伴う非推奨API・破壊的変更への追従を「1テーマ=1PR」で実施するスキル。「滞留PRを直して」「Renovateが落ちている」「依存更新の後追いをして」などのリクエストや定期Automationで使用する。
---
# Dependency Update Follow-up Skill (`deps-followup`)

Renovate 等の自動更新ツールが開いた PR や直近マージされた依存更新に対して、コード・設定側の後追い対応（CI 失敗修復、不要になった回避策の削除、非推奨 API の追従）を安全に行うための手順。

## 基本原則

1. **main に直接 push しない**: すべての変更はフィーチャーブランチ（または既存の `renovate/*` ブランチ）で行い、PR 経由でレビューできるようにする（自動マージはしない）。
2. **1 テーマ = 1 PR**: 異なる種類の変更を 1 つの PR に混ぜない。
3. **1 回の実行あたり各リポジトリ最大 1〜2 PR まで**: レビュー負荷を抑えるため、優先度の高いものから順に対応する。
4. **ローカルチェックと CI の完全通過**: 各リポジトリの `AGENTS.md` に定められたローカルチェックおよび GitHub Actions CI がすべてグリーンであることを確認する。

---

## ステップ 0: 対象リポジトリの特定

ユーザーが対象リポジトリを明示していればそれに従い、指定がない場合は現在のワークスペース配下の Git リポジトリ（単一リポジトリならカレント、複数リポジトリならワークスペース内の各リポジトリ）を対象とする。

各リポジトリの `owner/repo` は `gh repo view --json nameWithOwner -q .nameWithOwner`（または `git remote get-url origin`）から取得する。

---

## ステップ 1: 滞留している Renovate PR の救済（最優先）

自動マージが有効な環境では、オープンなまま残っている Renovate PR は「CI 失敗・コンフリクト・承認待ち（`dependencyDashboardApproval`）」のいずれかに該当する。

1. 対象リポジトリのオープン PR を確認する:
   ```bash
   gh pr list --repo <owner/repo>
   ```
2. `renovate/*` ブランチの PR が残っている場合:
   - `gh pr view <num> --repo <owner/repo> --json body,title,headRefName` で内容を確認する。
   - `gh run list --repo <owner/repo> --branch <headRefName>` で失敗している CI ログを確認する。
   - 破壊的変更（API 変更・型変更・削除されたオプション等）が原因であれば、その `renovate/*` ブランチをチェックアウトしてコードを新 API に適合させ、テストと CI を通して push する。
   - ツールチェーンがバンドルする依存と、Renovate 対象外（`enabled: false`）で個別ピン留めしている関連パッケージのバージョン不一致（例: `vite-plus` 更新でバンドルされた `vitest` が上がり、`@vitest/coverage-v8` が旧バージョンのまま残って `vp test` が起動エラーになる）が原因であれば、リリース経過日数（7 日ルール等）を確認したうえで該当パッケージをバンドル版に合わせてピン留め更新し、`pnpm-lock.yaml` を再生成して同じ `renovate/*` ブランチへ push する。
   - 既に親パッケージが更新されて不要になった `overrides` 等に対する不整合な PR であれば、`package.json` 側の `overrides` 整理を別 PR で行う。

---

## ステップ 2: 直近マージされた依存更新の後追い確認

1. 直近マージされた依存更新を確認する:
   ```bash
   git -C <repo_dir> log --since="30 days ago" --oneline --grep="deps"
   ```
2. 以下の観点で後追いが必要な箇所を抽出する:
   - **不要になった一時的 `overrides` / `patchedDependencies` / `minimumReleaseAgeExclude` の削除**:
     - `package.json` や `pnpm-workspace.yaml` にセキュリティ回避や互換性回避のための一時的な `overrides`（`pnpm.overrides` 等）や `patchedDependencies` が残っている場合、直接依存のアップデートで不要になっていないか確認し、不要なら削除する。
     - `pnpm-workspace.yaml` に `minimumReleaseAgeExclude` や一時的な `minimumReleaseAge` 緩和設定が残っている場合、対象パッケージが別バージョンへ更新済み・または公開から十分な日数（7 日以上）が経過して不要になっていないか確認し、不要なら削除する。
   - **依存更新に伴う `@deprecated`・破壊的変更の解消**:
     - 直近更新されたライブラリやツールチェーンで非推奨となった設定・型・API があれば、新仕様へ移行する。

---

## ステップ 3: PR 作成と検証

新規に作成する PR は候補ごとにブランチ（例: `chore/deps-followup-<topic>`）を切り、以下のフォーマットで作成する:

- **Title**: 変更内容が簡潔にわかるタイトル
- **Body**:
  - **背景・目的**: どの依存更新・PR に伴う後追い対応か
  - **変更内容**: 書き換えた API や整理した設定の要点
  - **検証結果**: 実行したテスト・ビルド・CI の結果
