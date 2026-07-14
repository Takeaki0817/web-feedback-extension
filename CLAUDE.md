# Web Feedback Extension

Webアプリ閲覧中に見つけた不具合・改善点を、ページから離れずにスクリーンショット付きのGitHub Issueとして作成するChrome拡張機能（Manifest V3、MVP段階）。

リポジトリ構成・コマンド・コーディング規約・テスト・PR規約の単一ソースは以下:

@AGENTS.md

## クイックリファレンス

- 一括チェック: `pnpm run check`（typecheck + lint + test + build）
- ローカル検証ページ: `pnpm run dev` → http://127.0.0.1:5173/test-page.html
- ビルドは `vite build` ではなく `scripts/build.mjs`（`dist/` にunpacked extensionを生成）

## Gotchas（AGENTS.mdに書かれていない注意点）

- `.env.local` に `VITE_GITHUB_CLIENT_ID`（GitHub OAuth AppのDevice Flow用client ID）と `VITE_GITHUB_OAUTH_SCOPE`（既定 `repo`）が必要。client secretは扱わない・コミットしない。
- 実機検証は `chrome://extensions` から `dist/` をunpacked読み込み。手順と期待結果は `docs/testing.md`、実施記録は `docs/manual-test-results.md`。
- GitHub画像添付はGitHubページのUI操作に依存する最高リスク箇所。仕様は `docs/github-image-attachment.md`、DOM依存コードは `src/github-attachment-adapter/` のみに置く。
- 設計判断の経緯と却下案は `docs/decisions.md`。既存判断を覆す変更を提案する前に必ず確認する。

## スキル運用

- **chrome-extension-development**（プロジェクトスキル）: 拡張機能のコードを書く・レビューする時は常に参照。実体は `.agents/skills/chrome-extension-development/SKILL.md`。
- **typescript-best-practices**: `.ts` / `tsconfig.json` の読み書き時に参照。
- **codex-workflow**: 実装・修正後の品質ゲートとして参照。
- **playwright-cli**: ブラウザでの手動検証補助に使ってよいが、ランタイム依存には絶対に追加しない（AGENTS.mdの制約）。

## サブエージェント運用

- **Explore**: `src/` 横断のパターン調査・影響範囲確認に使う。
- **Plan**: 複数モジュール（service-worker / content / adapter）を跨ぐ変更の実装前計画に使う。
