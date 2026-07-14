# MVP Completion Audit

最終監査日: 2026-07-13

## 判定

コード実装と標準自動検証は完了している。MVP完成判定は、Chrome Stableの必須手動テストが未完了のため**未達**とする。推測や自動検査を実機証跡の代用にしない。

## 自動検査の証拠

| Gate | Status | Evidence |
|---|---|---|
| 型・Lint・全テスト・build | PASS | `pnpm run check`成功 |
| 対象境界テスト | PASS | 一時タブ復旧、IndexedDB、報告フロー、Service Worker配線、Content起動配線の42件成功 |
| 全体Vitest | PASS | jsdomを含む25ファイル、191件成功 |
| 正式coverage | PASS | Statements 96.93%、Branches 94.62%、Functions 100%、Lines 96.93% |
| Browser build | PASS | Vite 8で4エントリを`dist/`へ警告なしでbuild |
| JSON・build script構文 | PASS | `jq empty`、`node --check scripts/build.mjs` |
| 正式コードレビュー | PASS | 最終レビューでMajor/Mediumなし |
| `pnpm run check` | PASS | TypeScript、ESLint、Vitest、Vite build成功 |
| `pnpm run coverage` | PASS | 全4指標で80%閾値を達成 |

## 機能・非機能要件

`実装`はコードの存在、`自動`は現在実行できたテスト、`実機`はChrome StableとGitHubでの証跡を表す。

| Requirement | 実装 | 自動 | 実機 | 主な証拠 |
|---|---|---|---|---|
| FR-CAP-001 指摘モード起動 | 済 | 型・bundle | 未 | `src/content/index.ts`、`src/content/controller.ts` |
| FR-CAP-002 要素ハイライト | 済 | 純粋矩形 | 未 | `src/content/controller.ts`、CAP-001 |
| FR-CAP-003 クリック要素選択 | 済 | gesture PASS | 未 | `src/domain/gesture.ts`、CAP-001 |
| FR-CAP-004 自由範囲選択 | 済 | gesture/capture PASS | 未 | `src/domain/gesture.ts`、CAP-002 |
| FR-CAP-005 選択UI非混入 | 済 | 世代・座標 PASS | 未 | `src/content/controller.ts`、`src/platform/capture.ts` |
| FR-CAP-006 ヘルプ表示 | 済 | bundle | 未 | `src/content/controller.ts`、`src/content/styles.ts` |
| FR-FORM-001 同一ページの可動パネル | 済 | Controller jsdom PASS | 未 | `src/content/controller.ts`、FORM-001 |
| FR-FORM-002 種類・内容・補足・送信先 | 済 | 契約 PASS | 未 | `src/content/controller.ts` |
| FR-FORM-003 種類別ラベル | 済 | issue/report-flow PASS | 未 | `src/domain/issue.ts`、`src/service-worker/report-flow.ts` |
| FR-FORM-004 自動タイトル編集 | 済 | issue PASS | 未 | `src/domain/issue.ts`、`src/content/controller.ts` |
| FR-FORM-005 必須入力エラー | 済 | 契約・Controller jsdom PASS | 未 | `src/content/controller.ts`、FORM-001 |
| FR-GH-001 認証済みIssue作成 | 済 | API/Device Flow PASS | 未 | `src/github/device-flow.ts`、`src/github/github-api.ts` |
| FR-GH-002 タイトル・本文・ラベル・環境 | 済 | issue/report-flow PASS | 未 | `src/domain/issue.ts`、ISSUE-001 |
| FR-GH-003 GitHub画像URL反映 | 済 | core/report-flow/adapter DOM PASS | 未 | `src/github-attachment-adapter/`、ATTACH-001、ISSUE-001 |
| FR-GH-004 添付失敗と再試行保持 | 済 | retry/report-flow/tab-cleanup PASS | 未 | `src/platform/retry-store.ts`、`src/service-worker/report-flow.ts` |
| FR-GH-005 元ページを遷移させない | 済 | tab ownership/close失敗 PASS | 未 | `src/platform/tabs.ts`、TAB-001 |
| FR-DATA-001 送信完了までBlob保持 | 済 | data URL/blob PASS | 未 | `src/content/controller.ts`、`src/shared/data-url.ts` |
| FR-DATA-002 IndexedDB一時保存 | 済 | IndexedDB PASS | 未 | `src/platform/retry-store.ts` |
| FR-DATA-003 完了後スクショ削除 | 済 | lifecycle/report-flow PASS | 未 | `src/service-worker/retry-lifecycle.ts`、`src/service-worker/report-flow.ts` |
| NFR-001 1画面完結 | 済 | bundle | 未 | `src/content/controller.ts` |
| NFR-002 一時権限 | 済 | manifest静的PASS | 未 | `public/manifest.json` |
| NFR-003 token非埋め込み | 済 | 静的・token PASS | 未 | `src/config.ts`、`src/platform/token.ts` |
| NFR-004 外部画像ストレージ不使用 | 済 | 送信先静的PASS | 未 | `public/manifest.json`、`docs/privacy.md` |
| NFR-005 個別失敗検出・入力保持 | 済 | error/retry/routing/tab-cleanup/Controller PASS | 未 | `src/shared/errors.ts`、T-504 |
| NFR-006 GitHub UI依存隔離 | 済 | bundle・review PASS | 未 | `src/github-attachment-adapter/` |

## 完了ゲート

| Gate | Status | 残り |
|---|---|---|
| Gate 1 基盤と実装契約 | COMPLETE | 標準check・coverage・正式レビュー完了 |
| Gate 2 画像添付スパイク | BLOCKED | TAB-001、ATTACH-001、ISSUE-001、3回連続成功、各回5秒以内の記録 |
| Gate 3 キャプチャと報告パネル | BLOCKED | CAP-001、CAP-002、FORM-001のChrome実機確認 |
| Gate 4 認証・設定・耐障害性 | BLOCKED | Device Flow、ログアウト、権限不足、Service Worker停止を実機確認 |
| Gate 5 受け入れと配布準備 | BLOCKED | 手動受け入れ、公開情報とStore画像（build/package検査は完了） |

## 必須手動ケース

| ID | Status | 必要な証拠 |
|---|---|---|
| TAB-001 | NOT RUN | 元ページactive維持、一時GitHubタブ非前面・終了 |
| ATTACH-001 | NOT RUN | GitHub previewと`user-attachments/assets/...` URL |
| ISSUE-001 | NOT RUN | Issue本文Markdownと実画像表示 |
| CAP-001 | NOT RUN | ホバー追従、要素一致、UI非混入 |
| CAP-002 | NOT RUN | ドラッグ矩形一致 |
| FORM-001 | NOT RUN | ラベル、自動・編集タイトル、必須入力、パネル移動 |

## 外部前提

- Chrome起動とブラウザ操作の明示許可
- 選択Chrome profileでChatGPT Chrome Extensionを導入・有効化
- Device Flowを有効にしたGitHub OAuth App client ID（`.env.local`）
- GitHubログイン済みChrome profile
- Issuesが有効な非本番`owner/repository`
- 公開時の運営者名、問い合わせ先、privacy policy URL、Store listing画像

これらが揃うまではMVP完成を宣言しない。
