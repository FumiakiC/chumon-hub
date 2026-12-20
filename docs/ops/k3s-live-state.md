# k3s 本番と repo のマニフェストの照合

## 目的と位置づけ

repo の `k8s/` と本番（k3s）の実体が一致しているかを、秘匿値を出力せずに確かめる手順と、その結果の記録。

[`deploy.yml`](../../.github/workflows/deploy.yml) はマニフェストを apply しない（[k3s-node-config.md](k3s-node-config.md)）。手動の `kubectl` 操作で本番を変えると、repo と本番は乖離する。**repo のマニフェストをレビューしても、本番を検証したことにはならない。**

本書は計画書のエポック表 1b の `fix/manifest-drift` の ①（repo と本番を揃え、手動で行った Secret 化を記録する）にあたる。② CI での差分検出と ③ `deploy.yml` での自動 apply は行わない。ADR-1 で Cloud Run の採用を決めた（2026-10-11）ため、k3s の撤去とともに終了する（計画書「決定事項と未決事項」の「マニフェスト適用の自動化と Secret 管理」）。k3s を撤去するときに、本書と `tools/` を削除する。

## 道具

| ファイル | 用途 |
|---|---|
| [`tools/collect_live_state.py`](tools/collect_live_state.py) | 本番の Deployment（chumon-hub・cloudflared）・Service・旧 ReplicaSet・Secret のキーを、repo の指定コミットと照合する。段階1は読み取りだけ。段階2はサーバー側 dry-run の `kubectl diff` |
| [`tools/apply_service_portname.py`](tools/apply_service_portname.py) | 2026-10-10 の Service のポート名の是正に使った。状態確認（`--status`）と切り戻し（`--rollback`）も持つ |

両方に共通する規則: `kubectl` の生のエラー文と、検証していない値を表示しない。失敗したら、操作名・終了コード・分類だけを出して止まる。

`collect_live_state.py`:

- 値を出すのは、repo の値と一致した値・数値・既知の安全な値だけ。それ以外は伏せて「未確認」として数える。**未確認 0 は、秘匿値が無いことの証明ではない**（既知の安全な値以外が見つからなかったという意味）。
- 取得したオブジェクトをファイルに保存しない。段階2で `kubectl diff` が内部で作る一時ファイルは tmpfs（`/dev/shm`）上の専用ディレクトリに置き、削除を確認する。`/dev/shm` が tmpfs でない場合と、swap が有効または状態を読めない場合は止まる（`--accept-swap` で明示的に許可しない限り）。

`apply_service_portname.py`:

- 想定外の値は数えずに止まる。想定外の変更は、件数と spec / metadata のどちらの配下かだけを出す。
- 書き込みは JSON Patch で、確認時の uid・`resourceVersion`・last-applied 注釈を `test` 操作の条件にする。
- 切り戻し情報（uid と書き込み前後の last-applied 注釈。repo の公開済みの内容と一致することを確認したもの）を、スクリプトと同じ場所の `svc-portname-work/`（0700、ファイルは 0600）に保存する。取得したオブジェクトそのものは保存しない。
- 終了コード 5〜7（書き込み後の確認失敗・結果不明・拒否）のときは、再試行や切り戻しをせず、読み取りだけの `--status` で状態を確かめる。書き込みを始めた後の中断も 5 か 6 にする。

`tools/` のスクリプトは、本番ホストで `sudo` を付け、本番の kubeconfig の権限で実行するコードである。変更は必ず PR とレビューを通す（pre-push フックは `docs/` だけの直接 push を main に許すが、`tools/` はその運用の対象にしない）。

2026-10-10 に本番で実行した版の SHA-256 は、`collect_live_state.py` が `4bd3808ff3824a5c785f699b40f9da366711e41ac618b1547bc8c3ace982aa01`、`apply_service_portname.py` が `649c229c014409bfd43ac6c2445d1f0d998d37d5466df5350a45d6f1410c0cd9`。repo の版には、その後のレビューによる修正（表示するイメージの限定、書き込み直後の中断の扱い）が入っている。

## 照合の手順

本番ホストで実行する。k3s 同梱の `kubectl` は既定で `/etc/rancher/k3s/k3s.yaml`（root だけが読める）を使うため、`sudo` を付ける。context は `default`（2026-10-10 時点）。

```sh
# 道具（スクリプト）は、main にある（＝レビューを経てマージされた）コミットから取得する
TOOL_SHA=$(git ls-remote https://github.com/FumiakiC/chumon-hub refs/heads/main | awk '$2=="refs/heads/main"{print $1}')
# 比較元。通常は TOOL_SHA と同じ。修正 PR をマージ前に確かめるときだけ、PR の head の完全な SHA に置き換える
MANIFEST_SHA=$TOOL_SHA
D=$(mktemp -d)
if [[ "$TOOL_SHA" =~ ^[0-9a-f]{40}$ && "$MANIFEST_SHA" =~ ^[0-9a-f]{40}$ ]] \
  && curl -fsSL "https://raw.githubusercontent.com/FumiakiC/chumon-hub/$TOOL_SHA/docs/ops/tools/collect_live_state.py" -o "$D/collect_live_state.py.part" \
  && mv "$D/collect_live_state.py.part" "$D/collect_live_state.py"; then
  echo "取得: 成功（道具 $TOOL_SHA / 比較元 $MANIFEST_SHA）"
  sudo python3 -I "$D/collect_live_state.py" --context default --sha "$MANIFEST_SHA" --diff > ~/drift.txt 2>&1; echo "exit=$?" >> ~/drift.txt
else
  echo "取得: 失敗。照合は実行していない" >&2
fi
rm -r "$D"
```

- **道具は、PR の head からは取得しない。** PR の内容は未レビューのコードであり、それを `sudo` と本番の kubeconfig の権限で実行することになるため。PR の head は、比較元（`MANIFEST_SHA`）としてだけ使う。
- 取得に失敗したとき（SHA の形式不正を含む）は、照合を実行しない。毎回新しい空のディレクトリに取得し、成功したときだけ実行用の名前に変えるので、ホストに残った旧版が動くことも無い。対話シェルに貼り付けて使うことを想定し、失敗時に `exit` は使わない（SSH のセッションが閉じるため）。
- `--diff` を付けると、段階1の結果を出力したうえで、比較対象の未確認・平文が 0 のときだけ段階2に進む。
- `| tee` で受けると終了コードが失われるため、上の形でファイルに書き、終了コードを追記する。
- `git` が無い場合は、GitHub の Web 画面で main の最新コミットの完全な SHA を確かめて `TOOL_SHA` に入れる。

| 終了コード | 意味 |
|---|---|
| 0 | 採取が完了し、全項目を満たした（段階2なら差分なし） |
| 1 | 段階2で差分あり |
| 2 | 前提条件の不備（context・`--sha` の形式・tmpfs・swap など） |
| 3 | 外部コマンドや後片付けの失敗 |
| 10 | 採取は完了したが未完了の項目がある（未確認・平文・repo との相違・必須 Secret の欠落・復旧用 digest の未確保など） |

照合する時期:

- `k8s/` のマニフェストを手動で apply する前（[k3s-node-config.md](k3s-node-config.md) の「適用」4.）。`kubectl get deploy chumon-hub -o yaml` の全文は平文の秘匿値を含みうるため、差分の確認には使わない。
- 本番で `kubectl` の手動操作（patch・edit・set・create secret など）をした後。操作の内容は、値を伏せて本書の「経緯の記録」に追記する。
- 上のどちらも無くても、前回の照合から 3 か月以内に照合する（Cloud Run への移行が延びた場合の歯止め）。

## 2026-10-10 の照合と是正

比較元は main の `1dabc2baa6d67070d1440854f27b807b61b9277d`。

| 段階 | 結果 |
|---|---|
| 段階1（初回） | 比較対象の3オブジェクトで未確認 0・平文 0。repo との相違は Service の `ports[0].name`（repo は `http`、本番は無し）の1件。Deployment の `limits.cpu`（repo は `"1000m"`、本番は `"1"`）も相違と判定したが、API サーバーによる表記の正規化で値は同じ（スクリプトを修正済み） |
| 段階2 | deployment・tunnel は差分なし、service は差分あり |
| 是正 | Service に `ports[0].name: http` を反映（下記） |
| 再照合 | 3オブジェクトとも未確認 0・平文 0・相違 0。段階2も差分なし（終了コード 0） |

その他の結果:

- 旧 ReplicaSet: chumon-hub は 11 件（すべて 2026-10 の作成）、cloudflared は 2 件（2026-01-10 と 2026-02-12 の作成）。いずれも平文・未確認を検出しなかった。chumon-hub に 2026-09-19 より前の版は残っていない（`revisionHistoryLimit: 10`）。
- 稼働中のイメージ: `ghcr.io/fumiakic/chumon-hub@sha256:e728e6814ffaa7fe3008293dbcd0e798d99995c1fdd3bc93f19763b8b6f1739a`（revision 210）。
- repo のマニフェストが参照する Secret とキーは、すべて存在した。`ghcr-secret` の型と必須キーも適合した（認証情報が有効かどうかは検証していない）。

### Service のポート名の是正

repo の `k8s/service.yaml` には 2026-01-12（`ac7b50c`）に `name: http` が加わったが、本番の Service の現在値と last-applied 注釈には無かった。2026-10-10 22:40（JST）に、`tools/apply_service_portname.py --apply` で反映した。

- 方式: `kubectl apply` ではなく JSON Patch で書き込んだ。確認時の uid・`resourceVersion`・last-applied 注釈を `test` 操作で条件にし、変えたのは `ports[0].name` と last-applied 注釈（`kubectl apply` が書くのと同じ内容）だけ。書き込む前に、サーバー側 dry-run で変わるのがこの2つだけであることを確かめた。
- 確認: EndpointSlice のポート名が `http`・ready 1、ClusterIP 経由の `/healthz` が `ok`、Cloudflare Access 経由のログインと解析の動作。Pod は再起動していない。
- 切り戻し情報（uid と書き込み前後の注釈）は、本番ホストのスクリプトと同じ場所の `svc-portname-work/` にある。`fix/manifest-drift` ① の完了後に削除する。

## Secret の構成

値は記録しない。いずれも手作業で作ったもので、repo には作成手順だけがある（ルートの README）。本番の秘匿の正をどこに置くかは、計画書の「マニフェスト適用の自動化と Secret 管理」で扱う。

| Secret | 型 | キー | 参照元 |
|---|---|---|---|
| `chumon-hub-secret` | `Opaque` | `API_SECRET` / `CLOUDFLARE_AUDIENCE` / `CLOUDFLARE_TEAM_DOMAIN` / `GOOGLE_API_KEY` | Deployment chumon-hub の env（`secretKeyRef`） |
| `tunnel-credentials` | `Opaque` | `TUNNEL_TOKEN` | Deployment cloudflared の env（`secretKeyRef`） |
| `ghcr-secret` | `kubernetes.io/dockerconfigjson` | `.dockerconfigjson` | Deployment chumon-hub の `imagePullSecrets` |

## 経緯の記録

管理情報（`managedFields`）は、どの管理者がどのフィールドを持つかを示すもので、操作の履歴ではない。下表の「管理情報」は 2026-10-10 時点の管理情報から読める推定、「記憶」は owner の記憶である。監査ログは無いため、これ以上は確認できない。時刻は JST。

| 日時 | 出来事 | 根拠 |
|---|---|---|
| 2026-01-10 | `chumon-hub-secret`（`GOOGLE_API_KEY`）と `tunnel-credentials` を作成。Service と cloudflared を apply | 管理情報（作成時の管理者が持つキーは `GOOGLE_API_KEY` だけ） |
| 2026-01-24 | `kubectl set env` で Deployment に Cloudflare の2値を追加した。平文の `value` で入ったとみられる | 管理情報（`kubectl-set` が両 env の `name` を持つ）。平文だったことは、2026-09-19 の apply が型不整合で拒否された事実（[k3s-node-config.md](k3s-node-config.md)）からの推定 |
| 2026-01-27 | repo の `deployment.yaml` が Cloudflare の2値を `secretKeyRef` に変えた（`f3e3edf`）。本番は平文のまま残った | git の履歴 |
| 2026-08-12 | `ghcr-secret` を作り直した（トークンの期限切れに伴う更新） | 管理情報（作成日時）と記憶 |
| 2026-09-19 13:47 | `chumon-hub-secret` に `API_SECRET`・`CLOUDFLARE_AUDIENCE`・`CLOUDFLARE_TEAM_DOMAIN` を patch した。`API_SECRET` はこのとき Secret に新しく足した | 管理情報と記憶 |
| 2026-09-19 13:47 | Deployment の Cloudflare の2値を `secretKeyRef` に patch した | 管理情報 |
| 2026-09-19 13:49 | main の `deployment.yaml` を apply した（#347） | 管理情報、[k3s-node-config.md](k3s-node-config.md) |
| 2026-10-10 22:40 | Service に `ports[0].name: http` を反映した | 本書の「Service のポート名の是正」 |
| 2026-11-14 | 照合した（比較元 `be3206c`）。比較対象の3オブジェクトで未確認 0・平文 0・相違 0、段階2も差分なし。この後の手動のデプロイの前の確認 | 照合の出力 |
| 2026-11-15 00:10 頃 | `ghcr-secret` を作り直した（トークンが 2026-11-10 に期限切れになっていたため）。`kubectl create secret docker-registry … --dry-run=client -o yaml` の出力を `kubectl replace` に渡し、続けて ImagePullBackOff の Pod を削除して作り直させた。新しいトークンは classic の Personal access token で、期限は 2027-02-13。この操作の後の照合は、2026-11-15 15:16 に行った（下の行。作り直しの直後ではない） | 操作者の記録、[インシデントレポート](../incidents/2026-11-14-ghcr-pull-secret-expiry.md) |
| 2026-11-15 13:00〜15:05 頃 | #408（`fix/deploy-pull-check`）のマージの前の試験（レビュー対応の後の再確認 1 回を含む）で、確認用の Pod（`chumon-hub-pull-check-t5`・`chumon-hub-pull-check-t4`・`chumon-hub-pull-check-t2`）を作成し、削除した（[`branch-and-deploy.md`](branch-and-deploy.md) §2.1）。取得の負荷を観測するために、過去のビルドのイメージ 3 件を対象に、取得の試験を行った。1 回目と 3 回目は、確認用の Pod の成功を確かめた。2 回目は、メモリの記録と content store の使用量の増加が残るが、取得・展開・起動の完了は確認できない。試験で取得したデータは削除せず、kubelet の GC に任せる。Deployment・Service・Secret は変更していない。本番の Pod は、試験の前後で同じだった（名前・再起動 0 回・開始の時刻）。確認用の Pod は残っていない。この操作の後の照合は、2026-11-15 15:16 に行った（下の行） | 操作者の記録 |
| 2026-11-15 15:16 | 照合した（道具と比較元は main の `e6e5d35`）。比較対象の3オブジェクトで未確認 0・平文 0・相違 0、段階2も差分なし（終了コード 0）。旧 ReplicaSet に未確認・平文は無い。repo のマニフェストが参照する Secret とキーは、すべて存在した（`ghcr-secret` は型と必須キーの適合まで。認証が有効かどうかは、この照合の対象外）。稼働中のイメージは `ghcr.io/fumiakic/chumon-hub@sha256:5aedf18740a2f95a8aff141bcc680f8689b4f00e28c9e3c5fe28167ec6bf78a6`。同日 00:10 頃の `ghcr-secret` の作り直しと、上の試験を終えた時点の状態を確かめたもので、作り直しの直後の状態を遡って確かめたものではない | 照合の出力 |
| 2026-11-15 23:13〜23:51 頃 | #399（ADR-6 の実装）のマージの前の試験。23:30 頃に、確認用の Pod（`chumon-hub-pull-check-t2`）を作成し、削除した（[`branch-and-deploy.md`](branch-and-deploy.md) §2.1）。対象は、CI のメモリの測定に合格した trixie-slim のイメージ（`sha256:07ae8395…`）で、9 レイヤーは、すべてノードが取得していなかった。確認用の Pod の成功を確かめた。試験で取得したデータは削除せず、kubelet の GC に任せる。試験の間は Build and Deploy のワークフローを無効にし、試験の後に有効に戻した。このほかに、本番のコンテナの中の `memory.peak`・`memory.max`・`memory.events` を `kubectl exec` で読み（読み取りだけ）、23:45〜23:49 に、本番の画面から合成の入力のクロップを 84 件流した（ADR-6 条件 9 の、切り替えの前の記録。本番の再起動はしていない）。Deployment・Service・Secret は変更していない。本番の Pod は、試験の前後で同じだった（名前・UID・コンテナの ID・再起動 0 回）。確認用の Pod は残っていない。この操作の後の照合は、2026-11-16に行った（実行時刻未記録。下の行） | 操作者の記録 |
| 2026-11-16（実行時刻未記録。照合ログのファイル更新時刻は00:05:19 JST） | 照合した（道具と比較元は main の `09446ba`）。比較対象の3オブジェクトで未確認 0・平文 0・相違 0、段階2も差分なし（終了コード 0）。旧 ReplicaSet に未確認・平文は無い（chumon-hub 11 件、cloudflared 2 件）。repo のマニフェストが参照する Secret とキーは、すべて存在した（`ghcr-secret` は型と必須キーの適合まで。認証が有効かどうかは、この照合の対象外）。稼働中のイメージは `ghcr.io/fumiakic/chumon-hub@sha256:fe1501549950c0f0b2e32de29547af4a379bbb29f891bdb618d4afd5f071f2a5`（#408 のマージによるデプロイのもの。revision 216） | 照合の出力 |
| 2026-11-16 22:42〜23:09 頃 | #399 のマージ（22:46）による切り替えの前後の確認。稼働中のイメージは、`deploy.yml` の自動のデプロイ（22:50 に rollout 完了）で `sha256:5f2ef41b8240c8a658e087efda33e9208094da9d98dd8216f811c6c921eec55f`（ビルド元 `9c71306`）になった。これは手動の変更ではない。手動で行ったのは、読み取り（Deployment・Pod・ノードの状態、本番のコンテナの中の `memory.peak`・`memory.max`・`memory.events` の `kubectl exec`、コンテナのログの警告の件数、Failed の Pod の一覧）と、22:59〜23:05 に本番の画面から流した合成の入力のクロップ 84 件（ADR-6 条件 9 の、切り替えの後の記録）である。Deployment・Service・Secret への手動の変更は無く、確認用の Pod も手動では作っていない（`deploy.yml` のステップ 1 が作り、削除した）。切り替えの後の照合は行っていない | 操作者の記録、デプロイの run のログ |
| 2026-11-17 23:27 頃 | #399 の切り替えの 24 時間後の確認（ADR-6 条件 8）。ノードで行ったのは、読み取りだけである（Deployment・Pod・ノードの状態、本番のコンテナの中の `memory.peak`・`memory.max`・`memory.events` の `kubectl exec`、Failed の Pod の一覧、イベントの一覧、コンテナのログの警告の件数）。稼働中のコンテナは、切り替えの直後と同じだった（imageID は `sha256:5f2ef41b8240c8a658e087efda33e9208094da9d98dd8216f811c6c921eec55f`、再起動 0）。Deployment・Service・Secret への手動の変更、再起動、イメージの取得は無い。同じ日に GitHub の側で行った、Dependabot Auto Merge の復帰と、測定に使った一時イメージの版（`sha256:07ae8395…`）の GHCR からの削除は、クラスタの変更ではない。ノードに取得済みのそのイメージのデータは、削除していない。切り替えの後の照合は、まだ行っていない | 操作者の記録 |
| 2026-11-24 21:53〜21:58 頃 | #399 の切り替えの 7 日後の確認（ADR-6 条件 8）。ノードで行ったのは、読み取りだけである（Deployment のイメージの参照と rollout の状態、Pod・ノードの状態、本番のコンテナの中の `memory.peak`・`memory.max`・`memory.events` の `kubectl exec`、Failed の Pod の一覧、Warning のイベントの一覧）。稼働中のコンテナは、切り替えの直後・24 時間後と同じだった（imageID は `sha256:5f2ef41b8240c8a658e087efda33e9208094da9d98dd8216f811c6c921eec55f`、開始は 2026-11-16T13:50:12Z、再起動 0）。21:56 頃に、本番の画面から通常のスモーク（アクセス・クロップ・解析）を行った。Deployment・Service・Secret への手動の変更、再起動、Pod の削除、マニフェストの apply、退避・復帰の操作は無い | 操作者の記録 |
| 2026-11-24 21:59 | 照合した（道具と比較元は main の `8148aae`）。#399 の切り替え（2026-11-16）の後の、最初の照合である。比較対象の3オブジェクトで未確認 0・平文 0・相違 0、段階2も差分なし（deployment・service・tunnel。終了コード 0）。現 Deployment 所有の ReplicaSet に未確認・平文は無い。稼働中のイメージは、上の行の読み取りのとおり `ghcr.io/fumiakic/chumon-hub@sha256:5f2ef41b8240c8a658e087efda33e9208094da9d98dd8216f811c6c921eec55f`（#399 のマージによるデプロイのもの） | 照合の出力 |
| 2026-12-19（時刻は未記録） | #388 のマージ（12:42）による自動のデプロイ（run 206。ビルド元 `b164384`）の後の確認。ノードで行ったのは、読み取りだけである（Deployment の参照と rollout の状態、Pod の状態、本番のコンテナの中の `node --version`・`GLIBC_TUNABLES`・`id`・`memory.max`・`memory.events`・`memory.peak` の `kubectl exec`、Failed の Pod の一覧、Warning のイベントの一覧、確認用の Pod の残り）。稼働中の Pod は `chumon-hub-77947c9585-wwsc7` の 1 つ（開始は 2026-12-19T03:46:06Z、再起動 0、lastState は空）で、imageID は `sha256:6d6a80759329eec0715aca7257849492e72acffee31e259218e232df7a226824` だった。run 206 が push した digest と同じだった（[`deploy.yml`](../../.github/workflows/deploy.yml) のステップ 3 は記録だけなので、owner が比べた）。コンテナの中の値は、Node が v26.13.1、`GLIBC_TUNABLES` が `glibc.malloc.arena_max=2:glibc.malloc.mmap_threshold=131072`、uid・gid が 1001・1001（nextjs・nodejs）、`memory.max` が 536870912（512MiB）だった。本番の画面から通常のスモーク（クロップ・解析）を行い、正常だった。スモークの前後で、`memory.events` は全項目 0 のまま、`memory.peak` は約 184.79MiB から約 227.08MiB になった。Warning のイベントは、既に無い旧 Pod の readiness probe の 1 件だけだった。確認用の Pod は残っていなかった。Deployment・Service・Secret への手動の変更、再起動、Pod の削除は無い | 操作者の記録、run 206 のジョブサマリ |
| 2026-12-19 19:21〜19:55 頃 | #415（`@napi-rs/canvas` 1.0.9 → 1.2.1）のマージ（19:21）による自動のデプロイ（run 207。ビルド元 `01ce6fc`）の後の確認。手動で行ったのは、読み取り（Pod の状態と conditions、本番のコンテナの中の `@napi-rs/canvas` の版・`memory.max`・`memory.events`・`memory.peak` の `kubectl exec`、コンテナのログの描画の警告の件数、Failed の Pod の一覧、Warning のイベントの一覧、確認用の Pod の残り）と、本番の画面からの通常のスモーク（クロップ・解析）と、19:43:52〜19:48:19 に本番の画面から流した合成の入力のクロップ 84 件（ADR-6 の条件 9 と同じ手順。入力は、#415 のマージの前のメモリの比較（#421、run 50471761822）の artifact の F0〜F3）である。稼働中の Pod は `chumon-hub-84648f775c-vqgf6` の 1 つ（開始は 2026-12-19T10:24:11Z、再起動 0）で、imageID は `sha256:0c58e2975f0c129a2eac94e74053ad7a5ee17c8b5d838a27297164a971d6302b` だった。run 207 が push した digest と同じだった（[`deploy.yml`](../../.github/workflows/deploy.yml) のステップ 3 は記録だけなので、owner が比べた）。コンテナの中の `@napi-rs/canvas` は 1.2.1、`memory.max` は 536870912（512MiB）だった。スモークは正常で、`memory.peak` はスモークの前の約 71.65MiB から約 203.73MiB になった。合成の入力の 84 要求はすべて出力の検査に合格し、`memory.peak` は直前の約 203.73MiB から直後の約 352.55MiB（369676288 バイト）になり、435MiB 以下だった。前後で Pod の UID とコンテナ ID は同じで、`memory.events` は全項目 0、再起動 0、描画の警告 0 だった。Warning のイベントは、合成の入力を流している間（19:44〜19:48 頃）の、新しい Pod の readiness probe の失敗（`/healthz` のタイムアウト 5 秒）4 回だけだった。Ready の lastTransitionTime は 2026-12-19T10:24:15Z のままで、Ready から外れていない。クロップがイベントループを占有する間 `/healthz` が応答できないことは、[k3s-node-config.md](k3s-node-config.md) に書いてある。Failed の Pod は無く、確認用の Pod は残っていなかった。Deployment・Service・Secret への手動の変更、再起動、Pod の削除は無い | 操作者の記録、run 207 のジョブサマリとログ |
| 2026-12-20 00:58〜01:18 頃 | #406（`pdfjs-dist` 6.3.289 → 6.5.438）のマージ（00:58）による自動のデプロイ（run 208。ビルド元 `34eaf68`）の後の確認。手動で行ったのは、読み取り（Pod の状態と conditions、Deployment の readiness probe の設定、本番のコンテナの中の `pdfjs-dist` と `@napi-rs/canvas` の版、`pdfjs-dist` の `legacy/build/pdf.mjs` から解決した `@napi-rs/canvas` の実体、`memory.max`・`memory.events`・`memory.peak` の `kubectl exec`、コンテナのログの描画の警告の件数、Failed の Pod の一覧、Warning のイベントの一覧、確認用の Pod の残り）と、01:09:43〜01:11:18 に本番の画面から流した合成の入力のクロップ 84 件（ADR-6 の条件 9 と同じ手順。入力は、#406 のマージの前のメモリの比較（#422、run 50502676032）の artifact の F0〜F3）と、01:16 頃の本番の画面からの通常のスモーク（クロップ・解析）である。稼働中の Pod は `chumon-hub-865bf4d7f8-tdhtc` の 1 つ（開始は 2026-12-19T16:01:30Z、再起動 0）で、imageID は `sha256:a2f46f05080834b01d70fe9ada3b540dadc734e8185efb71e0cc997a03665c82` だった。run 208 が push した digest と同じだった（[`deploy.yml`](../../.github/workflows/deploy.yml) のステップ 3 は記録だけなので、owner が比べた）。コンテナの中の `pdfjs-dist` は 6.5.438、`@napi-rs/canvas` は 1.2.1 で、`pdfjs-dist` から解決した `@napi-rs/canvas` の realpath はアプリ側と同じだった。`memory.max` は 536870912（512MiB）だった。合成の入力の 84 要求はすべて出力の検査に合格し、`memory.peak` は負荷の前の約 75.01MiB（78655488 バイト）から直後の約 365.59MiB（383348736 バイト）になり、435MiB 以下だった。その後のスモークは正常で、`memory.peak` は変わらなかった。前後で Pod の UID とコンテナ ID は同じで、`memory.events` は前後とも全項目 0（low・high・max・oom・oom_kill・oom_group_kill・sock_throttled）、再起動 0、描画の警告 0 だった。Ready の lastTransitionTime は 2026-12-19T16:01:36Z のままで、Warning のイベントは無かった（readiness probe の失敗も無い）。Failed の Pod は無く、確認用の Pod は残っていなかった。Deployment・Service・Secret への手動の変更、再起動、Pod の削除は無い | 操作者の記録、run 208 のジョブサマリとログ |
| 2026-12-20 02:00〜02:14 頃 | #420（npm-minor の 12 件。`jose` 6.2.12 → 6.3.1、`file-type` 22.1.1 → 22.3.0、radix・`react-hook-form`・`lucide-react` など）のマージ（02:00）による自動のデプロイ（run 209。ビルド元 `54d098e`）の後の確認。マージの前に、現在の main（`78cce34`）に #420 を重ねた tree で CI を通した（#423、run 50513454641。`54d098e` の tree はこれと同じ）。手動で行ったのは、読み取り（Pod の状態と conditions、本番のコンテナの中のサーバーのバンドルの文字列の検索と `memory.max`・`memory.events`・`memory.peak` の `kubectl exec`、コンテナのログの認証の失敗と描画の警告の件数、Failed の Pod の一覧、Warning のイベントの一覧、確認用の Pod の残り）と、02:12 頃からの本番の画面からの確認（シークレットウィンドウでの Access のログイン、仮注文のクロップ・解析・プレビューと確認・修正のシート、本注文の見積書の判定・解析・明細の行の追加と削除・金額の再計算・日付の Popover・出力）である。稼働中の Pod は `chumon-hub-559457d945-fxxcq` の 1 つ（開始は 2026-12-19T17:03:23Z、再起動 0）で、imageID は `sha256:7faa4bdef1a4a1a666c4d3420c8ea19daca70b78a7b6dace818859e5df5d3bd2` だった。run 209 が push した digest と同じだった（[`deploy.yml`](../../.github/workflows/deploy.yml) のステップ 3 は記録だけなので、owner が比べた）。`jose` と `file-type` はサーバーのバンドルに含まれ、`/app/node_modules` には無い（`serverExternalPackages` は `pdfjs-dist` と `@napi-rs/canvas` だけ）。そのため `/app/.next/server` の中の文字列で確かめた。`jose/v6.3.1`（jose が JWKS の取得に使う User-Agent）は 1 ファイルにあり、`jose/v6.2.12` は無かった。`file-type` の 22.1.1 に無く 22.3.0 にある文字列（`maxBufferSize must be a positive safe integer or Infinity`）は 1 ファイルにあった。`memory.max` は 536870912（512MiB）だった。`memory.peak` は画面からの確認の前の約 71.33MiB（74797056 バイト）から後の約 187.83MiB（196952064 バイト）になり、435MiB 以下だった。クロップの描画の依存（`pdfjs-dist`・`@napi-rs/canvas`）は変えていないので、合成の入力のクロップは流していない。画面からの確認はすべて正常だった。前後で Pod の名前は同じで、`memory.events` は前後とも全項目 0（low・high・max・oom・oom_kill・oom_group_kill・sock_throttled）、再起動 0、認証の失敗のログ 0、描画の警告 0 だった。Ready の lastTransitionTime は 2026-12-19T17:03:30Z のままで、Warning のイベントは前後とも無かった（readiness probe の失敗も無い）。画面からの確認の前の時点で、Failed の Pod は無く、確認用の Pod は残っていなかった。Deployment・Service・Secret への手動の変更、再起動、Pod の削除は無い | 操作者の記録、run 209 のジョブサマリ |
| 2026-12-20 10:05〜10:13 頃 | #396（`zod` 4.6.5 → 4.6.7）のマージ（03:07）による自動のデプロイ（run 210。ビルド元 `64f5feb`）の後の確認。#396 は `@dependabot recreate` で作り直された head `c5d6cb0`（基点 `6bcdef4`）で CI を通した（run 50519643997）。`64f5feb` の tree はこれと同じ。変更は `package.json` と `pnpm-lock.yaml` だけで、`lib/ai/response-json-schema.test.ts` のスナップショットは変わらなかった。[dependabot-automerge.md](dependabot-automerge.md) の規定（スナップショットが red になったときに C1 を測定する）に従い、C1 の再測定と §3.2 の before の取り直しは行っていない。なお、この範囲の実行時の変更（4.6.6 で加わった、配列・Map・Set のサイズの上限を要素の検証より先に判定する処理）は、この app のスキーマにサイズの上限が無いので効かない。手動で行ったのは、読み取り（Pod の状態と conditions、本番のコンテナの中のサーバーのバンドルの文字列の検索と `memory.max`・`memory.events`・`memory.peak` の `kubectl exec`、コンテナのログの認証の失敗と描画の警告の件数、Failed の Pod の一覧、Warning のイベントの一覧、確認用の Pod の残り）と、10:09 頃からの本番の画面からの確認（シークレットウィンドウでの Access のログイン、仮注文のクロップ・解析、確認・修正のシートで品名を空にした確定、品名を戻した確定、本注文の見積書の判定・解析・出力）である。品名を空にした確定では、シートが閉じず、表も変わらず、品名の欄にフォーカスが移った（このシートは検証のエラーの文言を表示しない作り）。品名を戻した確定では、シートが閉じて表に反映された。稼働中の Pod は `chumon-hub-658b8768d9-dj4tk` の 1 つ（開始は 2026-12-19T18:10:34Z、再起動 0）で、imageID は `sha256:04a4dfeb85d327406888e05dc622ab22341b2283b733fa10e3b3beac201c52cd` だった。run 210 が push した digest と同じだった（[`deploy.yml`](../../.github/workflows/deploy.yml) のステップ 3 は記録だけなので、owner が比べた）。補助の確認として、`/app/.next/server` の中を検索し、`zod` 4.6.6 で加わったサイズの上限の判定の正規表現が 2 ファイルにあった。`memory.max` は 536870912（512MiB）だった。`memory.peak` は画面からの確認の前（デプロイから約 7 時間後）の約 101.54MiB（106471424 バイト）から後の約 217.71MiB（228282368 バイト）になり、435MiB 以下だった。画面からの確認の前の値は、デプロイからの経過時間が #420 の記録（デプロイの直後）と違うので、#420 の値とは単純に比べられない。クロップの描画の依存は変えていないので、合成の入力のクロップは流していない。画面からの確認はすべて正常だった。前後で Pod の名前は同じで、`memory.events` は前後とも全項目 0（low・high・max・oom・oom_kill・oom_group_kill・sock_throttled）、再起動 0、認証の失敗のログ 0、描画の警告 0 だった。Ready の lastTransitionTime は 2026-12-19T18:10:40Z のままだった。Warning のイベント、Failed の Pod、確認用の Pod は前後とも無かった。Deployment・Service・Secret への手動の変更、再起動、Pod の削除は無い | 操作者の記録、run 210 のジョブサマリ |

未確認: 2026-09-19 より前に、`API_SECRET` がアプリにどう渡っていたか。アプリは `API_SECRET` が無いとトークンの暗号化で失敗する作り（`lib/crypto.ts`）。現在は Secret 経由で渡っていることを確認済み。

## 本番にだけある項目

repo のマニフェストに無く本番にだけある項目は、2026-10-10 の時点ですべて次のどちらかで、人が足した設定は無かった。

- API の既定値: `revisionHistoryLimit`、`terminationGracePeriodSeconds`、`dnsPolicy`、`restartPolicy`、`schedulerName`、`securityContext`、probe の `scheme` と `successThreshold`、ポートの `protocol`、`terminationMessagePath` と `terminationMessagePolicy`、cloudflared の `imagePullPolicy`・`strategy`・`progressDeadlineSeconds`、Service の `clusterIP`・`ipFamilies`・`ipFamilyPolicy`・`sessionAffinity`・`internalTrafficPolicy`・`type`
- 自動で付く値: `deployment.kubernetes.io/revision` 注釈、`kubectl rollout restart` が付ける `restartedAt` 注釈、last-applied 注釈

2026-11-15 以降は、デプロイの間だけ、[`deploy.yml`](../../.github/workflows/deploy.yml) が作る確認用の Pod（`default` namespace の `chumon-hub-pull-check`。ラベルは `app.kubernetes.io/name: chumon-hub-pull-check`）がある（[`branch-and-deploy.md`](branch-and-deploy.md) §2.1）。restart の前に削除される。デプロイが動いていないのに残っている場合は、後片付けが届かなかったものである（run の中断や API の障害では、Pending や Running のまま残ることもある）。通常の `:latest` の参照を確認できた run は、ディスクのガードの前に、残った Pod の削除を試みる。Deployment が digest に固定されている間など、そこまで進まない run は、自動では削除しない。手動で削除してもよい。`app: chumon-hub` のラベルを持たないので、Service の転送先と、照合スクリプトの Pod の選択（`-l app=chumon-hub`）には入らない。

## 確認の範囲

### 照合スクリプトの対象と対象外

- 対象: `default` namespace の Deployment（chumon-hub・cloudflared）と Service（chumon-hub-service）、その2つの Deployment が所有する ReplicaSet、repo のマニフェストが参照する Secret（キー名・型・管理情報だけ）、稼働中の Pod のイメージ digest。
- 対象外（名前の一覧だけ取得した）: 上記以外のリソースと、他の namespace のリソースの中身。CRD は名前だけ。
- 対象外: ノードの k3s 設定（[k3s-node-config.md](k3s-node-config.md) で扱う）。Cloudflare 側の設定。

### 別途確認した項目（2026-10-10）

本番では k3s 同梱の Traefik と `svclb-traefik`（ノードの 80/443 で待ち受ける）が動いているが、chumon-hub への経路には使っていない（入口は Cloudflare Tunnel から Service へ）。Traefik を通る迂回路が無いことを、次のとおり確かめた。

- Ingress、IngressRoute（HTTP・TCP・UDP）、Gateway、HTTPRoute、GRPCRoute は 0 件（`kubectl get` の名前の一覧）。
- Traefik の起動引数のうち provider の指定は `kubernetescrd` と `kubernetesingress` だけで、Gateway API の provider は有効になっていない。
- Lightsail のファイアウォールで、80/443 は IPv4・IPv6 とも閉じている（owner がコンソールで確認）。

Cloudflare 側の設定（owner がダッシュボードで確認）:

- Tunnel の公開アプリケーションルートは1件で、パスは全体（`*`）、Service URL は `http://chumon-hub-service:80`。Service 名とポート番号で指しており、ポート名には依存しない。どのルートにも当たらない要求は 404 を返す（キャッチオールルール）。
- Access のアプリケーションの宛先は、この公開ホスト名の全体（パスの指定なし）。

Service のポート名の是正の後に、Cloudflare Tunnel と Access を経由したログインと解析が動くことを確認した（owner による動作確認）。

Traefik を止めるかどうか（メモリの節約）は k3s の構成変更になるため、本書では扱わない。

### 未確認

- Cloudflare Access のポリシーの内容と、同じ公開ホスト名にパスを指定した別のアプリケーション（Bypass のポリシーを含む）が無いこと。パスを指定したアプリケーションは、ホスト全体のアプリケーションより優先される。`/healthz` はアプリ側では認証なしのため、パス単位の除外があると公開される（[k3s-node-config.md](k3s-node-config.md) の「適用後の検証」）。
- 操作の履歴（監査ログが無い）。経緯の記録の「未確認」も参照。
