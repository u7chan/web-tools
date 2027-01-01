# web-tools

ブラウザだけで動く小さな道具のカタログです。すべて静的ファイルとしてビルドされ、GitHub Pages で配信します。

| ツール                                | 内容                                                          |
| ------------------------------------- | ------------------------------------------------------------- |
| [3Dモデルビューア](site/model-viewer) | GLB / glTF / FBX の形状・マテリアル・アニメーションを確認する |

## 開発

[Bun](https://bun.sh/) を使います。

```sh
bun install
bun run dev        # 開発サーバー
bun run build      # dist/ に出力
bun run preview    # dist/ を確認
bun run lint       # 自動修正は bun run format
bun run typecheck
bun test
```

## ツールの追加

`site/` がそのまま公開サイトのルートになります。`site/<名前>/` を作ると `/<名前>/` で公開され、トップの一覧にも自動で載ります。

| ファイル         | 必須 | 用途                                          |
| ---------------- | ---- | --------------------------------------------- |
| `index.html`     | ✓    | ツールのページ                                |
| `tool.json`      | ✓    | 一覧に出す `title` / `description` / `tags`   |
| `thumbnail.webp` |      | 一覧に出す画像（960×600）                     |
| `package.json`   |      | 専用の依存があるとき（Bun workspaces の対象） |

サブパスで配信されるため、ページ内のリンクやファイルの参照は相対パスで書きます。ただし `site/public/` のファイル（マニフェストや PWA アイコン）だけは `/` から書くと、ビルド時に相対パスへ変換されます。配色などの共通スタイルは `site/_shared/base.css` にあります。

## 公開

`main` に入ると `.github/workflows/deploy.yml` が GitHub Pages へデプロイします。初回だけ、リポジトリの Settings → Pages → Source を **GitHub Actions** にしてください。

## ライセンス

[MIT License](LICENSE)。配信物に含まれるライブラリのライセンスは、サイトの `third-party-licenses.txt` と `decoder-licenses.txt` にあります。
