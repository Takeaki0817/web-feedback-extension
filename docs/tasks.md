# Implementation Tasks

## 2026-07-13の進捗

- コード実装済み: `T-001`〜`T-005`、`T-011`〜`T-014`、`T-101`〜`T-106`、`T-201`〜`T-306`、`T-401`〜`T-404`、`T-501`〜`T-503`、`T-602`、`T-603`
- 文書ドラフト済み: `T-002`、`T-003`、`T-604`、`T-605`
- 標準ツール検査済み: `pnpm run check`で型・Lint・Vitest 191件・Vite buildが成功。`pnpm run coverage`はStatements 96.93%、Branches 94.62%、Functions 100%、Lines 96.93%
- Chrome実機待ち: `T-107`、`T-504`、`T-601`と全MVP受け入れ条件
- 公開前の利用者入力待ち: OAuth App client ID、非本番test repository、privacy policyの運営者・連絡先・公開URL、Store listing画像

チェックボックスは、このファイル末尾の完了ルールどおり、実装・手動確認・文書更新がすべて終わるまで未完了のままにする。

## 進め方

最大リスクであるGitHub画像添付を最初に検証する。画像添付が成立しない場合、後続のフォーム・設定実装を広げずに方式を再判断する。

## Phase 0: プロジェクト基盤

- [ ] T-001: TypeScript + ViteのChrome Manifest V3プロジェクトを初期化する
  - `manifest.json`とビルド出力を作成
  - Service Worker、Content Script、Options Pageのエントリを用意
  - Requirements: NFR-002
- [ ] T-002: 開発用のunpacked extension読み込み手順をREADMEへ追記する
  - Requirements: NFR-006
- [ ] T-003: TypeScriptの型チェック・自動テスト・Lintの実行基盤を追加する
  - 実行コマンドを`README.md`と`AGENTS.md`へ反映
  - 純粋ロジックのカバレッジ計測を有効にする
  - Requirements: NFR-006
- [ ] T-004: ブラウザAPIを`platform/`境界へ隔離する
  - Chrome固有の呼び出しをドメインロジックから分離
  - Chrome・Edgeを基準にFirefox・Safariの差分を吸収できる形にする
  - Requirements: NFR-002, NFR-006
- [ ] T-005: キャプチャ検証用のローカルテストページを用意する
  - 固定要素、sticky要素、スクロール、同一オリジンiframe、クロスオリジンiframeを含める
  - Requirements: FR-CAP-002, FR-CAP-003, FR-CAP-004, FR-CAP-005

## Phase 0.5: 実装契約とテスト可能なドメイン層

- [ ] T-011: キャプチャ矩形・ビューポート交差・画像倍率のユーティリティを実装する
  - CSSピクセルとスクリーンショット画像ピクセルを分離
  - DPRとブラウザズームを含むテストを追加
  - Requirements: FR-CAP-004, FR-CAP-005
- [ ] T-012: Issueタイトル・本文・ラベル生成を実装する
  - 画面表示は「不具合・動かない」「見た目・操作」「文章・情報」「改善アイデア」、内部キーは`Bug`・`UI`・`Content`・`Improvement`
  - 固定画像マーカーを使った置換を実装
  - Requirements: FR-FORM-003, FR-FORM-004, FR-GH-002, FR-GH-003
- [ ] T-013: メッセージ型と報告処理の状態遷移を定義する
  - Issue未作成とIssue作成済みの再試行を分ける
  - Requirements: FR-GH-004, FR-GH-005, NFR-005
- [ ] T-014: 一時スクリーンショットと再試行レコードのデータ形状を定義する
  - 選択から送信開始まではメモリ、送信開始後は復旧用IndexedDBを使う
  - 成功時の削除条件をテストする
  - Requirements: FR-DATA-001, FR-DATA-002, FR-DATA-003

## Phase 1: 画像添付スパイク（最優先）

- [ ] T-101: テスト用GitHub IssueをAPIで作成する
  - プレースホルダー付き本文を送信
  - Requirements: FR-GH-001, FR-GH-002
- [ ] T-102: `active:false`のGitHub Issueタブを作成し、完了後に閉じる
  - 元ページをアクティブのまま維持
  - Requirements: FR-GH-005, NFR-001
- [ ] T-103: GitHub IssueページへContent Scriptを注入する
  - 添付UIの存在検出だけを先に実装
  - Requirements: NFR-006
- [ ] T-104: BlobをFileとしてGitHub添付UIへ渡す
  - `DataTransfer`と`change`イベントを検証
  - Requirements: FR-GH-003
- [ ] T-105: 添付完了と`user-attachments/assets/...` URLを検出する
  - DOM変化・textarea値・タイムアウトを実装
  - Requirements: FR-GH-003, FR-GH-004
- [ ] T-106: Issue本文のプレースホルダーを画像URLへ置換する
  - Requirements: FR-GH-003
- [ ] T-107: 画像添付スパイクの成功・失敗を記録し、方式を確定する
  - Requirements: NFR-006

## Phase 2: キャプチャエンジン

- [ ] T-201: 指摘モードの開始・終了を実装する
  - Requirements: FR-CAP-001
- [ ] T-202: ホバー要素ハイライトを実装する
  - Shadow DOMオーバーレイ
  - Requirements: FR-CAP-002, FR-CAP-006
- [ ] T-203: クリック・ドラッグ判定を実装する
  - 移動閾値を定数化
  - Requirements: FR-CAP-003, FR-CAP-004
- [ ] T-204: 表示中タブのスクリーンショット取得と切り抜きを実装する
  - devicePixelRatioを考慮
  - Requirements: FR-CAP-005
- [ ] T-205: 選択UIを隠して撮影する処理を実装する
  - Requirements: FR-CAP-005
- [ ] T-206: ヘルプアイコンとツールチップを実装する
  - Requirements: FR-CAP-006

## Phase 3: 報告パネル

- [ ] T-301: キャプチャプレビューを表示する
  - Requirements: FR-FORM-001
- [ ] T-302: ドラッグ可能な報告パネルを実装する
  - Requirements: FR-FORM-001
- [ ] T-303: 指摘種類・内容・補足を実装する
  - Requirements: FR-FORM-002, FR-FORM-005
- [ ] T-304: 自動タイトル生成と高度オプションを実装する
  - Requirements: FR-FORM-004
- [ ] T-305: 指摘種類とGitHubラベルのマッピングを実装する
  - 既定ラベルは`bug`・`ui`・`content`・`enhancement`。Options Pageで変更可能
  - Requirements: FR-FORM-003, FR-GH-002
- [ ] T-306: 成功・失敗・再試行状態を実装する
  - Requirements: FR-GH-004, FR-GH-005, NFR-005

## Phase 4: 認証・設定

- [ ] T-401: GitHub OAuth認証フローを実装する
  - Device Flowを有効にしたOAuth Appのclient IDを使い、client secretを配布物へ含めない
  - Requirements: FR-GH-001, NFR-003
- [ ] T-402: GitHub権限・Issue作成可否を確認する
  - `repo`スコープを使い、公開・privateリポジトリへの実効アクセスはGitHubアカウントとOrganizationのポリシーへ委ねる
  - Requirements: FR-GH-001, FR-GH-004
- [ ] T-403: Options Pageでドメイン・リポジトリを設定する
  - `chrome.storage.local`へ保存
  - Requirements: FR-GH-001
- [ ] T-404: ラベルマッピング設定を実装する
  - Requirements: FR-FORM-003

## Phase 5: 一時データ・エラー耐性

- [ ] T-501: 選択から送信開始までメモリ上のBlobを保持する
  - Requirements: FR-DATA-001
- [ ] T-502: 送信中の復旧用レコードをIndexedDBへ一時保存する
  - Requirements: FR-DATA-002
- [ ] T-503: 成功時のBlob・IndexedDB削除を実装する
  - Requirements: FR-DATA-003
- [ ] T-504: タブ終了・Service Worker停止・ネットワーク失敗をテストする
  - Requirements: NFR-005

## Phase 6: 公開前確認

- [ ] T-601: testing.mdの手動テストを全件実施する
- [ ] T-602: 権限を最小化し、不要なhost permissionを削除する
- [ ] T-603: スクリーンショット・トークン・ページ本文がログに出ないことを確認する
- [ ] T-604: Chrome Web Store公開用の説明・プライバシー情報を準備する
- [ ] T-605: 拡張機能の本番配布方式を決定する

## タスクの完了ルール

各タスクは、実装・手動確認・関連ドキュメント更新の3つが完了した時点で完了とする。
