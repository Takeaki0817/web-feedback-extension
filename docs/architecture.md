# Architecture

## 1. 採用方針

MVPはChrome拡張機能だけで構成する。バックエンド、PaaS、外部画像ストレージは使わない。

GitHub Issueの作成はREST API、画像添付はGitHub Issueページを非アクティブタブで開いて拡張機能から操作する。Playwrightは開発・実行時の必須依存にしない。

## 2. 全体構成

```mermaid
flowchart LR
  Page[対象Webページ]
  Content[Content Script\nキャプチャ・報告UI]
  Worker[Extension Service Worker\nChrome API・GitHub API]
  Options[Options Page\nGitHub認証・設定]
  GitHubAPI[GitHub REST API\nIssue作成・更新]
  GitHubPage[GitHub Issueページ\n画像添付UI]
  Temp[Memory / IndexedDB\n一時スクショ]

  Page <--> Content
  Content <--> Worker
  Options <--> Worker
  Worker <--> GitHubAPI
  Worker --> GitHubPage
  GitHubPage <--> Content
  Worker <--> Temp
```

## 3. コンポーネント責務

### 3.1 Content Script

対象ページとGitHub Issueページの両方に注入する。

対象ページでの責務:

- 指摘モード開始・終了
- ページ全体のキャプチャレイヤー表示
- `pointermove`によるホバー要素検出
- `pointerdown` / `pointermove` / `pointerup`によるクリック・ドラッグ判定
- `getBoundingClientRect()`による表示領域取得
- キャプチャ枠・ヘルプアイコン表示
- 報告パネル表示・移動・入力管理

GitHubページでの責務:

- Issueページの添付UI検出
- スクリーンショットBlobをFileとしてファイル入力へ設定
- 添付完了の検知
- GitHubが生成した`user-attachments/assets/...` URLの抽出
- URLをService Workerへ返却

ページ側CSSの影響を避けるため、UIはShadow DOM配下に置く。

### 3.2 Service Worker

- 拡張機能アイコンから指摘モードを開始
- Content Scriptへのメッセージ中継
- `chrome.tabs.captureVisibleTab()`による表示領域キャプチャ
- スクリーンショットの切り抜き処理の起動
- GitHub APIの呼び出し
- GitHub用非アクティブタブの生成・監視・終了
- 一時データのIndexedDB保存・削除
- 認証トークンの取得・更新

Service WorkerはページDOMを直接扱わない。DOM操作はContent Scriptへ委譲する。

### 3.3 Options Page

- GitHubログイン
- GitHubアカウント・権限確認
- ドメインとリポジトリの紐づけ
- ラベルマッピング設定
- 接続テスト
- ログアウト・ローカル設定削除

### 3.4 GitHub REST API

MVPでは次のAPI操作を利用する。

1. 対象リポジトリへのIssue作成
2. Issue本文の更新
3. ラベルの付与
4. 必要に応じたリポジトリ・ラベル情報取得

GitHub APIの認証は拡張機能内のOAuthフローを前提とする。client secretを配布物へ含めない。方式の詳細は画像添付スパイクと合わせて検証する。

### 3.5 GitHub Issueページ操作

画像添付は公開REST APIではなくWeb UIに依存するため、独立アダプターに隔離する。

```text
github-attachment-adapter/
  detectIssuePage()
  findFileInput()
  setFile(blob)
  waitForUpload()
  readAttachmentUrl()
```

GitHubのDOM構造・イベント・アップロードURLの仕様変更は、このアダプター内で吸収する。

## 4. 権限設計（初期案）

```json
{
  "permissions": [
    "activeTab",
    "scripting",
    "storage",
    "identity"
  ],
  "host_permissions": [
    "https://api.github.com/*",
    "https://github.com/*"
  ]
}
```

実際の権限は実装時に最小化する。GitHubページへの注入に必要な権限と、対象Webページのキャプチャに必要な権限を分けて検証する。

## 5. キャプチャ操作モデル

### クリック

1. ポインタ移動ごとに対象要素を取得
2. 対象要素の矩形をハイライト
3. ポインタ押下・離上の移動量が閾値未満ならクリック扱い
4. ハイライト対象の矩形をキャプチャ

### ドラッグ

1. ポインタ押下地点を記録
2. 移動量が閾値を超えたらドラッグ扱い
3. 押下地点と現在地点から矩形を計算
4. 離上時に自由範囲を確定

クリックとドラッグはモード切り替えではなく、同じ操作レイヤーのジェスチャー差で判定する。

## 6. Issue作成シーケンス

```mermaid
sequenceDiagram
  participant U as User
  participant C as Content Script
  participant W as Service Worker
  participant A as GitHub REST API
  participant G as GitHub Issue Tab

  U->>C: 指摘開始
  C->>C: ホバー枠 / クリック・ドラッグ判定
  C->>W: キャプチャ範囲
  W->>W: 表示中タブをキャプチャ・切り抜き
  W->>A: プレースホルダー付きIssue作成
  A-->>W: Issue番号・URL
  W->>G: 非アクティブタブでIssueページを開く
  W->>G: Content Script注入
  W->>G: 画像Fileを添付UIへ渡す
  G-->>W: user-attachments URL
  W->>A: Issue本文のプレースホルダーを画像URLへ置換
  W->>G: タブを閉じる
  W->>C: 作成完了・Issue URL
  C-->>U: 完了表示
```

## 7. メッセージインターフェース（初期案）

### Content Script → Service Worker

```ts
type CaptureArea = {
  mode: "element" | "freeform";
  x: number;
  y: number;
  width: number;
  height: number;
  devicePixelRatio: number;
  viewport: { width: number; height: number };
  scroll: { x: number; y: number };
};

type CaptureSelectedMessage = {
  type: "CAPTURE_SELECTED";
  area: CaptureArea;
  page: {
    url: string;
    title: string;
  };
};
```

### Service Worker → Content Script

```ts
type ReportStateMessage =
  | { type: "CAPTURE_STARTED" }
  | { type: "CAPTURE_PREPARING" }
  | { type: "REPORT_READY"; previewUrl: string }
  | { type: "REPORT_SUCCESS"; issueUrl: string }
  | { type: "REPORT_ERROR"; code: string; message: string };
```

### 内部のIssue作成ペイロード

```ts
type CreateIssueInput = {
  repository: string;
  title: string;
  body: string;
  labels: string[];
  screenshot: Blob;
  pageUrl: string;
  pageTitle: string;
  browser: string;
  viewport: { width: number; height: number };
};
```

## 8. 一時データ方針

- 選択から送信開始まではメモリ上のBlobだけを保持する。
- 送信開始後はService Worker停止から復旧できるよう、処理段階とBlobをIndexedDBへ保存する。
- 本文更新成功または明示的な破棄後に、画像Blob・プレビューURL・一時レコードを削除する。
- 24時間の有効期限経過後は画像Blobを必ず削除する。一時GitHubタブの終了だけ失敗した場合は、画像やフォームを含まないoperation ID・タブID・Issue URL・時刻だけの清掃レコードへ置き換え、次回起動時に再清掃する。
- 設定文字列は`chrome.storage.local`へ保存し、Content Scriptから直接読み書きしない。

## 9. 失敗処理

| 失敗 | 処理 |
|---|---|
| GitHub未認証 | Options Pageへの案内を表示 |
| リポジトリ未設定 | 現在ドメインの設定画面を表示 |
| Issue作成失敗 | 入力とスクショを保持して再送可能にする |
| 重複Issue探索を完走できない | 新規Issueを作成せず、再試行可能なAPIエラーにする |
| 復旧したIssueと現在フォームが異なる | GitHub側を自動更新せず、Issue URLを表示して安全に停止する |
| ラベル一覧を完走できない | ラベルの存在判定を推測せず、新規Issue作成前に停止する |
| GitHubタブを開けない | Issue URLと再試行ボタンを表示 |
| 一時GitHubタブを閉じられない | 再試行レコードを保持し、破棄成功として扱わない |
| 添付UIを検出できない | `GITHUB_ATTACHMENT_UI_NOT_FOUND`として記録 |
| 添付完了を検知できない | タイムアウトしてIssue URLと再試行を表示 |
| Issue本文更新失敗 | 取得済み画像URLを失わず、本文更新だけ再試行する |

## 10. セキュリティ

- GitHubトークンをソースへハードコードしない。
- GitHubページへのアクセス権限は画像添付アダプターに限定する。
- ページ上の入力内容・スクリーンショットをログへ出力しない。
- 外部画像ストレージへ送信しない。
- Issue作成先リポジトリをユーザーが確認できるようにする。
- GitHub UI操作が実ユーザーの権限で実行されることを明示する。

## 11. 実装開始時の固定契約

### 11.1 キャプチャ座標

- Content Scriptが返す座標は、ビューポート左上を原点とするCSSピクセルに統一する。
- `getBoundingClientRect()`の矩形を撮影直前に再取得する。
- 切り抜き倍率は、取得した画像のピクセル幅・高さとビューポートのCSS幅・高さから求める。
- 対象矩形はビューポートとの交差部分に切り詰める。画面外まで自動スクロールしない。
- `position: fixed`・`sticky`は表示された状態をそのまま撮影する。
- 撮影前にShadow DOMオーバーレイを非表示にし、2フレーム待ってから撮影し、`finally`で復元する。
- Action再クリックや破棄ではキャプチャ世代を更新し、古い撮影・設定応答が新しい選択状態へ書き戻らないようにする。

### 11.2 iframe境界

初期版はトップドキュメントと同一オリジンiframeを対象とする。クロスオリジンiframe内への注入・要素選択は行わず、クリック時はiframe要素全体を選択範囲とする。

### 11.3 Issue契約

タイトルは`[種類] 指摘内容の先頭文`から自動生成し、長すぎる場合は切り詰める。本文は次の順序で固定する。

1. 指摘内容
2. 補足（入力時のみ）
3. 対象ページのURL・タイトル
4. Browser・Viewport・Capture種別
5. `web-feedback-extension:screenshot`マーカーで囲んだ画像欄

画像URLはマーカー内だけを置換する。これによりIssue作成後の添付失敗を同じIssueへの再試行として扱える。

### 11.4 報告処理の状態

```mermaid
stateDiagram-v2
  [*] --> IDLE
  IDLE --> CAPTURED: キャプチャ完了
  CAPTURED --> CREATING_ISSUE: 送信
  CREATING_ISSUE --> ATTACHING_IMAGE: Issue作成成功
  CREATING_ISSUE --> RETRYABLE_ERROR: API失敗
  ATTACHING_IMAGE --> UPDATING_ISSUE: 添付URL取得
  ATTACHING_IMAGE --> RETRYABLE_ERROR: UI検出・タイムアウト失敗
  UPDATING_ISSUE --> SUCCEEDED: 本文更新成功
  UPDATING_ISSUE --> RETRYABLE_ERROR: 更新失敗
  RETRYABLE_ERROR --> CREATING_ISSUE: Issue未作成の再試行
  RETRYABLE_ERROR --> ATTACHING_IMAGE: Issue作成済みの再試行
  SUCCEEDED --> [*]
```

Issue作成済みの再試行では新しいIssueを作らず、保存済みのIssue URLと画像Blobを再利用する。
Issue作成直後にService Workerが停止した場合はoperation markerで既存Issueを探索する。探索を完走できない場合は重複作成せず、復旧Issueと保存済みフォームが競合する場合もGitHub RESTの無条件PATCHを行わない。
