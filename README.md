# FHCode

FHCode は Windows x64 向けの VS Code 派生版です。VSCodium のローカル Agent Host に **FreeHands** を登録し、Agents ウィンドウから GitHub Copilot アカウントでチャットできます。WSL、Ubuntu、Gateway の起動やホストの切り替えは不要です。

## 初回起動

Windows x64、インターネット接続、GitHub Copilot を利用できるアカウントを用意します。職場のアカウントの場合は Copilot CLI / SDK の利用が許可されている必要があります。

1. このリポジトリを取得します。Git を使う場合は、PowerShell で次を実行します。

   ```powershell
   git clone https://github.com/kosuke0311/FHCode.git C:\github\fhcode
   ```

2. エクスプローラーから **FHCode.cmd** をダブルクリックします。初回は VSCodium、Python、Node.js、Freehand をダウンロードするので、Agents ウィンドウが開くまで待ちます。
3. GitHub の認証を求められた場合は、ブラウザーで Copilot を使うアカウントを選んでください。認証済みなら自動で進みます。
4. Agents ウィンドウに初回案内が出たら **Continue Without Signing In** を選びます。これはエディターの案内です。FreeHands は手順 3 の Copilot 認証を使います。
5. ローカルで新しいチャットを開き、必要なら作業フォルダーを指定してメッセージを送ります。この版に同梱するローカルプロバイダーは FreeHands のみです。選択欄の位置や表示は Microsoft 配布版の VS Code と異なります。

2 回目からも同じ **FHCode.cmd** で起動します。対象フォルダーを指定して開く場合は次のように実行します。

```powershell
C:\github\fhcode\FHCode.cmd -Folder "C:\github\my-project"
```

## 設定と対応範囲

- モデルは **Auto** です。現在のプロバイダーは個別のモデルを選択する UI を提供していません。
- 作業対象はローカルフォルダー 1 つです。フォルダーを選ばずに開始すると、チャット専用の作業フォルダーを作ります。
- Freehand は新しいセッションを作る際、そのフォルダーが **Freehand 側で信頼済み** かどうかを確認します。信頼済みならリポジトリのルートから作業フォルダーまでの `AGENTS.md` を読みます。各階層では `AGENTS.md` が優先され、なければ `CLAUDE.md` が対象になります。FHCode はフォルダーを自動で信頼済みに設定しません。
- Freehand のツールは起動した Windows ユーザーの権限で動作します。Agents ウィンドウにはツールの実行状況と結果をテキストで表示します。個々のツールの承認ダイアログ、チャットの分岐、画像添付には未対応です。
- エディター設定、ログ、表示用の会話履歴は `%LOCALAPPDATA%\FHCode\UserData`、拡張機能は `%LOCALAPPDATA%\FHCode\Extensions` に保存します。Freehand 自身の設定とセッションは `FREEHAND_HOME`、既定では `%USERPROFILE%\.freehand` を使います。

### 旧版を使っていた場合

旧版のユーザーデータがあり、FHCode のプロファイルがまだない場合は、引き続き `%LOCALAPPDATA%\FSCode` の設定・拡張機能・会話履歴を使います。以下の手順で設定やログを開くときも、その場合は旧フォルダーを参照してください。

## 個別に実行する

リポジトリのルートで次のコマンドを使えます。

| コマンド | 用途 |
| --- | --- |
| `.\FHCode.cmd -Action Prepare` | ランタイムを準備し、ローカル Agent Host に FreeHands を組み込む |
| `.\FHCode.cmd -Action Login` | Freehand の Copilot 認証を確認し、必要ならサインインする |
| `.\FHCode.cmd` | 準備・認証の確認を行い、Agents ウィンドウを起動する |
| `.\runtime\.runtime\node-v24.23.0-win-x64\node.exe host/smoke.mjs` | 認証後に実際の Copilot に短いメッセージを 1 回送り、応答・ターン完了・履歴の読み戻しを確認する。Copilot の利用枠を使用する場合がある |

初回案内に **Continue Without Signing In** が出ない場合は、FHCode 専用の `%LOCALAPPDATA%\FHCode\UserData\User\settings.json` に `"chat.agentHost.allowSignedOutWhenUsable": true` を設定し、FHCode を開き直してください。新規プロファイルには起動スクリプトが設定します。

プロバイダーの起動状況は `%LOCALAPPDATA%\FHCode\UserData\logs` 配下の最新の `agenthost.log` で確認できます。正常時は `Registering agent provider: freehand` と記録されます。

## 実装とバージョン

起動スクリプトは VSCodium の Windows バイナリの SHA-256 を検証して展開し、組み込み Agent Host のエントリーポイントにローカルプロバイダーを登録します。プロバイダーは標準入出力で Freehand の Windows アダプターを起動します。エディター本体の再コンパイルは不要です。

基盤は [VSCodium 1.143.17232](https://github.com/VSCodium/vscodium/releases/tag/1.143.17232)、Freehand は [Windows 対応版の固定リビジョン](https://github.com/forlayo/FreeHand/tree/662dccfb2f41dda283d1cc2bd788992698f23c9a) です。内部 API に依存するため、FHCode ではエディターの自動更新を無効にしています。ダウンロードしたエディターは `.build\FHCode`、ランタイムは `runtime\.runtime` に展開されます。
