# Architecture Decisions

## ADR-001: MVPはバックエンドなしで開始する

**状態:** Accepted

**背景:** 個人開発であり、固定費を避けたい。ドメイン設定は各ユーザーの拡張機能内に保存できる。Issue作成自体はGitHub APIから直接実行できる。

**決定:** Chrome拡張機能のService WorkerからGitHub APIを呼ぶ。バックエンド・PaaS・BaaSはMVPに含めない。

**再検討条件:** チーム共有設定、サーバー側トークン管理、GitHub画像添付の安定化に外部プロキシが必要になった場合。

## ADR-002: 外部画像ストレージを使わない

**状態:** Accepted

**背景:** スクリーンショットはIssueに残ればよく、別サービスに永続保存する必要はない。無料枠維持とデータ管理範囲を小さくしたい。

**決定:** スクリーンショットは選択から送信開始まではメモリ上に保持する。送信開始後はADR-015に従ってIndexedDBへ一時保存し、処理完了または明示的な破棄後に削除する。

## ADR-003: GitHub画像添付は非アクティブタブ方式を検証する

**状態:** Proposed

**背景:** GitHubの公開Issue APIに画像アップロード機能がない。GitHub Web UIには画像添付機能がある。

**決定候補:** APIでIssueを作成し、`chrome.tabs`で非アクティブのGitHub Issueページを開き、Content Scriptで添付UIを操作し、取得したURLをAPIで本文へ反映する。

**リスク:** GitHub UI・DOM・内部アップロードフローに依存するため、仕様変更で壊れる可能性がある。

**検証:** `docs/github-image-attachment.md`のスパイクを先行実施する。

## ADR-004: Playwrightをランタイム依存にしない

**状態:** Accepted

**背景:** Playwright CLIはNode.jsプロセスと別ブラウザを必要とする。Chrome拡張機能の配布物から外部CLIを安定して起動する構成にはしない。

**決定:** Chrome拡張機能の`tabs`・`scripting`・Content Scriptを使う。Playwrightは必要なら開発時の検証補助に限定する。

## ADR-005: DOM情報をIssueへ送信しない

**状態:** Accepted

**背景:** 必要なのは指摘範囲のスクリーンショットであり、DOMセレクタやHTMLはテスターにとって不要で、Issue本文を複雑にする。

**決定:** DOMはホバー要素の矩形計算にだけ使用する。Issueへはスクリーンショット・URL・環境情報を送る。

## ADR-006: クリックとドラッグを同じ操作レイヤーで判定する

**状態:** Accepted

**背景:** キャプチャモードを切り替えると非エンジニアにとって操作が増える。

**決定:** ホバー中にクリックしたら要素キャプチャ、押下後に一定距離以上ドラッグしたら自由範囲キャプチャとする。

## ADR-007: GitHubのユーザー向け入力を最小化する

**状態:** Accepted

**決定:** 通常入力は非エンジニアにも伝わる指摘種類（不具合・動かない、見た目・操作、文章・情報、改善アイデア）、指摘内容、補足だけとする。内部の種類キーは既存の`Bug`・`UI`・`Content`・`Improvement`を維持する。タイトルは自動生成し、高度オプションを開いた場合だけ編集可能にする。ラベルは指摘種類から自動付与する。

## ADR-008: キャプチャ座標はビューポートCSSピクセルで統一する

**状態:** Accepted

**背景:** DOMの矩形、ブラウザズーム、Retinaディスプレイ、スクリーンショット画像の物理ピクセルを混在させると切り抜き位置がずれる。

**決定:** Content Scriptはビューポート基準のCSSピクセルで矩形を返す。Service Workerはスクリーンショットの実画像サイズとビューポートサイズから倍率を計算して切り抜く。MVPでは自動スクロールせず、現在表示されている範囲だけを対象にする。

**補足:** `position: fixed`・`sticky`は表示状態のまま撮影する。選択UIは撮影直前に隠し、撮影後に必ず復元する。

## ADR-009: iframeは段階的に対応する

**状態:** Accepted

**決定:** 初期版はトップドキュメントと同一オリジンiframe内の選択を対象にする。クロスオリジンiframe内部は選択対象にせず、iframe全体を1要素として扱う。追加のhost permissionや全フレーム注入は、基本機能の安定後に検討する。

## ADR-010: Issue本文は再試行可能な固定形式にする

**状態:** Accepted

**決定:** タイトルは内部キーによる`[Bug] 要約`形式を基本とし、指摘種類は画面上では「不具合・動かない」「見た目・操作」「文章・情報」「改善アイデア」の4種類にする。GitHubラベルの既定値はそれぞれ`bug`・`ui`・`content`・`enhancement`とする。URL・ページタイトル・環境・キャプチャ種別は本文へ分離する。

画像欄は次の固定マーカーで囲み、Issue作成後の画像URL置換と再試行に対応する。

```md
<!-- web-feedback-extension:screenshot -->
![Screenshot](SCREENSHOT_URL)
<!-- /web-feedback-extension:screenshot -->
```

ラベルは既存ラベルへのマッピングのみ行う。未登録ラベルでもIssue作成は止めず、警告を表示する。ラベル自動作成はMVPに含めない。

## ADR-011: 自動テストと実ブラウザ検証を分担する

**状態:** Accepted

**決定:** 矩形計算、DPR倍率、ジェスチャー判定、Issue本文生成、プレースホルダー置換、状態遷移、メッセージ契約は自動テストする。GitHubの実UI、OAuth、ブラウザ権限、ストア配布だけを手動検証の対象にする。

純粋ロジックは80%以上のカバレッジを目標とし、固定要素・スクロール・同一オリジンiframe・クロスオリジンiframeを含むローカル検証ページを用意する。Playwrightは開発・検証専用で、配布物のランタイム依存にはしない。

## ADR-012: 対応ブラウザはWebExtensions境界を保って段階展開する

**状態:** Accepted

**決定:** デスクトップのChrome・EdgeをTier 1、FirefoxをTier 2、Safari macOSをTier 3とする。各Tierは最新安定版と直前メジャーバージョンを対象にする。モバイルは配布方式と操作体系が異なるため、デスクトップ版完成後の別フェーズとする。

ブラウザAPI呼び出しは`platform/`境界へ隔離し、Chrome固有の実装をContent Scriptやドメインロジックへ漏らさない。

## ADR-013: ツールバーActionを指摘モードの起点にする

**状態:** Accepted

**背景:** `activeTab`の一時権限を使い、対象Webページへの常時host permissionを避ける必要がある。Popupを経由すると操作が増え、現在ページ上で開始する目的にも合わない。

**決定:** ツールバーActionのクリックで対象ページへContent Scriptを注入し、指摘モードを開始する。`Escape`をキャンセル操作とする。PopupはMVPに含めない。

## ADR-014: GitHub認証はOAuth Device Flowを使う

**状態:** Accepted

**背景:** GitHub OAuth Web FlowはPKCEを併用してもトークン交換時にclient secretを要求する。Chrome拡張機能の配布物にclient secretを安全に保持できず、MVPはバックエンドを持たない。

**決定:** Device Flowを有効にしたGitHub OAuth Appのclient IDをビルド設定として与える。client secretは使用しない。公開・privateリポジトリ対応のため既定スコープを`repo`とし、実効アクセスは接続したGitHubアカウントの権限とOrganizationのOAuth App・SSOポリシーへ委ねる。アクセストークンは信頼された拡張機能コンテキストに限定した`chrome.storage.local`へ保存し、拡張機能更新後も接続を維持する。ユーザーのログアウトまたは拡張機能削除で消去する。

**再検討条件:** リポジトリ単位の細粒度権限、短命トークン、Organizationによる集中管理が必要になった場合、またはバックエンドを導入する場合はGitHub Appへ移行する。

## ADR-015: バイナリはData URLで受け渡し、送信中はIndexedDBで復旧可能にする

**状態:** Accepted

**背景:** Chrome拡張機能のメッセージはJSONシリアライズでありBlobを直接渡せない。またManifest V3 Service Workerのグローバル変数は停止時に失われる。

**決定:** 選択から送信開始まではBlobを各コンテキストのメモリで保持し、コンテキスト間はData URLとして渡す。送信開始時にBlob、operation ID、再試行段階、対象タブ、Issue情報を拡張機能オリジンのIndexedDBへ保存し、本文更新成功後に削除する。失敗レコードには有効期限を持たせる。

**制約:** メッセージ上限とメモリ使用量を超えないよう、送信前にData URLサイズを検証する。

## ADR-016: 撮影前にsource tabのactive状態を再検証する

**状態:** Accepted

**背景:** `chrome.tabs.captureVisibleTab()`はtab IDではなくwindow IDを受け取り、そのwindowで現在activeなタブを撮影する。選択から撮影までにユーザーがタブを切り替えると、別ページを誤撮影する可能性がある。

**決定:** `PREPARE_CAPTURE`と`CAPTURE_READY`をoperation ID付きで交換し、オーバーレイ非表示後にsource tabが同じwindowのactive tabであることを確認してから撮影する。異なる場合は撮影せず、Content Scriptへ復元メッセージと固定エラーを返す。

## ADR-017: 外部状態が未確定な復旧処理は安全に停止する

**状態:** Accepted

**背景:** Issue作成直後にService Workerが停止すると、再試行時に既存Issueの探索が必要になる。GitHub RESTのIssue更新はunsafe methodの条件付きリクエストを原則利用できず、確認後の無条件PATCHはGitHub側の手編集を上書きし得る。またIssue・ラベル一覧はページネーションを完走しないと不在を証明できない。

**決定:** operation markerによる重複探索は認証ユーザーが作成したIssueを1ページ100件、最大100ページまで走査する。最終ページへ到達できない場合は新規Issueを作成しない。復旧Issueと現在フォームが一致しない場合は自動PATCHを行わず、Issue URL付きで停止する。ラベル一覧を完走できない場合もラベルなしで推測続行せず、新規Issue作成前に停止する。一時GitHubタブの削除に失敗した場合は所有情報を含む再試行レコードを保持する。

## ADR-018: GitHub OAuth既定スコープは`repo`を維持し、本格公開後にGitHub Appへ移行する

**状態:** Accepted

**背景:** アクセストークンの用途は、接続確認（viewer取得）、リポジトリ・ラベル・Issueの参照、Issueの作成・本文更新に限定される。画像添付はADR-003の非アクティブタブ方式でGitHub Web UIのCookieセッションを通じて行われ、アクセストークンを必要としない。private・publicどちらのリポジトリも対象とすることが要件に含まれるが、GitHub OAuth AppにはIssue操作専用の細粒度スコープが存在しない。

**選択肢比較:**

- **OAuth App + `repo`（現行、ADR-014）**: private対応。コード・Webhook等を含む広範な読み書き権限。Device Flow対応。
- **OAuth App + `public_repo`**: privateリポジトリに対応できず、要件を満たさない。
- **Fine-grained personal access token**: リポジトリ単位の細粒度権限を持てるが、Device Flowでの発行に対応せずユーザーが手動発行する必要がある。
- **GitHub App（user access token）**: private対応。`Repository access`を選択リポジトリに限定し、`Issues: Read and write`・`Metadata: Read`まで権限を絞れる。Device Flowに対応する。

**決定:** OAuth App方式を採用している間は、既定スコープ`repo`を維持する。`public_repo`への単純な変更は行わない。ただしこれはMVP・移行期間中の判断であり、恒久的な方針ではない。本格公開後、またはOrganizationでの利用が拡大する段階で、Device Flow対応のGitHub App（`Repository access`=選択リポジトリ、`Issues: Read and write`、`Metadata: Read`）へ移行する。

**根拠:**

1. privateリポジトリ対応は中核要件である。
2. 現行のOAuth Appでprivateリポジトリのissueを扱うために選択可能な最小スコープは`repo`である。
3. `public_repo`への変更は権限過大の問題を解消せず、対象をpublicリポジトリだけに狭めるだけである。
4. Chrome Web Store上は、privateリポジトリでのIssue作成に必要なスコープであると明示すれば説明可能だが、広範な権限表示はユーザーに警戒されやすい。

**リスク:**

- トークン漏えい時の被害範囲が、private リポジトリのコード・Webhookなど`repo`スコープが持つ権限全体に及ぶ。
- `chrome.storage.local`への長期保存と`repo`スコープの組み合わせにより、保存領域が侵害された場合の影響が大きい。
- OAuth認証画面での広い権限表示が、ユーザーの導入率を下げる可能性がある。
- OrganizationのOAuth App制限またはSAML SSOポリシーにより、`repo`スコープでも対象リポジトリへアクセスできない場合がある。
- 認証に使ったGitHubアカウントと、画像添付時のブラウザCookieセッションのGitHubアカウントが一致しない場合、Issue作成は成功しても添付だけが失敗し得る。
- ストア審査・プライバシーポリシー上で「OAuth Appが持つ権限の全体」と「拡張機能が実際に使う操作」を継続的に分離して説明する必要があり、これは審査対応上の負担として残る。

**却下案:**

- `public_repo`への変更: privateリポジトリ対応という中核要件を破壊するため却下。
- Fine-grained personal access tokenの標準採用: Device Flowでの発行に対応せず、非エンジニアを含むユーザーに手動発行を要求することになるため却下。
- Issue作成自体もGitHub Web UI操作（ADR-003方式の拡張）で行う案: GitHub DOMへの依存箇所を増やし、`github-attachment-adapter/`に閉じ込めてきたDOM依存の範囲を広げるため却下。
- `repo`スコープを恒久的な既定とする案: GitHub自身がOAuth AppからGitHub Appへの移行を推奨しており、恒久固定は将来の細粒度権限化を放棄することになるため却下。

**再検討条件:** 本格公開判断、またはOrganizationでの利用拡大が具体化した時点で、GitHub Appへの移行を正式決定として再提起する。
