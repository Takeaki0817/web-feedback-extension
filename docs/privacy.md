# Privacy Policy Draft

最終更新日: 2026-07-13

> 公開前に、運営者名、問い合わせ先、公開URL、適用開始日を確定してください。この文書は実装に基づく公開準備用ドラフトであり、法的助言ではありません。

## 1. 単一の目的

Web Feedback Extensionは、ユーザーが表示中のWebページから、選択範囲のスクリーンショットと説明を設定先のGitHubリポジトリへIssueとして送信するためのChrome拡張機能です。

## 2. 取り扱うデータ

ユーザーが明示的に指摘モードを開始し、GitHub Issue作成を確定した場合に限り、次のデータを取り扱います。

- 選択範囲のスクリーンショット
- ユーザーが入力した指摘種類、指摘内容、補足、Issueタイトル
- 表示中ページのURL、ページ名、viewport、ブラウザ情報
- ユーザーが設定したページのURL（originと任意のパス）、GitHubリポジトリ、ラベル対応
- GitHub OAuth access tokenと、接続確認で取得するGitHub login名
- 送信失敗時のoperation ID、処理段階、作成済みIssue URL、添付URL、一時タブID

DOMセレクタ、HTML全文、Cookie、閲覧履歴一覧、パスワードは収集しません。URL fragmentは削除し、`token`、`code`、`key`、`secret`、`auth`、`password`等の機密性が高いquery値はIssue本文へ送る前に伏せ字へ置換します。

## 3. 利用目的と送信先

上記データは、スクリーンショット付きGitHub Issueの作成、画像添付、失敗後の再試行という単一目的だけに利用します。

- Issue内容、ページ情報、画像は、ユーザーが設定したGitHubリポジトリへHTTPSで送信します。画像のGitHubへの添付は、ユーザー自身のGitHubアカウントで認証されたセッション上でGitHub標準の添付UIを操作して行われ、開発者や第三者のサーバーを経由しません。
- OAuth認証情報はGitHubのDevice FlowとREST APIへのHTTPS通信だけに使用します。OAuth Appは公開・privateリポジトリ対応のため`repo`スコープを要求します。このスコープはコード、Issue、Webhookなどを含む広範な読み書き権限ですが、拡張が実際に使う操作はアカウント確認、リポジトリ・ラベル・Issueの参照、Issueの作成・更新に限定されます。実効アクセスは接続したGitHubアカウントとOrganizationの権限・ポリシーに従います。
- 開発者が運営するサーバー、広告事業者、分析サービス、外部画像ストレージへデータを送信しません。
- データを販売せず、広告、信用評価、融資、パーソナライズ広告へ利用しません。
- 開発者または第三者が、拡張機能を通じて取り扱うユーザーデータを人手で閲覧する仕組みを持ちません。ただし、GitHub Issueの閲覧権限を持つリポジトリ関係者は、GitHub上のIssueを閲覧できます。

GitHubへ送信されたデータは、対象リポジトリの設定とGitHubのプライバシー条件に従います。

## 4. 端末内の保存と保持期間

- ページのURL（originと任意のパス）とリポジトリの対応、ラベル対応は`chrome.storage.local`へ保存し、ユーザーが変更または拡張機能を削除するまで保持します。
- GitHub access tokenは信頼された拡張機能コンテキストに限定した`chrome.storage.local`へ保存し、ユーザーのログアウト操作または拡張機能削除で削除します。拡張機能更新やChrome終了では削除しません。
- スクリーンショットは通常メモリ内だけで扱います。送信開始後はService Worker停止から復旧するため、拡張機能オリジンのIndexedDBへ一時保存します。
- 再試行データはIssue本文の更新成功後に直ちに削除し、未完了でも24時間経過後にスクリーンショットとフォームを削除します。一時GitHubタブの終了だけ失敗した場合は、再清掃に必要なoperation ID、タブID、Issue URL、時刻だけを画像なしで保持し、次回起動時に再試行します。
- 一時的に開いたGitHub Issueタブは成功、失敗、タイムアウトのいずれでも閉じます。ユーザーが別URLへ移動したタブは自動で閉じません。

## 5. セキュリティ

- 通信先を`https://github.com`と`https://api.github.com`に限定します。
- OAuth client secretを配布物へ含めません。
- `activeTab`により、対象ページへの権限をユーザー操作時だけ取得します。
- 設定とtokenの保存領域を信頼された拡張機能コンテキストだけに制限します。
- リモートコードを読み込みまたは実行しません。
- スクリーンショット、token、ページ本文をログへ出力しません。

## 6. ユーザーの選択と削除

報告パネルには、送信対象データと送信先を送信前に表示します。「GitHub Issueを作成」を押さなければGitHubへ送信しません。

ユーザーはOptions PageからGitHub接続を解除し、保存済みtokenを削除できます。origin・リポジトリ・ラベル設定はOptions Pageで変更できます。すべてのローカルデータを削除するには拡張機能をアンインストールしてください。GitHubへ作成済みのIssueや画像を削除する場合は、対象リポジトリ上で操作してください。

## 7. Chrome Web Store Limited Use

本拡張機能がChrome APIから取得したユーザーデータの利用は、スクリーンショット付きGitHub Issueを作成するユーザー向け機能の提供に限定します。データの移転は、その機能を提供するためユーザーが指定したGitHubへの送信に限定し、広告利用、販売、許可のない人手閲覧を行いません。

Chrome Web Storeは、スクリーンショットや閲覧URLを端末内だけで処理する場合もデータ取り扱いの開示を求めています。公開時のStore申告は、この文書と実際の挙動を一致させます。

## 8. 問い合わせ先

- 運営者: `[公開前に記入]`
- 連絡先: `[公開前に記入]`
- 公開URL: `[公開前に記入]`

## 9. 参照ポリシー

- [Chrome Web Store Privacy practices](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
- [Chrome Web Store User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq/)
- [Chrome Web Store Program Policies](https://developer.chrome.com/docs/webstore/program-policies/policies)
