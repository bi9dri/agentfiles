# agentfiles

AI コーディングエージェント向けの個人グローバルルールと自作スキルの正本リポジトリ。

## 構成

- `rules/AGENTS.md`: 全エージェント共通のグローバルルール
- `skills/<skill-name>/SKILL.md`: 自作スキル（Agent Skills 標準レイアウト）

## 導入・復元

### スキル

[skills CLI](https://github.com/vercel-labs/skills) を使ってグローバル導入します。

```bash
# 自作スキル（このリポジトリ。一覧確認は --list）
npx skills add bi9dri/agentfiles -g

# 外部由来スキル
npx skills add GoogleChrome/modern-web-guidance -g
npx skills add vercel-labs/agent-skills --skill react-best-practices -g
npx skills add cloudflare/skills --skill wrangler --skill workers-best-practices -g
```

### グローバルルール

`rules/AGENTS.md` を利用するエージェントのグローバルルール配置先へ配置（コピーまたはシンボリックリンク）します。
