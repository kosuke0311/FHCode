# FHCode

FHCode は Windows x64 向けの VS Code 派生版です。Agents ウィンドウで **FreeHands (GitHub Copilot)** または **FreeHands (ChatGPT)** を選び、ローカルのプロジェクトでチャットできます。

## ダウンロードと初回起動

1. **[Windows x64 版をダウンロード](https://github.com/kosuke0311/FHCode/releases/latest/download/FHCode-win-x64.zip)** し、エクスプローラーの「すべて展開」で任意のフォルダーへ展開します。そのフォルダーの **FHCode.exe** をダブルクリックします。[リリース一覧](https://github.com/kosuke0311/FHCode/releases)
2. **GitHub Copilot** または **ChatGPT** を選びます。専用の Python、Node.js、Freehand を取得し、同梱の日本語言語パックを登録します。初回はインターネット接続が必要です。
3. 選んだサービスの案内に従ってサインインします。Copilot では GitHub の認証画面、ChatGPT では Freehand のブラウザー認証を使います。ChatGPT Plus／Pro を使う場合はプランの利用を許可します。[Freehand の利用ガイド](https://github.com/microsoft/FreeHand/blob/main/docs/usage.md)
4. Agents ウィンドウの初回案内が表示されたら **Continue Without Signing In** を選びます。次に新規チャットで利用する FreeHands を選び、メッセージを送ります。

2 回目以降は、展開先の **FHCode.exe** を開くとエディターが起動します。あとでサインインする場合やもう一方のサービスを追加する場合は、Windows のスタートメニューで **FHCode アカウント** を開きます。同じ画面は `FHCode.exe --accounts` でも開けます。サービスを切り替えるときは新しいチャットを作成します。

## チャットの操作

| 操作 | 場所 |
| --- | --- |
| モデルを変更 | 入力欄のモデル名をクリックします。GitHub Copilot は認証済み SDK が返す候補を表示します。候補が Auto のみのアカウントもあります。 |
| Copilot・ChatGPT の推論レベルを変更 | モデル名の隣にある「高」などの現在値をクリックします。最初の送信前から設定でき、候補はモデルごとに異なります。 |
| 進捗表示、自動圧縮を変更 | 会話開始後、送信ボタンの近くにある歯車の **設定** を開きます。 |
| 利用できるモデル ID を直接指定 | モデルを Auto にして、歯車の「Auto 時のモデル ID」に入力します。「サービスの既定」で解除できます。 |

モデルと推論レベルは会話ごとに保存され、変更は次の送信から有効です。個々のツール実行はチャット内で展開してコマンドと出力を確認できます。

## 返信ごとの利用量と実行結果

新しく送ったメッセージには、Freehand が完了結果を返すと **Freehand の実行結果を開く** が表示されます。クリックすると FHCode で、その返信の完了イベント、終了時の状態、セッション累計、および今回のモデル呼び出しが記録した応答と利用量を JSON で確認できます。項目名は Freehand とサービスが返したものを保持します。以前の返信は記録時点の表示になります。

入力・出力トークン数は、今回の各呼び出しで値を取得できたときに返信の下にも表示します。Copilot の SDK が返した利用量イベントは `modelResponses[].usage.copilot_usage_events` にあり、返信には AI クレジット単位で表示し、元の値は `copilotUsage.totalNanoAiu` （nano-AIU）で確認できます。ChatGPT 利用時の `sessionTotals.cost_usd` は API 単価によるセッション累計の参考値で、Freehand が価格を特定できたかは `cost_known` で確認できます。プランの請求額や残量をトークン数から換算する処理はありません。

両サービスの推論レベルは同じモデルピッカーにあります。Copilot SDK は選択したモデルが推論レベル指定に対応している場合に設定を適用します。

## 作業フォルダーと指示ファイル

ローカルフォルダーを 1 つ選ぶか、フォルダー未指定でチャット専用の作業場所を使えます。Freehand 側で信頼済みのフォルダーでは、新しいセッションの作成時にリポジトリのルートから作業フォルダーまでの `AGENTS.md` を読みます。各階層で `AGENTS.md` がなければ `CLAUDE.md` が対象になります。

Freehand のツールは起動した Windows ユーザーの権限で動作します。現在の対応範囲はテキストでのチャットで、個別ツールの承認ダイアログ、画像添付、会話の分岐は未対応です。

## 更新と保存場所

- **FHCode 本体**の更新は、全ウィンドウを閉じて新しい ZIP を別フォルダーへ展開し、その FHCode.exe を起動します。ユーザー設定・会話履歴は引き継がれます。専用ランタイムは `%LOCALAPPDATA%\FHCode\Runtime` を共用します。
- **内蔵 Freehand** は起動時に最大 24 時間に一度、安定版を確認します。新しい版は別フォルダーに展開し、ハッシュ検証と互換テストに合格してから切り替えます。起動中に取得した更新は次回起動時に反映されます。[公式パッケージ](https://pypi.org/project/freehand-ai/)
- **設定・会話履歴・ログ**は `%LOCALAPPDATA%\FHCode\UserData`、拡張機能は `%LOCALAPPDATA%\FHCode\Extensions` に保存します。Freehand 自身の設定とセッションは `FREEHAND_HOME`、既定では `%USERPROFILE%\.freehand` を使います。

### 起動・認証を確認する

初回の準備でエラーが出た場合は、ネットワーク接続と空き容量を確認し、同じ EXE から再試行します。ChatGPT のプラン認証をやり直す場合は、スタートメニューの **FHCode アカウント** で **ChatGPT** を選びます。初回設定の記録は `%LOCALAPPDATA%\FHCode\setup.log` と同じ場所の `runtime-errors.log` にあります。

エディターの初回案内に **Continue Without Signing In** が出ない場合は、`%LOCALAPPDATA%\FHCode\UserData\User\settings.json` の `chat.agentHost.allowSignedOutWhenUsable` を `true` にして開き直します。Agent Host の起動記録は `UserData\logs` 配下の最新の `agenthost.log` で確認できます。

## 開発とリリースビルド

Windows x64 上で、このリポジトリのルートから実行します。

| コマンド | 用途 |
| --- | --- |
| `.\release\Build.ps1` | 固定版エディターの SHA-256 と初回アカウント画面の起動を検証し、Windows 配布 ZIP と SHA-256 照合用ファイルを生成 |
| `.\release\Test-Release.ps1` | 配布 ZIP の EXE、初回設定、言語パック、プロバイダーの同梱を検証 |

配布物は `.build\release\FHCode-win-x64.zip` と `FHCode-win-x64.zip.sha256` です。ビルドには開発用ランタイムの Node.js または PATH 上の Node.js 24 を使用します。開発手順と回帰テストは [AGENTS.md](AGENTS.md) に記載しています。

エディターの基盤は VSCodium 1.143.17232、Freehand の初期インストールは Windows 対応リビジョンで固定しています。FHCode はエディター内部の Agent Host にプロバイダーを登録するため、エディター本体の更新は FHCode のリリース単位で行います。[VSCodium の配布元](https://github.com/VSCodium/vscodium/releases/tag/1.143.17232) · [Freehand の初期リビジョン](https://github.com/forlayo/FreeHand/tree/662dccfb2f41dda283d1cc2bd788992698f23c9a)
