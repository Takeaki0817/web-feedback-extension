# Manual Test Results

## Test run: 2026-07-14

### Environment

- Implementation revision: working tree（Git履歴なし）
- Chrome: 149.0.7827.201 installed
- OAuth App client ID: ローカル設定済み（GitHub OAuth App作成・Device Flow有効化済み、scopeは`repo`）
- Test repository: 未設定
- Unpacked build: `dist/`（Vite 8による正式ビルド、Chromeへ読み込み済み）

### Automated preflight

| Check | Result | Notes |
|---|---|---|
| JSON parse | PASS | `package.json`、`public/manifest.json`、`tsconfig.json` |
| Typecheck / lint | PASS | `pnpm run check`でTypeScript・ESLint成功 |
| Vitest + jsdom | PASS | 25ファイル、191件成功 |
| Coverage | PASS | Statements 96.93%、Branches 94.62%、Functions 100%、Lines 96.93% |
| Browser build | PASS | Vite 8でService Worker、Content、Options、adapterを`dist/`へ警告なしでbuild |
| Build script syntax | PASS | `node --check scripts/build.mjs` |
| `pnpm run check` | PASS | 型・Lint・191テスト・build成功 |
| Package inspection | PASS | 45KB zipを生成し、`.env`、source map、テストデータ、token/client secretの混入なし |
| Chrome control | PASS | Chrome Stableへ接続済み。ChatGPT Chrome ExtensionはDefault profileで導入・有効化済み |

### Required manual cases

| ID | Result | Evidence / notes |
|---|---|---|
| TAB-001 | PASS（初回フロー内で確認） | 2026-07-14 ユーザー実機確認。GitHub接続〜画像付きIssue作成の一連フローが動作（タブ挙動の個別証跡は未採取） |
| ATTACH-001 | PASS | 2026-07-14 ユーザー実機確認。画像添付を含むIssue作成に成功 |
| ISSUE-001 | PASS | 2026-07-14 ユーザー実機確認。本文への画像反映を確認 |
| CAP-001 | PASS | 初回実機確認でクリック時にShadow DOM host（全画面）を選択する不具合を検出。選択レイヤーをヒットテストから一時除外し、対象要素だけを撮影できることをユーザー実機で再確認 |
| CAP-002 | PASS | ローカル検証ページでドラッグ範囲のスクリーンショット取得をユーザー実機で確認 |
| FORM-001 | PASS（送信前まで） | 2026-07-14 17:31 ユーザー実機確認。バリデーションは送信時のみ発火（未入力でも他ボタンが1回で反応）・？ホバーで箇条書きツールチップ・2カラムの指摘種類・タイトル自動生成を確認。最終ステップ（Issue作成）はGitHub接続系テストと合わせて実施予定 |
| OPT-001 | PASS | 2026-07-14 17:31 ユーザー実機確認。フルパスURL入力が origin / owner+repo へ正規化されて保存されることを確認 |
| OPT-002 | PASS | 2026-07-14 17:31 ユーザー実機確認。ラベル対応が「高度なオプション」内で初期折りたたみ |
| OPT-003 | PASS | 2026-07-14 17:31 ユーザー実機確認。報告窓を開いたまま設定保存で表示がライブ更新 |

### MVP acceptance

| Criterion | Result |
|---|---|
| 画像付きIssueを3回連続作成 | NOT RUN |
| 元ページのactive状態を維持 | NOT RUN |
| 一時GitHubタブを後処理 | NOT RUN |
| 失敗時の入力保持 | NOT RUN |
| 外部画像ストレージへ未送信 | STATIC PASS |
| GitHub UI変更時に安全に失敗 | UNIT PASS / MANUAL NOT RUN |

### Next actions

1. GitHub接続〜画像付きIssue作成の一連フローは 2026-07-14 にユーザー実機で成功済み（上表）。
2. report-flow / tabs 系の品質修正（Codex残指摘対応）着地後の再ビルドで、GitHub接続系（特に添付〜本文更新とタブ後処理）を回帰確認する。
3. MVP受け入れの「画像付きIssueを3回連続作成」と、active tab維持・タブ後処理の証跡採取を最終ゲートとして実施する。

要件別の完成判定は[`completion-audit.md`](completion-audit.md)を参照する。
