---
name: code-upkeep
description: ワークスペース配下のリポジトリ（単一または複数）を定期監査し、ランタイム設定（Cloudflare compatibility_date等）の鮮度維持、Linter警告の解消、新しい標準APIやフレームワーク推奨パターンへの段階的モダナイズを「1テーマ=1PR」で提案・作成するスキル。「コードを手入れして」「定期メンテナンスして」「モダナイズして」「compatibility_dateを更新して」などのリクエストや定期Automationで使用する。
---

# code-upkeep

## 基本原則

1. `main` に直接 push しない。すべての変更はフィーチャーブランチを切り PR を作成する（自動マージしない）。
2. 1 テーマ = 1 PR。異なる種類の変更を混ぜない。
3. 1 回の実行あたり各リポジトリ最大 1〜2 PR まで。優先度の高いものから対応する。
4. 各リポジトリのローカルチェック（`AGENTS.md` / `package.json`）と GitHub Actions CI をすべて通す。

## ステップ 0: 対象リポジトリの特定

明示指定があればそれに従い、未指定なら現在のワークスペース配下の Git リポジトリを対象とする。

## ステップ 1: 手入れ候補のスキャン

導入済みの専門スキル（`workers-best-practices`・`modern-web-guidance` 等）があれば併せて参照する。

### A. ランタイム・ツール設定の鮮度維持
- Cloudflare Workers `compatibility_date`: `wrangler.jsonc` / `wrangler.json` / `wrangler.toml`（`node_modules` 除外）を検索し、1 ヶ月以上古ければ直近の日付（またはインストール済み `workerd` が対応する最新日付）へ引き上げて型生成・型チェック・テスト・ビルドを検証する。
- Linter / TypeScript / ビルド設定: 非推奨オプションや古い設定記述を現行ツールの推奨設定へ更新する。

### B. Linter 警告・非推奨 API（`@deprecated`）の解消
- リポジトリ定義のチェック・lint コマンド（`vp check`, `vp lint`, `pnpm lint`, `bun run --bun lint` 等）を実行し、warning や `@deprecated` シンボルの使用箇所を解消する。

### C. 標準 API・フレームワーク推奨パターンへの段階的移行
- 対象ランタイムが対応する新しい標準 API（`Temporal`, `Intl.Segmenter`, `RegExp.escape`, `Iterator` helpers 等）やフレームワークの現行推奨パターンへ安全に置き換えられる箇所を小さな単位でリファクタリングする。

## ステップ 2: PR 作成と検証

候補ごとにブランチ（`chore/upkeep-<topic>` または `refactor/<topic>`）を切り、以下の内容で PR を作成する:

- Title: 変更内容が簡潔にわかるタイトル
- Body: 背景・目的、変更内容（設定・API の要点）、検証結果（テスト・ビルド・CI）
