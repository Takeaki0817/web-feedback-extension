# Web Feedback Extension

Webアプリを閲覧中に見つけた不具合・改善点を、ページから離れずにスクリーンショット付きのGitHub Issueとして作成するChrome拡張機能。

## 現在の実装方針

- Chrome Manifest V3
- Content Scriptでページ上のホバー選択・クリック選択・ドラッグ選択を実装
- Service Workerでスクリーンショット取得とGitHub API通信を担当
- GitHub Issue作成はREST APIを利用
- GitHubの画像添付は、Issueページを非アクティブタブで開き、拡張機能のContent Scriptで添付UIを操作する方式を技術検証する
- Playwrightはランタイム依存にしない
- バックエンド・PaaS・外部画像ストレージはMVPでは使わない
- スクリーンショットは選択から送信開始まではメモリ上で保持し、送信開始後はService Worker停止から復旧できるようIndexedDBに一時保存する
- ドメインとGitHubリポジトリの設定は、まず`chrome.storage.local`に保存する

## 主要ドキュメント

- [`docs/requirements.md`](docs/requirements.md): 要件・受け入れ条件
- [`docs/architecture.md`](docs/architecture.md): コンポーネント・通信・データ設計
- [`docs/github-image-attachment.md`](docs/github-image-attachment.md): GitHub画像添付の技術検証仕様
- [`docs/testing.md`](docs/testing.md): テスト戦略・手動検証手順
- [`docs/tasks.md`](docs/tasks.md): 実装タスクと依存関係
- [`docs/decisions.md`](docs/decisions.md): 設計判断と却下案
- [`docs/implementation-handoff.md`](docs/implementation-handoff.md): 新しいセッションでの実装開始手順
- [`docs/implementation-plan.md`](docs/implementation-plan.md): 完成の定義、実装順、品質ゲート
- [`docs/completion-audit.md`](docs/completion-audit.md): 要件別の実装・自動検証・実機検証状況

## 最初の完了条件

テスト用リポジトリに対して、次の流れが成立すること。

1. Webページ上で対象要素をクリック、または自由範囲をドラッグ
2. スクリーンショットを取得
3. ブラウザ内の入力パネルで指摘内容を入力
4. GitHub Issueを作成
5. GitHub側の`user-attachments/assets/...`画像URLを取得
6. Issue本文に画像を反映
7. GitHubタブを閉じ、ローカルのスクリーンショットを破棄

画像添付がGitHubのUI変更に依存するため、実装は画像添付スパイクから開始する。

## セットアップ

必要環境はNode.js 22.12以降、pnpm 11.11、Chrome Stable、GitHub OAuth Appのclient IDです。OAuth AppではDevice Flowを有効にし、client secretはこのリポジトリや配布物へ保存しません。

```bash
cp .env.example .env.local
pnpm install
```

`.env.local`へOAuth Appのclient IDを設定します。公開・privateリポジトリを扱う既定値は次のとおりです。

```dotenv
VITE_GITHUB_CLIENT_ID=your_oauth_app_client_id
VITE_GITHUB_OAUTH_SCOPE=repo
```

`repo`は、接続したGitHubアカウントがアクセスできる公開・privateリポジトリに対する広範な読み書き権限（コード、Issue、Webhookなどを含む）を要求するOAuthスコープです。拡張が実際に使う操作は、アカウント確認、リポジトリ・ラベル・Issueの参照、Issueの作成・更新に限定されます。実効アクセスはGitHubアカウントのリポジトリ権限、OrganizationのOAuth App承認、SSOポリシーで制限されます。

## 開発・検査コマンド

```bash
pnpm run dev        # ローカル検証ページ: http://127.0.0.1:5173/test-page.html
pnpm run typecheck  # TypeScript
pnpm run lint       # ESLint
pnpm run test       # Vitest + jsdom
pnpm run coverage   # 純粋ロジック80%ゲート
pnpm run build      # dist/へunpacked extensionを生成
pnpm run check      # 型・Lint・テスト・ビルドを一括実行
pnpm run package    # build後にweb-feedback-extension.zipを生成
```

## Chromeへunpackedで読み込む

1. `pnpm run build`を実行する。
2. Chromeで`chrome://extensions`を開く。
3. 「デベロッパー モード」を有効にする。
4. 「パッケージ化されていない拡張機能を読み込む」から、このリポジトリの`dist/`を選ぶ。
5. 拡張機能の「詳細」から「拡張機能のオプション」を開き、GitHub接続、ページのURL（originまたは `https://example.com/docs` のようなパスまで）、送信先リポジトリ、任意のラベル対応を保存する。パスを入れるとその配下だけに使い、複数当てはまる時はパスが最も長い設定を使う。
6. HTTP/HTTPSページを表示し、ツールバーの拡張機能アイコンを押して指摘モードを開始する。クリックで要素、ドラッグで自由範囲を選び、`Escape`で終了する。

初回検証はGitHubにログイン済みの通常プロファイルと、Issuesが有効な非本番リポジトリだけを使用してください。詳細な手順と期待結果は[`docs/testing.md`](docs/testing.md)、実施記録は[`docs/manual-test-results.md`](docs/manual-test-results.md)を参照してください。

## データと権限

- 対象ページへのアクセスはユーザーがアイコンを押した時の`activeTab`だけを使います。
- 設定とGitHub tokenは`chrome.storage.local`へ保存します。tokenはユーザーのログアウトまたは拡張機能の削除で消去され、拡張機能の更新では接続を維持します。
- 送信中の画像はメモリと再試行用IndexedDBだけに保持し、成功後または24時間経過後に削除します。
- 画像、入力内容、ページURL、ページ名、ブラウザ情報はユーザーが選んだGitHubリポジトリへHTTPSで送信します。開発者のサーバーや外部画像ストレージへは送信しません。
- 詳細は[`docs/privacy.md`](docs/privacy.md)、公開用文面は[`docs/store-listing.md`](docs/store-listing.md)を参照してください。

## ライセンス

本リポジトリは[MIT License](LICENSE)で公開しています。指摘モードのキャプチャカーソルには[Lucide](https://lucide.dev/)の`camera`アイコン（[ISC License](https://github.com/lucide-icons/lucide/blob/main/LICENSE)）を使用しています。

## 参照資料

- [Chrome Extensions Manifest](https://developer.chrome.com/docs/extensions/reference/manifest)
- [Chrome Content Scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)
- [Chrome tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs)
- [Chrome scripting API](https://developer.chrome.com/docs/extensions/reference/api/scripting)
- [GitHub REST API: Issues](https://docs.github.com/en/rest/issues/issues)
- [gh-attachの画像添付方式](https://zenn.dev/atani/articles/gh-attach-github-image-upload)
- [gh-attach実装](https://github.com/atani/gh-attach)
