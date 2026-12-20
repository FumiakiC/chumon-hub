# STG（Cloud Run）の構築

## 目的と位置づけ

移行エポックの順序 1（STG の構築と試行）で、STG を立てる前に決めること、owner の準備、試行の間のイメージの扱い、作業の分け方の正。2026-12-20 に設計した。

次の事項は、それぞれの文書が正で、本書には写さない。

| 事項 | 正 |
|---|---|
| STG を置く場所と前提（別の GCP プロジェクト、最小インスタンス数 0、Access の背後、本番の図面を流さない） | 計画書「決定事項と未決事項」の「STG 環境」 |
| 移行の順序、切り替えの前に入れる保護、切り替えの条件、STG のスモークの範囲、Gemini の API キー | 計画書 基本設計 §4「移行エポック詳細計画」 |
| 入口の候補、受け入れの基準 | [ADR-1](../architecture/ADR-1-runtime.md) |
| デプロイの流れ（digest の昇格、本番の権限の分離、切り戻し）と、導入時に決めること | [`branch-and-deploy.md`](branch-and-deploy.md) §3・§4 |
| 秘匿の管理上の正と実行時の供給元 | 計画書「決定事項と未決事項」の「本番の秘匿（管理上の正と実行時の供給元）」 |

本書の対象は STG である。本番の Cloud Run の構成（順序 5）は、試行の結果を受けて別に決める。試行で決めた値と結果は、決めた時点で本書と ADR-1 に記録する。

## 1. 構築の前に決めたこと

料金と仕様は 2026-12-20 に公式文書で確かめた（§7）。変わりうるので、費用の判定に使うときは測定の日に確かめ直す（ADR-1 の「費用」）。

| 項目 | 候補 | 採る案と理由 |
|---|---|---|
| リージョン | 東京（asia-northeast1）／大阪（asia-northeast2）／米国 | **東京**。利用者は国内で、東京は Cloud Run の Tier 1 の料金である。本番も同じリージョンにする（STG で測った初回応答を本番に当てはめるため）。Gemini API の呼び出し先は、リージョンの選択に依存しない |
| 構成を管理する道具（GCP） | Terraform ／ gcloud とサービスの YAML（`gcloud run services replace`）とスクリプト ／ Pulumi | **Terraform**。切り替えの条件 9 は、サービスの設定に加えて IAM・Secret の参照も対象にしている。YAML が表せるのはサービスの設定までで、IAM は手続きのスクリプトになり、乖離を検出できない。Terraform は `plan` の差分で、手動の変更を検出できる（k3s の乖離の再発を防ぐ）。Pulumi は依存が増え、利点が無い。置き場所は repo の `infra/`。適用は owner が Dev Container から行い、当面 CI には任せない |
| Terraform が持たないもの | — | Secret の値（バージョンは owner が 1Password から手動で追加する。state に値を入れないため）と、稼働させるイメージの digest（デプロイの操作で決まる。Terraform は image の差分を無視する） |
| 入口 | ADR-1 の 2 候補 | **「Access → 認証プロキシ → IAM 認証必須の Cloud Run」を先に実証する**（§3）。ロードバランサーの候補は、固定費だけで費用の基準を超える（ADR-1 の「入口」の 2026-12-20 の追記） |
| 構成を管理する道具（Cloudflare） | 手動と記録 ／ Terraform（Cloudflare のプロバイダー）／ wrangler | 実証の間は手動で作り、設定を記録する。採る構成が決まったら、認証プロキシのコードと設定を repo に置く。Access のアプリケーションと DNS をコードで管理する範囲は、入口の PR で決める（条件 9 は入口も対象） |
| イメージの取得元（試行） | GHCR を直接参照 ／ Artifact Registry のリモートリポジトリ（上流を GHCR にする）／ Artifact Registry へ push | GHCR のパッケージが公開なら **GHCR を digest で直接参照**する。非公開なら**リモートリポジトリ**を経由する。どちらも、`deploy.yml` がビルドして k3s で稼働しているのと同じ digest を、再ビルドせずに使える。Cloud Run はデプロイの時点でイメージを取り込むため、稼働中の revision はレジストリに依存しない。デプロイの経路で使う置き場所は、[`branch-and-deploy.md`](branch-and-deploy.md) §4 のとおり、経路を作るときに決める |
| 秘匿の注入 | Secret Manager を環境変数として参照 ／ ボリュームとして参照 ／ 1Password を起動時に参照 | **Secret Manager を環境変数として、数値のバージョンで参照する**（計画書の第一候補を、STG で確かめる）。対象は k3s の `chumon-hub-secret` と同じ 4 つ（`GOOGLE_API_KEY`・`API_SECRET`・`CLOUDFLARE_TEAM_DOMAIN`・`CLOUDFLARE_AUDIENCE`）。値はすべて STG 専用で、本番の値を使わない（`API_SECRET` を本番と一致させるのは、本番の Cloud Run と k3s の間だけ）。サービスは専用のサービスアカウントで動かし、この 4 つの Secret だけを読ませる |
| サービス名 | 本番と同じ名前 ／ `-stg` を付ける | **本番と同じ名前**（`chumon-hub`）。プロジェクトで区別し、構成の差を減らす。コマンドでは、サービス名・リージョン・プロジェクトを必ず明示する（[`branch-and-deploy.md`](branch-and-deploy.md) §3.3） |
| プロジェクト ID などの公開 | repo に書く ／ 書かない | **書く**（プロジェクト ID、サービスアカウントの名前、`run.app` の URL）。repo は public で、これらは秘匿ではない。入口の保護を、URL が知られていないことに頼らない。Access の team domain と AUD は、k3s と同じく Secret に置く |
| ログの保持 | 既定（`_Default` は 30 日）／ 延長 | **30 日を明示して設定する**。30 日までは保持の料金がかからず、取り込みはプロジェクトごとに月 50 GiB まで無料である。本番の保持期間・閲覧権限・通知先は、切り替えの条件 6 で決める |
| 費用の通知 | 通知だけの予算 ／ 支出の上限つきの予算（spend cap） | **通知だけの予算を、課金を有効にする日に作る**。対象は STG のプロジェクト、金額の目安は月 5 米ドル相当、通知は実績の 50%・90%・100% と予測の 100%。通知は支出の上限ではない。上限つきの予算は、Cloud Run が対象に入るかを確かめていない（§6）。Gemini の利用料は Gemini のプロジェクトに計上されるため、そちらの予算は別に確かめる |

Terraform を足す理由（新しい仕組みを足すときの確認）: 切り替えの条件 9 が求める要件で、k3s で実際に起きた乖離（[`k3s-live-state.md`](k3s-live-state.md)）を塞ぐ。Phase 5 で DB・ジョブ基盤・ストレージを足すときも同じ道具で管理する。増える負担は、Dev Container の道具（gcloud と Terraform）と、state の置き場所（STG のプロジェクトの、バージョニングを有効にしたバケット）である。

## 2. Cloud Run の設定で明示する項目

既定に任せず、すべて `infra/` に書く。値は試行で決める（計画書の「切り替えの前に入れる保護」）。下の「出発点」は試行を始める値で、決定ではない。

| 項目 | 出発点と、試行で確かめること |
|---|---|
| CPU とメモリ | k3s と同じ上限（1 vCPU・512Mi）で基準を取り、メモリを上げて比べる。判定は ADR-1 のピーク（75%・85%）。CPU とメモリの組み合わせの制約は、構成の PR で確かめる |
| 課金の方式 | リクエスト課金（要求の処理中と起動・終了時だけ課金）。起動時の CPU ブーストの有無も明示する |
| 実行環境の世代 | 明示する。世代でメモリと起動の特性が変わりうるため、測定の記録に残す |
| 最小インスタンス数 | 0（決定済み） |
| 最大インスタンス数（サービス単位） | 1 から始め、2 と比べる。1 なら、プロセスごとの上限（クロップの直列化など）が、そのまま全体の上限に近くなる。ただし厳密な上限ではない（計画書） |
| インスタンスあたりの同時実行数 | 明示する。受付制限（順序 3）と合わせて決める |
| リクエストのタイムアウト | アプリ側の期限（順序 3 で入れる）より長くする。前段の Cloudflare は、origin の応答を 125 秒待って 524 を返す（Enterprise 以外は変更できない）。認証プロキシの Worker を経由する要求にも当てはまるかは、確かめていない |
| 一時ファイル | サイズ上限つきのメモリ上のボリュームを置き、`TMPDIR` でそこを指す（`os.tmpdir()` は `TMPDIR` に従う）。上限に達した書き込みは失敗し、インスタンスは落ちない。上限はメモリを追加で確保するものではなく、書き込んだ分はコンテナのメモリを使う。コードを変えずに効くかを確かめる |
| 起動の確認（startup probe） | `/healthz` への HTTP。指定しない場合の既定は TCP で、ポートが開いただけで起動とみなす |
| 生存の確認（liveness probe） | **試行の間は設定しない**。失敗が続くとコンテナは SIGKILL で止められ、処理中の要求は 503 になる。クロップがイベントループを占有する時間を試行で測ってから、設定するかと値を決める（計画書の「ヘルスチェック」） |
| ingress と IAM | ingress は `all`、呼び出しの権限は認証プロキシのサービスアカウントだけに与える（`allUsers` に与えない）。§3 |
| HTTP の版 | HTTP/1。要求の大きさの上限は 32 MiB で、アプリの上限（本文 26 MB）より大きい。32 MiB を超える要求は、アプリに届く前に拒否される。そのときの応答は、ADR-1 の「前段で拒否された場合」として記録する |
| 環境変数と Secret の参照 | Secret は数値のバージョンで参照する。`CROP_MAX_IN_FLIGHT` など、アプリの上限を変える変数を置くなら、ここに書く |

## 3. 入口の実証

対象は「Access → 認証プロキシ → IAM 認証必須の Cloud Run」。

- **構成**: STG のホスト名を Cloudflare Access のアプリケーションで守り、そのホスト名に Cloudflare Workers の認証プロキシを置く。プロキシは、呼び出し専用のサービスアカウントで Google の ID トークンを得て、`X-Serverless-Authorization` に付けて `run.app` の URL へ転送する。Cloud Run は、ID トークンを持たない要求を、コンテナに届く前に IAM で拒否する。アプリは、今と同じく `Cf-Access-Jwt-Assertion` を検証する（二重の確認として残す）。
- **固定費**: Workers の無料プラン（1 日 10 万要求、要求あたりの CPU 時間 10 ms、要求の本文は Cloudflare のプランの上限で 100 MB）に収まれば、無い。
- **ID トークンの得方**（公式が挙げる、Google Cloud の外からの方法）: ① サービスアカウントの鍵で署名した JWT を、ID トークンに交換する ② Workload Identity Federation で得たトークンから、ID トークンを発行する。まず ① で経路を実証する。① は長期の鍵を Cloudflare に置くことになるため、鍵の権限を STG のサービスの呼び出しだけに限り、交換の手順を用意する。② で鍵を持たずに済むか（Access の JWT を、連携する ID として使えるか）は、確かめていない。本番で採る方法は、実証の後に決める。

確かめること（切り替えの条件 1 を、STG の範囲で）:

1. `run.app` の URL への直接の要求が、ID トークン無し・偽造した `Cf-Access-Jwt-Assertion` つきのどちらでも、コンテナに届かずに拒否される（応答のステータスと、アプリのログに記録が無いことを残す）。
2. STG のホスト名への、Access のセッションが無い要求が、Access で止まる。
3. 認証プロキシに、Access を通らずに届く経路が無い。Worker の `workers.dev` の URL とプレビューの URL を無効にするか、Access を Worker に付ける。
4. 同じホスト名に、パスを指定した別の Access の設定（Bypass を含む）が無い。
5. Worker を経由して、`Cf-Access-Jwt-Assertion` がアプリに届き、検証が通る。
6. 25 MiB と 26 MiB の境界のアップロードが、Worker を経由しても ADR-1 の「容量を超えた入力」のとおりに振る舞う（本文を溜めずに転送でき、CPU 時間の上限に収まる）。
7. 最も長い要求（一括の解析の 1 件）が、Worker と Cloudflare の期限で切れない。
8. ID トークンの期限切れと再取得、鍵の交換が、要求を失敗させない。
9. 入口を加えた初回応答が、ADR-1 の上限に収まる見込みがある（合否は順序 4 で判定する）。

STG の Access の JWT が本番で拒否されることは、本番の Cloud Run を立てるとき（順序 5）に確かめる。この候補で要件が成立しなければ、ADR-1 の再検討トリガ 1 に当たる。

## 4. owner の準備

owner だけができる作業。上から順に行う。1〜3 は GCP に触れずにでき、3 は結果しだいで STG のスモークの範囲が変わるため、早く済ませる。コマンドは、構成の PR で実行して確かめたものを本書に追記する（2026-12-20 の時点では、資格情報のある環境で実行していない）。

| 順 | 作業 | 確認の方法 |
|---|---|---|
| 1 | **1Password**: STG 専用の vault を作る。開発用・CI 用（`chumon-hub-ci`）・本番用の vault と分ける。Dev Container から読むための、読み取り専用のサービスアカウントを STG の vault に限って作る | そのサービスアカウントで、STG の vault の項目を読め、他の vault を読めない |
| 2 | **Cloudflare**: STG のホスト名を決める。Access のアプリケーション（self-hosted）を、そのホスト名で本番とは別に作る。ポリシーは owner だけを許可する。AUD と team domain を 1 の vault に入れる。**ホスト名に何かを向ける前に作る**（保護の無い時間を作らないため） | アプリケーションの AUD が本番と違う。同じホスト名に、パスを指定した別のアプリケーションと Bypass が無い。向け先を置いた後は、セッション無しの `curl -sI` が Access へのリダイレクトになる |
| 3 | **Gemini**: 既存の Gemini のプロジェクトに、STG 専用の API キーを作る（本番のキーとプロジェクトは触らない）。キーを 1 の vault に入れる。`API_SECRET` も STG 用に新しく生成して入れる（`openssl rand -hex 32`） | Dev Container で、このキーに差し替えて、`lib/ai/models.ts` の 3 つのモデルの呼び出しと、File API のアップロード・削除が通る（図面は `pnpm eval:drawing`、見積書側は [`dependabot-automerge.md`](dependabot-automerge.md) の「見積書側のスモーク」）。AI Studio で、モデルごとの枠（RPM・TPM・RPD）を記録する。結果を「資格情報は分離、クォータは共有」として本書に記録する。使えなければ、計画書の「Gemini の API キー」に従って見直す |
| 4 | **GCP の課金**: 使う請求先アカウントを決める（無料枠は、請求先アカウントの単位で、プロジェクトをまたいで集計される）。組織の有無と、サービスアカウントの鍵の作成を禁じるポリシーの有無を確かめる（§3 の ① に要る） | 請求先アカウントの ID と通貨を記録する。鍵を作れない場合は、§3 の ② を先に確かめる |
| 5 | **GCP のプロジェクト**: STG のプロジェクトを作り、請求先アカウントに結び付ける。プロジェクト ID は後から変えられない | プロジェクトの番号と ID を記録する。課金が有効になっている |
| 6 | **予算の通知**: 5 と同じ日に、STG のプロジェクトを対象にした予算を作る（§1） | 予算の一覧に、対象のプロジェクト・金額・しきい値・通知先が出る |
| 7 | **GHCR**: パッケージの公開の設定を確かめる | 公開か非公開かを記録する（§1 の「イメージの取得元」が決まる） |
| 8 | **構成の適用**（構成の PR の後）: Terraform を適用し、Secret のバージョンを 1 の vault から追加し、§5 の digest でデプロイする | `plan` に差分が無い。revision が参照する Secret のバージョンが数値である。revision のイメージの digest が、§5 の記録と一致する |
| 9 | **入口**（入口の PR の後）: 呼び出し用のサービスアカウントの鍵を作って 1 の vault と Worker の秘匿に入れ、Worker を STG のホスト名に置く | §3 の 1〜5 |

GitHub の environment と Workload Identity Federation の設定は、デプロイの経路を作るとき（[`branch-and-deploy.md`](branch-and-deploy.md) §3.4）に行う。試行の間のデプロイは、owner が手で行う。

## 5. 試行の間のイメージの扱い

### 5.1 測るイメージ

- 測るのは、`deploy.yml` が main からビルドしたイメージで、**digest で参照する**。`:latest` で参照しない。試行のためにビルドし直さない。runner の `GLIBC_TUNABLES` を持つイメージであること（計画書の順序 1 の申し送り ①）と、`@google/genai` が 2.24.0 であること（計画書「決定事項と未決事項」の「`@google/genai` の更新（移行期間中）」）を、測定の前に確かめる。
- **基準の digest** を 1 つ決める。試行を始める時点で、最後に成功した Build and Deploy の run の digest とし、その run のジョブサマリ（ビルドした SHA・digest）と、k3s で稼働中のイメージの記録（deploy ジョブのステップ 3）が一致することを確かめる。
- 設定を比べる一連の測定は、同じ digest で行う。イメージが変わったら、そのイメージに依存する比較は取り直す。試行は設定を調整するための測定なので、途中でイメージを変えてよいが、イメージと設定を同時に変えない。
- 受け入れの測定（順序 4）は、順序 3 の保護を入れた後の 1 つの digest で、全項目を測る（ADR-1 の「受け入れの基準の変更」の 2）。

### 5.2 測定の記録

測定ごとに、次を残す。置き場所は本書の「試行の記録」の節（最初の測定のときに作る）で、生のデータは repo の外に置く。機密を含む入力は使わない。

- 日時、目的、試験の入力（fixture の一覧とハッシュ）
- ビルドした SHA、イメージの digest（`deploy.yml` の出力と、revision が解決した値の両方）、ベースイメージの digest
- revision の名前と、サービスの設定の書き出し（`gcloud run services describe` の export 形式）
- 入口の構成、Secret のバージョン、Gemini のキーの区別（STG 用）
- 結果と、次に変える 1 点

### 5.3 試行の間の依存の更新

試行の開始から、受け入れの測定の終了までの扱い。依存の PR は、マージすると STG を経ずに本番（k3s）へデプロイされ、次にビルドされるイメージを変える。

- **Dependabot Auto Merge のワークフローを、GitHub の画面で無効にする**。repo のファイルを変えないので、デプロイは起動しない（`.github/dependabot.yml` を変えると、本番の再ビルドと再デプロイが起動する）。#399 の切り替えのときも、Auto Merge を止めて本番の更新を控えた（[ADR-6](../architecture/ADR-6-base-image-glibc.md)）。無効にする前に auto-merge が有効になっていた PR は、個別に解除する（[`dependabot-automerge.md`](dependabot-automerge.md) の「自動マージの条件を変えたときの切り替え」）。無効にした日と、戻す条件を本書に記録する。
- 依存の PR は、閉じずに置く。**セキュリティの修正で、本番の経路から到達しうるもの**だけを、個別に判断してマージする（1 件ずつ入れ、デプロイの後に本番の画面でクロップと解析を確かめる）。マージしたら基準の digest を決め直し、影響する測定を取り直す。
- 測った値に効く依存（ベースイメージ、`next`、`pdfjs-dist`、`@napi-rs/canvas`、`zod`）は、上の例外を除いて、試行の間は入れない。`@google/genai` は、k3s の撤去まで入れない（決定済み）。
- 置いた更新は、**順序 3 の保護を入れ終えた後、受け入れの測定の前**に、1 件ずつ入れる。その後は、受け入れの測定の終了まで入れない。
- **戻す条件**: デプロイの経路（STG への自動のデプロイとスモーク）ができ、依存の更新が STG を経るようになったら、ワークフローを有効に戻す（[`branch-and-deploy.md`](branch-and-deploy.md) §3.7）。

`infra/` の変更は、アプリのイメージの中身を変えない。それでも今の `deploy.yml` は再ビルドと本番の再デプロイを起動するため、`infra/` を足す前に、対象から外す（§6 の PR 2）。

## 6. 作業の分け方と、確かめていないこと

| PR | 種類 | 内容 | 本番（k3s）へのデプロイ |
|---|---|---|---|
| 1 | docs | 本書（設計） | 無い |
| 2 | ci | `deploy.yml` の `paths-ignore` と `.dockerignore` に `infra/**` を足す。`.devcontainer/**` も `paths-ignore` に足すかを、この PR で決める | **1 回**（`deploy.yml` の変更による）。デプロイの後に本番を確かめ、この run の digest を基準の候補にする |
| 3 | chore（構成のコード） | `infra/` に STG の構成（§1・§2）。Dev Container に gcloud と Terraform を足す | PR 2 のとおりに外れていれば、無い |
| 4 | feat（入口） | 認証プロキシのコードと設定、テスト（§3） | 無い |
| 5 | docs | 試行の結果、決めた値、入口の決定（本書と ADR-1） | 無い |
| 6 | ci | デプロイの経路（1 回のビルド → STG → スモーク → 承認 → 本番）。[`branch-and-deploy.md`](branch-and-deploy.md) §4 の項目を、この PR で決める | 有る |

順序 3 の保護（受付制限、期限、計測）は、通常の fix / feat の PR として別に進める。

確かめていないこと（2026-12-20。該当する PR で確かめる）:

- GHCR のパッケージが公開か（この設計の環境からは確かめられなかった）。
- IAM で拒否された要求の、応答のステータス（公式の ingress と認証のページは、ステータスを明記していない）。
- CPU とメモリの組み合わせの制約、実行環境の世代の既定、Secret Manager の料金と無料枠、通知のポリシーの料金。
- 支出の上限つきの予算（spend cap）が、Cloud Run を対象にできるか。
- Worker が `Cf-Access-Jwt-Assertion` を受け取れるか、25 MiB の本文を CPU 時間 10 ms の中で転送できるか、Cloudflare の 125 秒の期限が Worker の転送にも当てはまるか。
- Access の JWT を Workload Identity Federation の連携元にできるか。
- build-push の出力の digest（image index）と、Cloud Run の revision が記録する digest が、同じ形か。
- Secret の参照（数値のバージョン、起動時の解決）は、ADR-1 が 2026-10-11 に確かめた記述に依った。今回は確かめ直していない。

## 7. 根拠にした一次情報（2026-12-20 に確認）

- Google Cloud: [Cloud Run pricing](https://cloud.google.com/run/pricing)（東京は Tier 1。リクエスト課金の単価と無料枠、無料枠は請求先アカウントの単位、最小インスタンスではないアイドルのインスタンスと IAM で拒否された要求には課金されない）、[Cloud Run locations](https://docs.cloud.google.com/run/docs/locations)
- Google Cloud: [Cloud Load Balancing pricing](https://cloud.google.com/load-balancing/pricing)（転送ルールは、最初の 5 つまで 1 時間あたり 0.025 米ドル）
- Google Cloud: [Restrict network ingress](https://docs.cloud.google.com/run/docs/securing/ingress)（ingress の設定、既定の URL の無効化、IAM はどの経路にもかかる）
- Google Cloud: [Authenticating service-to-service](https://docs.cloud.google.com/run/docs/authenticating/service-to-service)（呼び出しの権限、`X-Serverless-Authorization`、Google Cloud の外から ID トークンを得る方法）
- Google Cloud: [Deploying container images](https://docs.cloud.google.com/run/docs/deploying)（使えるレジストリ。GHCR の公開のイメージは直接、非公開はリモートリポジトリ経由。デプロイの時点でイメージを取り込む。別のプロジェクトのイメージに要る権限）、[Create remote repositories](https://docs.cloud.google.com/artifact-registry/docs/repositories/remote-repo)（上流に GHCR を指定できる）、[Artifact Registry pricing](https://cloud.google.com/artifact-registry/pricing)（0.5 GB まで無料、同じロケーションの中の転送は無料）
- Google Cloud: [Cloud Run quotas and limits](https://docs.cloud.google.com/run/quotas)（HTTP/1 の要求は 32 MiB まで、タイムアウトは最大 60 分）
- Google Cloud: [Configure in-memory volume mounts](https://docs.cloud.google.com/run/docs/configuring/in-memory-volumes)（サイズ上限、上限に達した書き込みは失敗する、上限は追加の確保ではない）
- Google Cloud: [Configure container health checks](https://docs.cloud.google.com/run/docs/configuring/healthchecks)（startup probe の既定、liveness の失敗は SIGKILL と 503、probe の間は CPU が割り当てられて課金される）
- Google Cloud: [Google Cloud Observability pricing](https://cloud.google.com/stackdriver/pricing)（ログの取り込みはプロジェクトごとに月 50 GiB まで無料、30 日を超える保持に料金）
- Google Cloud: [Create, edit, or delete budgets and budget alerts](https://docs.cloud.google.com/billing/docs/how-to/budgets)、[Manage spend cap budgets](https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps)
- Cloudflare: [Workers の Limits](https://developers.cloudflare.com/workers/platform/limits/)、[Connection limits](https://developers.cloudflare.com/fundamentals/reference/connection-limits/)（Proxy Read Timeout は 125 秒）、[Workers と Cloudflare Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)（Access は Worker の実行の前に確かめる。Worker に付けると、`workers.dev` とプレビューも守る）、[workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)（無効にする方法）
