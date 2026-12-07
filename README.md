# FHCode

FHCode は Windows x64 向けの VS Code 派生版です。VSCodium のローカル Agent Host に **FreeHands** を登録し、Agents ウィンドウから GitHub Copilot または ChatGPT のサブスクリプションでチャットできます。WSL、Ubuntu、Gateway の起動やホストの切り替えは不要です。

## 初回起動

Windows x64、インターネット接続、GitHub Copilot を利用できるアカウント、または ChatGPT Plus／Pro のアカウントを用意します。ChatGPT は Freehand のブラウザー認証でプランの利用枠を使います。OpenAI API キーの設定は不要です。[Freehand の利用ガイド](https://github.com/microsoft/FreeHand/blob/main/docs/usage.md)

1. このリポジトリを取得します。Git を使う場合は、PowerShell で次を実行します。

   ```powershell
   git clone https://github.com/kosuke0311/FHCode.git C:\github\fhcode
   ```

2. エクスプローラーで、ChatGPT を使う場合は **FHCode-ChatGPT.cmd**、GitHub Copilot を使う場合は **FHCode.cmd** をダブルクリックします。初回は VSCodium、Python、Node.js、Freehand をダウンロードするので、Agents ウィンドウが開くまで待ちます。
3. ChatGPT を選んだ場合は、ブラウザーで ChatGPT にサインインし、Freehand がプランの利用枠を使用することを許可します。Copilot を選んだ場合は GitHub で認証します。認証済みなら自動で進みます。
4. Agents ウィンドウに初回案内が出たら **Continue Without Signing In** を選びます。これはエディターの案内です。FreeHands は手順 3 の認証を使います。
5. ローカルで新しいチャットを開き、エージェント一覧で **FreeHands (ChatGPT)** または **FreeHands (GitHub Copilot)** を選んで送信します。既存のチャットは開始時のサービスを使い続けます。別のサービスを使うときは新しいチャットを開いてください。

2 回目以降も選んだ起動ファイルを使います。以前の版が起動中の場合は、FHCode の全ウィンドウを閉じて開き直すと新しい一覧が表示されます。対象フォルダーを指定して開く場合は次のように実行します。

```powershell
C:\github\fhcode\FHCode.cmd -Folder "C:\github\my-project"
```

## エクスプローラーから EXE で起動する

初回は上記の手順で利用するサービスにサインインします。準備だけを行う場合は `.\FHCode.cmd -Action Prepare` を実行します。セットアップ後は **`.build\FHCode\FHCode.exe`** をダブルクリックすると Agents ウィンドウが開きます。同じ実行ファイルを通常表示で開く **FHCode.lnk** がリポジトリ直下に作成されます。

セットアップは Japanese Language Pack を FHCode 専用の拡張機能フォルダーにインストールし、既定の表示言語を日本語にします。翻訳が含まれていない項目は英語で表示されます。英語で起動する場合は `.\FHCode.cmd -Locale en` を使います。[言語パックの配布元](https://open-vsx.org/extension/MS-CEINTL/vscode-language-pack-ja)

## 設定と対応範囲

- **モデル**は入力欄のモデル名から選びます。GitHub Copilot の一覧には Auto と、認証済みの Copilot SDK が返した個別モデルが表示されます。SDK の応答によっては Auto のみです。チャット設定を開く際に一覧を再取得します（最短間隔は 1 分）。
- **ChatGPT の推論レベル**はモデル名の隣にある「高」などの現在値をクリックして変更できます。最初のメッセージを送る前から選択でき、候補はモデルによって異なります。モデルと推論レベルは会話ごとに保存され、変更は次の送信に反映されます。
- 会話を開始すると、入力欄の送信ボタンの近くに歯車の **設定** が表示されます。進捗メッセージ、コンテキストの自動圧縮、Copilot の推論の強さをここで変更できます。利用できるモデル ID が分かっている場合は、モデルを Auto にして「Auto 時のモデル ID」に入力します。「サービスの既定」を選ぶと指定を解除できます。
- 作業対象はローカルフォルダー 1 つです。フォルダーを選ばずに開始すると、チャット専用の作業フォルダーを作ります。
- Freehand は新しいセッションを作る際、そのフォルダーが **Freehand 側で信頼済み** かどうかを確認します。信頼済みならリポジトリのルートから作業フォルダーまでの `AGENTS.md` を読みます。各階層では `AGENTS.md` が優先され、なければ `CLAUDE.md` が対象になります。FHCode はフォルダーを自動で信頼済みに設定しません。
- Freehand のツールは起動した Windows ユーザーの権限で動作します。CLI コマンドと出力はチャット内のツール実行行に折りたたんで表示します。行を展開すると詳細を確認できます。個々のツールの承認ダイアログ、チャットの分岐、画像添付には未対応です。
- エディター設定、ログ、表示用の会話履歴は `%LOCALAPPDATA%\FHCode\UserData`、拡張機能は `%LOCALAPPDATA%\FHCode\Extensions` に保存します。Freehand 自身の設定とセッションは `FREEHAND_HOME`、既定では `%USERPROFILE%\.freehand` を使います。

## 個別に実行する

リポジトリのルートで次のコマンドを使えます。

| コマンド | 用途 |
| --- | --- |
| `.\FHCode.cmd -Action Prepare` | ランタイムを準備し、ローカル Agent Host に FreeHands を組み込む |
| `.\FHCode-ChatGPT.cmd` | ChatGPT 認証を確認し、Agents ウィンドウを開く |
| `.\FHCode-ChatGPT.cmd -Action Login` | ChatGPT の認証だけを行う |
| `.\FHCode.cmd -Action Login` | Freehand の Copilot 認証を確認し、必要ならサインインする |
| `.\FHCode.cmd` | 準備・認証の確認を行い、Agents ウィンドウを起動する |
| `.\runtime\.runtime\node-v24.23.0-win-x64\node.exe host/smoke.mjs` | 認証後に実際の Copilot に短いメッセージを 1 回送り、応答・ターン完了・履歴の読み戻しを確認する。Copilot の利用枠を使用する場合がある |
| `.\runtime\.runtime\node-v24.23.0-win-x64\node.exe host/smoke.mjs chatgpt` | ChatGPT の認証後に実際の応答と履歴を確認する。ChatGPT プランの利用枠を使用する |

初回案内に **Continue Without Signing In** が出ない場合は、FHCode 専用の `%LOCALAPPDATA%\FHCode\UserData\User\settings.json` に `"chat.agentHost.allowSignedOutWhenUsable": true` を設定し、FHCode を開き直してください。新規プロファイルには起動スクリプトが設定します。

プロバイダーの起動状況は `%LOCALAPPDATA%\FHCode\UserData\logs` 配下の最新の `agenthost.log` で確認できます。正常時は `Registering agent provider: freehand` と `Registering agent provider: freehand-chatgpt` が記録されます。

## 内蔵 Freehand の更新

FHCode は起動時に 24 時間に一度、PyPI の `freehand-ai` 安定版を確認します。新しい版のホイールを SHA-256 で検証して別のフォルダーにインストールし、プロバイダー・モデル・設定の互換テストに合格した場合に切り替えます。通信失敗や非互換のときは直前の版を使用します。EXE からの起動ではバックグラウンドで確認するので、反映には全ウィンドウを閉じて FHCode を開き直してください。[公式パッケージ](https://pypi.org/project/freehand-ai/)

## 実装とバージョン

起動スクリプトは VSCodium の Windows バイナリの SHA-256 を検証して展開し、組み込み Agent Host のエントリーポイントにローカルプロバイダーを登録します。プロバイダーは標準入出力で Freehand の Windows アダプターを起動します。エディター本体の再コンパイルは不要です。

基盤は [VSCodium 1.143.17232](https://github.com/VSCodium/vscodium/releases/tag/1.143.17232)、Freehand の初期インストールには [Windows 対応版の固定リビジョン](https://github.com/forlayo/FreeHand/tree/662dccfb2f41dda283d1cc2bd788992698f23c9a) を使います。内部 API に依存するため、FHCode ではエディターの自動更新を無効にしています。ダウンロードしたエディターは `.build\FHCode`、ランタイムは `runtime\.runtime` に展開されます。
