# 企業開示MLXワーカー

## 役割

OCIのMooView企業開示DBを正本とし、Mac miniはMLX要約専用の処理ワーカーとして動作する。Mac miniはOCIへ外向きWebSocket接続だけを作るため、Mac miniの受信ポート公開は不要である。

Mac miniには、OCIの企業開示メタデータ全件、要約したPDFのキャッシュ、実行履歴を `/Users/user/Library/Application Support/MooView/disclosure-mlx-worker.sqlite` に複製する。要約Markdownは `/Users/user/Library/Application Support/MooView/disclosure-summaries/` 以下に保存する。

## OCI側設定

OCIの `/etc/mooview/mooview.env` に、十分に長いランダム値を `MOOVIEW_MLX_WORKER_TOKEN` として設定する。`MOOVIEW_PUBLIC_URL` は、Mac miniとスマートフォンの双方から到達できるHTTPSのMooView URLを設定する。

トークンとDiscord Webhook、APIキーはGit、ブラウザ、MooViewの共有設定、チャットへ保存しない。

## Mac mini側設定

Mac miniの `/Users/user/.config/mooview/disclosure-mlx-worker.env` へ次の値を設定する。トークンの値はOCIと同一にする。このファイルはGit管理対象にしない。

```text
MOOVIEW_MLX_WORKER_SERVER_URL=https://your-mooview.example.com
MOOVIEW_MLX_WORKER_TOKEN=OCIと同一の秘密値
MOOVIEW_MLX_BASE_URL=http://127.0.0.1:8001
MOOVIEW_MLX_MODEL=mlx-community/gemma-4-26B-A4B-it-qat-4bit
MOOVIEW_MLX_WORKER_DATA_DIR="/Users/user/Library/Application Support/MooView"
MOOVIEW_MLX_PDF_PYTHON="/Users/user/Library/Application Support/MooView/runtime/disclosure-pdf-venv/bin/python"
```

Gemma 4 26Bサーバーが `http://127.0.0.1:8001/v1/models` で応答する状態にしてから、次の専用ランチャーを起動する。

```bash
/Users/user/Library/CloudStorage/OneDrive-個人用/開発/mooview/scripts/start-disclosure-mlx-worker.command
```

PDF本文は、Mac miniの `pdftotext` を優先して抽出する。未導入の場合は `MOOVIEW_MLX_PDF_PYTHON` で指定したPython環境の `pypdf` へ自動フォールバックする。画像だけのPDFは、誤った要約を避けるため現状は失敗として記録する。

## 利用方法

企業開示DBの一覧で、要約エンジンを `MLX 26B` にして「選択PDFをMLX要約」を押す。処理はキューに入り、Mac miniがPDFを取得してMarkdownを保存する。完了後はMooView内の `/api/disclosures/{開示ID}/summary.md` で同じMarkdownをモバイルでも取得できる。

歯車の「MLX要約設定」でプロンプトを保存すると、EDINET用は `/Users/user/Library/Application Support/MooView/prompts/disclosure-mlx-prompt.md`、TDNET用は `/Users/user/Library/Application Support/MooView/prompts/disclosure-mlx-tdnet-prompt.md` に保存される。

重要開示Discordフィルターは新着タイトルの通知だけを制御する。MLX／Gemini要約は自動実行しない。手動要約が完了した時だけ、要約完了通知がONならMarkdown本文と公開URLをDiscordへ送る。
