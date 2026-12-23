# Cloud Run STG の構成と適用手順

GCP に対する手順は未実行。実行して確かめたコマンドは `docs/ops/cloud-run-stg.md` §4 に追記する。

**`NG:` が出たら、その先へ進まない。** コマンドが失敗したときや期待結果を確認できないときも止まる。`<...>` は実行前に置き換える。作業者は owner に限る。

[設計と決定理由](../docs/ops/cloud-run-stg.md)を確認し、[§4 の 1〜7](../docs/ops/cloud-run-stg.md#4-owner-の準備)を済ませてから始める。適用順は 8a（foundation）→ 8b（値の登録、非公開時のみ registry）→ 8c（service）。各 root の適用には下記 2 の手順を使う。

Dev Container での gcloud は、転送されている開発用の 1Password トークンを渡さないため、[ops.sh](stg/ops.sh) の `_stg_gcloud` で実行する。シェル全体で `OP_SERVICE_ACCOUNT_TOKEN` を unset しない。`stg_read_token` が開発用トークンとの取り違えを検出できなくなる。Cloud Shell には `ops.sh` が無いので、普通の `gcloud` を使う。

## 0. シェルの準備

新しいシェルごとに、Dev Container の repo 直下で bash を使う。`PROJECT_NUMBER` は owner が控えた値を手で入れる。gcloud の出力から設定しない（照合の意味が無くなるため）。

```bash
umask 077
export PROJECT_ID="<STG のプロジェクト ID>"
export PROJECT_NUMBER="<控えたプロジェクト番号>"
source infra/stg/ops.sh
```

前者は gcloud 用、後者は Terraform が使う ADC 用のログインで、認証情報は別々に保存される。ログイン中は `pnpm install` や出所の分からないスクリプトを実行しない。

```bash
_stg_gcloud auth login --no-launch-browser
```

```bash
_stg_gcloud auth application-default login --no-launch-browser
```

```bash
stg_check_project && echo OK
```

両方のログインが成功し、照合で `OK` が出たときだけ進む。

## 1. state バケット（最初の 1 回だけ）

0 の照合後、初回の foundation 適用前に行う。`stg_bootstrap` は、プロジェクトの照合 → API の有効化 → バケットの作成 → 所有プロジェクトの照合 → バージョニングの順に行い、失敗したらそこで止まる。

```bash
stg_bootstrap && echo OK
```

`OK` を確認してから、設定と権限を確認する。

```bash
_stg_gcloud storage buckets describe "gs://${PROJECT_ID}-tfstate" --raw --format='json(name,projectNumber,location,iamConfiguration,versioning)'
_stg_gcloud storage buckets get-iam-policy "gs://${PROJECT_ID}-tfstate"
```

東京リージョン、公開アクセスの防止、統一的なアクセス制御、バージョニングが有効で、想定外の主体がいないこと。同名のバケットが既にあった場合は使わずに止まる。自分が作った直後の失敗と確かめられる場合だけ、`stg_check_bucket && _stg_gcloud storage buckets update "gs://${PROJECT_ID}-tfstate" --versioning` で続きを行う。

## 2. 各 root 共通の適用

0 と 1 を済ませ、下記 3〜5 の該当段階の前提を満たしてから、対象の root のディレクトリへ移動し、1 ブロックずつ実行する。`terraform.tfvars.example` を参考に `terraform.tfvars` を各 root に置く（Git の対象外）。Secret の値、`project_id`、`project_number` は書かない。

```bash
stg_init
```

表示されるリソースは、初回は空、2 回目以降は期待するものがあること。

```bash
stg_plan
```

対象の root とプロジェクト、作成・変更・削除・置き換え、IAM、Secret の参照を読む。想定外があれば `stg_discard_plan` を実行して止まる。**保存した plan の適用では、Terraform は確認を求めない**。`stg_apply` は直前の `stg_plan` の結果だけを使い、プロジェクト ID の入力を求め、適用の直前にプロジェクト・state バケットの所有者・workspace を照合し直し、終わったら plan を消す。

```bash
stg_apply
```

```bash
stg_verify; echo "exit=$?"
```

`exit=0`（差分なし）になるまで次の段階へ進まない。1 はエラー、2 は差分あり。`-target`・`-lock=false`・`-auto-approve` は使わない。plan の内容をチャットや PR に貼らない。

## 3. 8a: foundation

GitHub の画面で確認した `ghcr_visibility` を指定し、[foundation](stg/foundation/) で 2 を行う。`private` から `public` への変更で PAT の削除が計画されると、削除保護で止まる。保護は解除しない。

- 適用前に `_stg_gcloud logging buckets describe _Default --location=global --project="$PROJECT_ID"` が成功すること。失敗したら止まる。
- 適用後、`_stg_gcloud run services list --project="$PROJECT_ID"` が空であること。実行用・呼び出し用 SA と Secret の ID を出力で確認する。
- API の有効化直後の失敗は、少し待って `stg_plan` からやり直す。

## 4. 8b: Secret の値

8a の完了後、新しいシェルで 0 を行う。

**値を登録する前に、誰が読めるかを確かめる。** 直接の付与は Secret ごとに `_stg_gcloud secrets get-iam-policy <名前> --project="$PROJECT_ID"` で、プロジェクトと上位（フォルダ・組織）の付与は `_stg_gcloud projects get-ancestors-iam-policy "$PROJECT_ID" --include-deny` で見る。上位の付与は Secret に継承されるため、Secret 単体のポリシーだけでは、実際に読める主体は分からない。

- 直接の付与は、アプリの 4 件が実行用 SA だけであること。`GHCR_READ_PAT`（非公開の場合）は、registry の適用前なので付与が無いこと。
- 上位の付与で値を読めるのは、`secretmanager.versions.access` を含むロール（`roles/owner`、`roles/secretmanager.admin`、`roles/secretmanager.secretAccessor`、この権限を含むカスタムロールなど）を持つ主体である。承認した管理者だけであること。
- 実行用 SA と呼び出し用 SA に、プロジェクト以上の階層のロールが無いこと。
- 条件付きの付与や拒否ポリシーがあれば、内容を読んで判断する。
- 想定外の主体がいる場合と、権限不足などで確かめられない場合は、値を登録せずに止まる。

トークンは STG の vault だけを読めるものを入れる。登録する値は、末尾に改行の無い 1 行だけにする（`stg_add_secret` は末尾の改行を取り除く）。`OP_CONNECT_HOST` か `OP_CONNECT_TOKEN` が設定されていると、`op` がそちらを優先するため、登録は拒否される。値は表示も再取得もしない。失敗したら自動で再実行せず、版の一覧を見て原因を確かめる。

```bash
stg_read_token
```

```bash
stg_add_secret GOOGLE_API_KEY "op://<STG の vault>/<項目>/<フィールド>" &&
  stg_add_secret API_SECRET "op://<STG の vault>/<項目>/<フィールド>" &&
  stg_add_secret CLOUDFLARE_TEAM_DOMAIN "op://<STG の vault>/<項目>/<フィールド>" &&
  stg_add_secret CLOUDFLARE_AUDIENCE "op://<STG の vault>/<項目>/<フィールド>" &&
  echo "4 件とも登録した"
```

```bash
_stg_gcloud secrets versions list <名前> --project="$PROJECT_ID"
_stg_gcloud secrets versions describe <版> --secret=<名前> --project="$PROJECT_ID" --format='value(name,state)'
_stg_gcloud secrets get-iam-policy <名前> --project="$PROJECT_ID"
```

4 件とも、版が `ENABLED` で、直接の付与が実行用 SA だけであること。上位から継承される権限は、登録前の確認で判断する。8c 用に版番号を控える。終わったらシェルを閉じる。

### GHCR が非公開の場合だけ

owner が GitHub の画面で非公開と確かめた場合だけ行う。PAT の Secret があることを非公開の根拠にしない。新しいシェルで 0 と `stg_read_token` を行い、`stg_add_secret GHCR_READ_PAT "op://..."` で PAT を登録する。版を確認し、シェルを閉じる。Cloud Shell で次を実行してから registry を適用する。

```bash
gcloud beta services identity create --service=artifactregistry.googleapis.com --project="<STG のプロジェクト ID>"
```

サービスエージェントを確認し、Dev Container で 0 を行う。`ghcr_username` と `ghcr_pat_version` を指定し、[registry](stg/registry/) で 2 を行う。`GHCR_READ_PAT` への直接の付与が Artifact Registry のサービスエージェントだけで、上流の検証に成功すること。想定外の付与や取得失敗があれば止まる。

PAT の更新は、新しい版を登録し、`ghcr_pat_version` を上げて適用する。置き換えが計画されたら止まる。まだ取得していないイメージの取得で確かめてから、旧版を無効にする。無効にした版にも料金がかかる。

## 5. 8c: service

8b が完了し、4 件の版番号と GHCR の公開設定を確認できていること。

- 基準の digest は [docs/ops/cloud-run-stg.md §5.1](../docs/ops/cloud-run-stg.md#51-測るイメージ) の手順で、その時点で決める。過去の run の digest を既定値にしない。
- digest の照合は、Docker Desktop と Buildx が使えるホスト側で行う。Dev Container には Docker が無く、ソケットのマウントや追加の導入もしない。`docker buildx imagetools inspect <image>@<digest>` で、index に `linux/amd64` があることと、その manifest の digest を記録する。
- GHCR が非公開の場合は、GHCR と Artifact Registry の両方で照合し、一致を確かめる。ホストの Docker に、それぞれを読み取れる認証が要る（Dev Container での gcloud のログインは、ホストの Docker には効かない）。認証情報をコマンドラインやチャットに書かない。
- 照合できなければ、service を適用しない。

照合できたら `ghcr_visibility`、`image_digest`、`secret_versions` を指定し、[service](stg/service/) で 2 を行う。`image_matches_input` の警告だけでは適用は止まらない。警告があれば先へ進まず、入力と設定を再確認する。適用後は出力の URL、Ready revision、設定上の image を次と照合する。

```bash
_stg_gcloud run services describe chumon-hub --region=asia-northeast1 --project="$PROJECT_ID" --format='yaml(status.conditions,status.latestCreatedRevisionName,status.latestReadyRevisionName,status.traffic,status.url)'
_stg_gcloud run services describe chumon-hub --region=asia-northeast1 --project="$PROJECT_ID" --format=export
_stg_gcloud run revisions describe <revision> --region=asia-northeast1 --project="$PROJECT_ID" --format='value(status.imageDigest)'
_stg_gcloud run services get-iam-policy chumon-hub --region=asia-northeast1 --project="$PROJECT_ID"
_stg_gcloud projects get-ancestors-iam-policy "$PROJECT_ID" --include-deny
curl -sS -o /dev/null -w '%{http_code}\n' "<サービスの URL>/"
```

- Ready で、`latestCreatedRevisionName` と `latestReadyRevisionName` が同じであること。`export` 形式には状態が含まれない。`export` の原本は repo の外に置く。
- revision 単位の最大数が、サービス単位の上限より小さくなっていないこと。Secret の参照先と版も確認する。
- revision の digest が index と違うときは、記録した amd64 の manifest と一致すること。対応を示せなければ測定を始めない。
- 直接の付与が呼び出し用 SA だけであること。継承した権限は別に記録する。`allUsers`・`allAuthenticatedUsers`・想定外の主体があれば止まる。Terraform は追加した付与だけを管理し、他人が足した権限を検出しない。
- トークンなしの要求が拒否されること。`/healthz` は Cloud Run の予約パスの可能性があるため使わない。
- `/mnt/tmp` への書き込みは、起動の成功だけでは確かめられない。入口の PR の後に合成入力で確かめるまで未検証とする。

## 6. 作成後の image の更新

8c の作成後、新しい digest を 5 と同じ方法で確認する。`stg_check_project && _stg_gcloud run services update chumon-hub --image=<image>@<digest> --region=asia-northeast1 --project="$PROJECT_ID"` を実行し、digest を照合して `image_digest` も同じ値にする。直後の plan に image 以外の差分が出たら記録して報告し、`ignore_changes` は広げない。

## 7. 停止・復旧

- 緊急停止: `stg_check_project && _stg_gcloud run services update chumon-hub --scaling=0 --region=asia-northeast1 --project="$PROJECT_ID"`。処理中の要求は完了する。タグ付きの revision は止まらない。戻すときは `--scaling=auto`。その間は plan に差分が出る。復旧後は 5 の状態と差分なしを確認する。
- 適用の途中で失敗したら、`stg_plan` からやり直す。原因が不明なまま適用しない。
- state の復元は、現在の state を保全し、旧世代と実リソースを照合してから、別途承認を得て行う。`force-unlock` は、残ったロックが自分のもので、他に実行が無いと確かめてから使う。
- foundation は destroy しない。保護の解除と再作成は別の PR にし、digest を [§5.1](../docs/ops/cloud-run-stg.md#51-測るイメージ) で照合し直す。Git の revert では GCP のリソースは戻らない。

## 8. 終了

作業終了時は 0 のシェルで `_stg_gcloud auth application-default revoke` と `_stg_gcloud auth revoke` を実行する。両方の取り消し成功を確認する。失敗した場合は認証情報が残っているものとして、原因を確認するまで別の作業を始めない。
