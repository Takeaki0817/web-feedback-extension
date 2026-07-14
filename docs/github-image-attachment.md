# GitHub Image Attachment Spike

## 1. 目的

外部画像ストレージやバックエンドを使わず、Chrome拡張機能からGitHub Issueにスクリーンショットを添付できるかを検証する。

## 2. 背景

GitHubのIssue作成・更新REST APIには、画像バイナリをIssue本文へアップロードする公開パラメータがない。GitHub Web UIではファイル添付ができるため、IssueページのUI操作を拡張機能から行う案を採用候補とする。

参考実装の`gh-attach`は、IssueをAPIで作成した後、ブラウザでGitHubページを開いて画像を添付し、取得した`user-attachments/assets/...` URLで本文を更新している。

- [参考記事](https://zenn.dev/atani/articles/gh-attach-github-image-upload)
- [gh-attach README](https://github.com/atani/gh-attach)

## 3. 検証対象

### A. 非アクティブタブの挙動

- `chrome.tabs.create({ active: false })`でGitHub Issueページを開く
- 現在のWebアプリページがアクティブなままか確認する
- Chromeウィンドウが前面に出ないか確認する
- タブ一覧に一時的に表示されるか確認する
- 処理後に確実に閉じられるか確認する

### B. GitHub添付UIの操作

- GitHubにログイン済みのChromeプロファイルで実行する
- テスト用Issueを用意する
- Content ScriptをGitHub Issueページへ注入する
- ファイル入力またはドロップ領域を検出する
- メモリ上のBlobからFileを生成する
- `DataTransfer`を利用してファイル入力へ設定する
- `change`イベントを発火する
- アップロード完了をDOM変化またはtextarea値から検出する
- `user-attachments/assets/...` URLを抽出する

### C. Issue本文の更新

- Issue作成時にプレースホルダーを入れる
- 添付後に画像URLを取得する
- GitHub REST APIで本文を更新する
- GitHub Issue画面で画像が表示されることを確認する

## 4. 検証用フロー

```text
拡張機能ボタン
  ↓
固定PNGを読み込み
  ↓
GitHub APIでテストIssue作成
  ↓
非アクティブタブでIssueを開く
  ↓
GitHub Content Scriptを注入
  ↓
ファイル入力へ画像を渡す
  ↓
添付URLを取得
  ↓
Issue本文をAPIで更新
  ↓
タブを閉じる
  ↓
一時画像を削除
```

## 5. 必要なChrome権限（検証用）

最初のスパイクでは、次の権限を候補とする。

- `tabs`
- `scripting`
- `storage`
- `https://github.com/*`
- `https://api.github.com/*`

本実装では、検証結果を見て`activeTab`などへ縮小する。

## 6. 成功条件

- [ ] 指摘対象ページからGitHubページへアクティブ遷移しない
- [ ] GitHubタブが非アクティブのまま処理できる
- [ ] GitHub Issueページの添付UIを検出できる
- [ ] Blobから生成したFileを添付できる
- [ ] GitHub画像URLを取得できる
- [ ] Issue本文をAPIで更新できる
- [ ] Issue本文上で画像が表示される
- [ ] 処理後に一時タブを閉じられる
- [ ] 拡張機能側にスクショが残らない
- [ ] GitHub UIの変更を検知した時に安全に失敗できる

## 7. 技術的な判定基準

### 採用

次を満たす場合、MVP実装に採用する。

- GitHub.comで安定して3回連続成功
- ユーザーの現在タブを奪わない
- 画像URLを5秒以内に取得できる
- 添付失敗時にIssue URLと再試行情報を保持できる

### 保留・却下

次の場合は、外部ストレージ方式などを再検討する。

- GitHubのUIセレクタが頻繁に変わる
- 非アクティブタブでアップロードが停止・タイムアウトする
- ユーザーのGitHubログイン状態が利用できない
- GitHubの利用規約・Chrome Web Storeポリシー上の制約が確認される

## 8. 代替案

### Release asset

GitHub Releaseへ画像をアップロードし、Release URLをIssue本文へ貼る方式。外部ストレージは不要だが、リポジトリにRelease資産が残り、運用上のゴミが増えるためMVPでは採用しない。

### Repository Contents API

画像をリポジトリへコミットしてURLをIssue本文へ貼る方式。公式APIで実装できるが、コードリポジトリに画像コミットが増えるため採用しない。

### 外部ストレージ

Cloudflare R2等へアップロードしてURLを貼る方式。技術的には安定しやすいが、「外部保存しない」という要件に反するため、GitHub添付方式が成立しない場合だけ再検討する。

## 9. 結論

最初の実装は、Playwrightを使わず、Chrome拡張機能の`tabs`・`scripting`・Content ScriptでGitHubの添付UIを操作する。

このドキュメントのスパイクが成功するまで、Issue作成本体や高度な設定画面の実装を広げない。
