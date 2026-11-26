# Chrome Web Store Listing Draft

## Listing

### Name

Web Feedback Extension

### Short description

表示中のWebページから、選択範囲の画像と説明をGitHub Issueへ送信します。

### Single purpose

表示中ページの問題箇所をキャプチャし、ユーザーが設定したGitHubリポジトリへスクリーンショット付きIssueとして送信すること。

### Detailed description

Web Feedback Extensionは、Webアプリのテスト中に見つけた不具合や改善点を、その場でGitHub Issueへ送るためのChrome拡張機能です。

- 要素をクリック、または範囲をドラッグしてスクリーンショットを作成
- 「不具合・動かない」「見た目・操作」「文章・情報」「改善アイデア」の4種類から選択
- 指摘内容からIssueタイトルを自動生成し、必要なら編集
- ページURL、ページ名、ブラウザ情報をIssue本文へ追加
- GitHubの画像添付を利用し、外部画像ストレージを使用しない
- 失敗時も入力と作成済みIssueを保持し、同じIssueへ再試行

利用には、GitHubアカウント、Issue作成権限がある公開またはprivateリポジトリ、初回のOptions Page設定が必要です。OAuth Appは、コード、Issue、Webhookなどを含む広範な読み書き権限を持つ`repo`スコープを要求します。拡張が実際に使う操作は、アカウント確認、リポジトリ・ラベル・Issueの参照、Issueの作成・更新に限定され、実効アクセスはGitHubアカウントとOrganizationの権限・ポリシーに従います。

## Permission justification

Chrome Web Store審査フォームにそのまま貼り付けられるよう、英語の申告文と日本語の理由を併記する。

| Permission / host | Justification (English, for the review form) | 理由（日本語） |
|---|---|---|
| `activeTab` | Used only for the tab the user is actively viewing when they click the toolbar icon, to show the selection UI and capture a screenshot of that page. No access to any other tab. | ユーザーがツールバーアイコンを押した現在ページだけに、選択UIを表示してスクリーンショットを取得するため |
| `scripting` | Used to inject the content script into the active page after the user starts a report, and to inject the attachment adapter into the GitHub Issue page created by the extension, so the image can be attached through GitHub's own UI. | ユーザー操作後に対象ページのContent Scriptを注入し、作成済みGitHub Issueページへ画像添付adapterを注入するため |
| `storage` | Used to store the page URL (origin and optional path) to repository mapping, label settings, the OAuth token (kept across extension updates until the user disconnects), and retry data that is deleted within 24 hours. | ページのURL（originと任意のパス）とリポジトリの対応、ラベル設定、拡張機能更新後も維持するOAuth token、24時間以内の再試行データを保存するため |
| `alarms`（追加予定） | Used to periodically clean up expired retry data and stale temporary GitHub tabs (e.g. after a Service Worker restart), not for tracking or background polling of user activity. | 期限切れの再試行データや、Service Worker再起動後に残った一時GitHubタブを定期的に清掃するため。ユーザー行動の追跡やバックグラウンドポーリング目的ではない |
| `https://api.github.com/*` | Used to verify the repository, create the Issue, and update the Issue body via the GitHub REST API using the user's own OAuth token. | OAuth tokenでリポジトリ確認、Issue作成、Issue本文更新を行うため |
| `https://github.com/*` | Used for the OAuth Device Flow authentication page, and to pass the screenshot to GitHub's standard Issue attachment UI so the image is uploaded and hosted by GitHub, not by the developer. | Device Flow認証と、GitHub Issueの標準添付UIへ画像を渡してGitHub管理の画像URLを取得するため |

`tabs`、`<all_urls>`、常時実行のContent Script、リモートコードは使用しません。

## Third-party assets

指摘モードのキャプチャカーソルには[Lucide](https://lucide.dev/)の`camera`アイコン（[ISC License](https://github.com/lucide-icons/lucide/blob/main/LICENSE)）を使用しています。

## Privacy practices draft

Store Dashboardでは、実装と[`privacy.md`](privacy.md)に合わせて少なくとも次を申告します。

- Authentication information: GitHub OAuth access token
- Website content: ユーザーが選択した範囲のスクリーンショットとページ名
- Web history / browsing activity: 送信対象ページのURLとorigin
- User-provided content / form data: 指摘種類、説明、補足、Issueタイトル
- Purpose: extensionの単一機能を提供するため
- Selling data: No
- Advertising: No
- Creditworthiness / lending: No
- Remote code: No

開示文とチェックボックスの名称はStore Dashboardの公開時点の表示に合わせ、プライバシーポリシーと矛盾しないことを再確認します。

## Prominent disclosure

報告パネルの送信ボタン直前に、次を表示します。

> 作成すると、画像・入力内容・ページURL・ページ名・ブラウザ情報を表示中の送信先GitHubリポジトリへ送信します。開発者のサーバーや外部画像ストレージには送信しません。

送信先リポジトリ、画像preview、ユーザー入力を同じパネルで確認し、「GitHub Issueを作成」を押す操作を送信同意とします。

## Distribution decision

1. Chrome Stableの受け入れ完了後、Chrome Web StoreのUnlisted配布で限定pilotを行う。
2. OAuth App、プライバシーポリシー公開URL、サポート連絡先、listing画像を確定する。
3. pilotでGitHub UI互換性と権限表示を確認する。
4. 問題がなければPublicへ変更する。

署名なしzipの直接配布は更新経路と信頼性が弱いため、本番方式には採用しません。

## Assets and release checklist

- [ ] 1280×800または640×400の実画面スクリーンショット
- [ ] 440×280のsmall promotional tile（必要な場合）
- [ ] 運営者名、サポート連絡先、privacy policy公開URL
- [ ] OAuth Appの本番client IDとDevice Flow有効化
- [x] `pnpm run check`と`pnpm run coverage`成功
- [ ] `docs/testing.md`の受け入れ成功
- [x] `pnpm run package`でzip作成
- [x] zip内に`.env*`、token、source map、テストデータがないことを確認
- [ ] Storeの2段階認証、配布地域、visibilityを確認
