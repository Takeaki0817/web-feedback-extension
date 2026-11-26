# Completion Plan

## 1. 完成の定義

この計画での最初の完成は、Chrome Stable 上でMVPの縦断フローと失敗時の再試行が成立し、配布前確認に必要な成果物がそろった状態とする。

- ツールバーアイコンから指摘モードを開始できる。
- 要素クリックと自由ドラッグの両方で表示領域をキャプチャできる。
- 同じページ上の報告パネルから、画像付きGitHub Issueを作成できる。
- GitHubページを前面へ出さず、添付後の一時タブを必ず閉じる。
- Issue作成後に画像添付または本文更新が失敗しても、同じIssueへ再試行できる。
- スクリーンショット、トークン、ページ本文をログやGitHub以外のストレージへ送らない。
- 自動テスト、型チェック、Lint、ビルドが成功し、純粋ロジックのカバレッジが80%以上になる。
- Chrome Stableで`TAB-001`、`ATTACH-001`、`ISSUE-001`、`CAP-001`、`CAP-002`、`FORM-001`を実施し、画像付きIssueを3回連続で作成できる。
- README、手動テスト記録、プライバシー説明、配布用パッケージ手順を更新する。

Chrome Web Storeへの実際の申請、Edge・Firefox・Safari対応、モバイル対応は、MVP受け入れ後の別マイルストーンとする。

## 2. 固定する実装契約

### 起動と終了

- ツールバーActionのクリックをユーザー操作起点とし、`activeTab`で対象ページへContent Scriptを注入する。
- Popupは持たない。
- `Escape`で選択中または報告パネルを終了し、ページ側の状態を復元する。

### GitHub認証

- GitHub OAuth AppのDevice Flowを使う。
- OAuth Web Flowはトークン交換にclient secretが必要なため、配布物だけで完結するMVPでは使わない。
- OAuth App client IDはビルド時の環境変数で与える。client IDは公開識別子であり、client secretは配布物へ含めない。
- 既定スコープは`repo`とし、公開・privateリポジトリへの実効アクセスはGitHubアカウントの権限とOrganizationのOAuth App・SSOポリシーへ委ねる。
- アクセストークンは信頼された拡張機能コンテキストに限定した`chrome.storage.local`へ保存し、拡張機能更新・ブラウザ再起動後も接続を維持する。ログアウトまたは拡張機能削除で消去する。

### 設定

- ページとリポジトリの対応は「origin（完全一致）＋任意のパスの前置き（セグメント境界で前方一致）」で解決し、複数当てはまる時はパスが最も長い設定を使う。originだけの設定は、より具体的なパスの設定が無い時の受け皿になる。
- リポジトリは`owner/name`形式とする。
- 指摘種類は画面上で「不具合・動かない」「見た目・操作」「文章・情報」「改善アイデア」として表示し、内部キーは`Bug`、`UI`、`Content`、`Improvement`の4種類に固定する。既存GitHubラベルへの対応は既定値（`bug`、`ui`、`content`、`enhancement`）から変更可能にする。
- 設定は`chrome.storage.local`へ保存し、Content Scriptから直接読み書きしない。

### キャプチャと一時データ

- 座標はビューポート基準のCSSピクセルとし、画像実寸との比率から切り抜く。
- スクリーンショットはPNGとし、選択から送信開始まではContent ScriptとService Workerのメモリ上だけに保持する。
- Chromeの拡張機能メッセージはJSONシリアライズされるため、コンテキスト間ではData URLとして渡し、受信側でBlobへ戻す。
- 送信開始時にoperation ID、Blob、再試行段階、対象タブ、送信先を拡張機能オリジンのIndexedDBへ保存する。これはMV3 Service Workerの予期しない停止に備える送信中レコードで、本文更新成功後に即時削除する。
- 失敗レコードには有効期限を持たせ、期限切れのBlobと一時タブを次回起動時に清掃する。
- 成功、キャンセル、明示的な破棄ではObject URL、メモリ参照、IndexedDBレコードを削除する。

### GitHub画像添付

- REST APIで固定画像マーカーとジョブIDを含むIssueを先に作成する。
- `chrome.tabs.create({ active: false })`で作成済みIssueを開く。
- GitHub DOM依存処理は`github-attachment-adapter/`だけに置く。
- 画像はコメント入力欄の添付UIへ渡すが、コメントは投稿しない。生成された`user-attachments/assets/...` URLだけを取得する。
- Issue本文の固定画像マーカー内だけをREST APIで更新する。
- タブは成功・失敗・タイムアウトのすべてで`finally`相当の処理から閉じる。
- 撮影直前にsource tabが同じwindowのactive tabであることを再確認し、異なる場合は撮影せず安全に失敗する。

## 3. 実行順とゲート

### Gate 1: 基盤と実装契約

対象: `T-001`〜`T-005`、`T-011`〜`T-014`

完了条件:

- Manifest V3、TypeScript、Vite、Vitest、ESLintが動作する。
- Service Worker、対象ページContent Script、GitHub添付Content Script、Options Pageが独立したエントリになる。
- Chrome APIが`platform/`境界へ隔離される。
- 矩形、ジェスチャー、Issue本文、状態遷移、一時レコードの純粋ロジックに自動テストがある。

### Gate 2: 画像添付スパイク

対象: `T-101`〜`T-107`

完了条件:

- 非アクティブタブ、BlobからFileへの変換、添付URL検出、Issue本文更新、タブ後始末が成立する。
- GitHub UIが想定外なら`GITHUB_ATTACHMENT_UI_NOT_FOUND`等の固定エラーで安全に失敗する。
- テスト用リポジトリで3回連続成功し、画像URL取得が各回5秒以内になる。

Gate 2の実機検証には、Device Flowを有効にしたOAuth App client ID、GitHubログイン済みChrome、Issuesが有効な非本番リポジトリが必要になる。

### Gate 3: キャプチャと報告パネル

対象: `T-201`〜`T-306`

完了条件:

- 要素・自由範囲キャプチャ、UI非混入、プレビュー、入力、タイトル、ラベル、送信先表示が成立する。
- パネルはポインターで移動でき、キーボードだけでも操作できる。
- 必須入力エラーは送信試行または操作後に表示し、成功・失敗・再試行をライブリージョンで通知する。

### Gate 4: 認証、設定、耐障害性

対象: `T-401`〜`T-504`

完了条件:

- Device Flow、接続確認、origin対応、ラベル対応、ログアウトが成立する。
- Issue作成前後の再試行を区別し、Issue作成済みなら新しいIssueを作らない。
- 重複探索・ラベル一覧・フォーム復旧・一時タブ破棄が未確定の場合は、推測や上書きをせず安全に停止する。
- 認証、権限、API、タブ、添付UI、タイムアウト、本文更新の失敗を個別のエラーコードで扱う。

### Gate 5: 受け入れと配布準備

対象: `T-601`〜`T-605`

完了条件:

- 自動検査とChrome Stableの手動テストが完了する。
- 権限とログを監査する。
- unpacked読み込み、ビルド、zip作成、OAuth App設定、プライバシー説明を文書化する。

## 4. 追跡と報告

- `docs/tasks.md`を実装の進捗台帳とする。
- 各タスクは、実装、自動検査、必要な手動確認、関連ドキュメント更新の完了後にチェックする。
- 手動検証が外部資格情報やユーザー操作待ちの場合、コード上の完了と実機受け入れ待ちを分けて記録する。
- 方式変更が必要になった場合は、後続実装へ進む前に`docs/decisions.md`へADRを追加する。
