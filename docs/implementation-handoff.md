# Implementation Handoff

## 現在の状態

Chrome Manifest V3のMVP実装は完了し、自動検査とChrome Stableの受け入れ確認を進めている段階です。

- `AGENTS.md` が常時読むべき開発ルールを定義する。
- `.agents/skills/chrome-extension-development/SKILL.md` がプロジェクト内に導入済み。
- `.claude/skills/chrome-extension-development` は同じスキルを参照するリンク。
- `docs/decisions.md` のADR-008〜ADR-016が、合意済み設計です。
- `src/domain/`、`src/shared/`、`src/platform/`に純粋ロジックとブラウザ境界があります。
- `src/content/`、`src/options/`、`src/service-worker/`、`src/github-attachment-adapter/`が実行エントリです。
- `docs/manual-test-results.md`が現在の検証状況を記録します。

## 新しいセッションの開始手順

1. `AGENTS.md` と本ファイルを読む。
2. `docs/requirements.md`、`docs/architecture.md`、`docs/decisions.md`を確認する。
3. `.env.local`へDevice Flowを有効にしたGitHub OAuth App client IDを設定する。
4. `pnpm install`後に`pnpm run check`と`pnpm run coverage`を実行する。
5. `pnpm run build`で作った`dist/`をChrome Stableへunpackedで読み込む。
6. `docs/testing.md`を非本番リポジトリで実施し、`docs/manual-test-results.md`へ記録する。
7. 画像付きIssueを3回連続で作成できたら、`docs/tasks.md`の関連タスクを完了へ更新する。

## 固定している初期方針

- キャプチャ座標はビューポート基準のCSSピクセルとする。
- MVPは自動スクロールせず、現在表示されている範囲だけを撮影する。
- クロスオリジンiframe内部は選択対象にせず、iframe全体を扱う。
- Issue画像欄は固定マーカー内だけを置換し、作成済みIssueを再利用する。
- 純粋ロジックは自動テストし、GitHub UI・OAuth・権限・ストア配布を手動検証する。
- Chrome・Edgeを先行し、Firefox、Safari macOSへ段階展開する。モバイルは別フェーズとする。

## 完了時の確認

- `docs/tasks.md` の完了項目、実行コマンド、関連テストを更新する。
- テスト用GitHubリポジトリだけで画像付きIssue作成を3回連続確認する。
- 元ページのアクティブ状態、GitHubタブの終了、失敗時の入力保持を確認する。
- トークン、スクリーンショット、ページ本文をログやコミットへ残さない。
