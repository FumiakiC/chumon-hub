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

料金と仕様の根拠は §7、未確認事項は §6 に記す。変わりうるので、費用の判定に使うときは測定の日に確かめ直す（ADR-1 の「費用」）。

| 項目 | 候補 | 採る案と理由 |
|---|---|---|
| リージョン | 東京（asia-northeast1）／大阪（asia-northeast2）／米国 | **東京**。利用者は国内で、東京は Cloud Run の Tier 1 の料金である。本番にも同じリージョンを推奨する（STG で測った初回応答を本番に当てはめるため）。Gemini API の呼び出し先は、リージョンの選択に依存しない |
| 構成を管理する道具（GCP） | Terraform ／ gcloud とサービスの YAML（`gcloud run services replace`）とスクリプト ／ Pulumi | **Terraform**。切り替えの条件 9 は、サービスの設定に加えて IAM・Secret の参照も対象にしている。YAML が表せるのはサービスの設定までで、IAM の実態との比較には別の処理を要する。Terraform は管理対象の属性の手動変更を `plan` の差分で検出できる（k3s の乖離の再発を防ぐ）。Pulumi は依存が増え、利点が無い。置き場所は repo の `infra/`。適用は owner が Dev Container から行い、当面 CI には任せない |
| Terraform が持たないもの | — | Secret の値（バージョンは owner が 1Password から手動で追加する。state に値を入れないため）と、作成後のイメージの更新。作成・再作成時は §5 の対象 digest を渡す。更新時だけ image の差分を無視するため、稼働中の digest は別に照合する |
| 入口 | ADR-1 の 2 候補 | **「Access → 認証プロキシ → IAM 認証必須の Cloud Run」を先に実証する**（§3）。ロードバランサーの候補は、固定費だけで費用の基準を超える（ADR-1 の「入口」の 2026-12-20 の追記） |
| 構成を管理する道具（Cloudflare） | 手動と記録 ／ Terraform（Cloudflare のプロバイダー）／ wrangler | 実証の間は手動で作り、設定を記録する。採る構成が決まったら、認証プロキシのコードと設定を repo に置く。入口の PR で Access のポリシー・ホスト名・DNS・経路を含めた管理方法と緊急変更を repo へ戻す手順を決める。手動の記録だけでは条件 9 を満たした扱いにしない |
| イメージの取得元（試行） | GHCR を直接参照 ／ Artifact Registry のリモートリポジトリ（上流を GHCR にする）／ Artifact Registry へ push | GHCR のパッケージが公開なら **GHCR を digest で直接参照**する。非公開なら**リモートリポジトリ**を経由する。どちらも、`deploy.yml` がビルドして k3s で稼働しているのと同じ digest を、再ビルドせずに使える。Cloud Run はデプロイの時点でイメージを取り込むため、稼働中の revision はレジストリに依存しない。デプロイの経路で使う置き場所は、[`branch-and-deploy.md`](branch-and-deploy.md) §4 のとおり、経路を作るときに決める |
| 秘匿の注入 | Secret Manager を環境変数として参照 ／ ボリュームとして参照 ／ 1Password を起動時に参照 | **Secret Manager を環境変数として、数値のバージョンで参照する**（計画書の第一候補を、STG で確かめる）。対象は k3s の `chumon-hub-secret` と同じ 4 つ（`GOOGLE_API_KEY`・`API_SECRET`・`CLOUDFLARE_TEAM_DOMAIN`・`CLOUDFLARE_AUDIENCE`）。保管先と参照は STG 専用にする。`GOOGLE_API_KEY`・`API_SECRET`・`CLOUDFLARE_AUDIENCE` は本番と異なる値にする。同じ Cloudflare One チームなら `CLOUDFLARE_TEAM_DOMAIN` の値は共通になる（`API_SECRET` を本番と一致させるのは、本番の Cloud Run と k3s の間だけ）。サービスは専用のサービスアカウントで動かし、この 4 つの Secret だけを読ませる |
| サービス名 | 本番と同じ名前 ／ `-stg` を付ける | **本番と同じ名前**（`chumon-hub`）。プロジェクトで区別し、構成の差を減らす。コマンドでは、サービス名・リージョン・プロジェクトを必ず明示する（[`branch-and-deploy.md`](branch-and-deploy.md) §3.3） |
| プロジェクト ID などの公開 | repo に書く ／ 書かない | **書く**（プロジェクト ID、サービスアカウントの名前、`run.app` の URL）。repo は public で、これらは秘匿ではない。入口の保護を、URL が知られていないことに頼らない。Access の team domain と AUD は、k3s と同じく Secret に置く |
| ログの保持 | 既定（`_Default` は 30 日）／ 延長 | **30 日を明示して設定する**。30 日までは保持の料金がかからず、取り込みはプロジェクトごとに月 50 GiB まで無料である。本番の保持期間・閲覧権限・通知先は、切り替えの条件 6 で決める |
| 費用の通知 | 通知だけの予算 ／ 支出の上限つきの予算（spend cap） | **通知だけの予算を、課金を有効にする日に作る**。対象は STG のプロジェクト、金額の目安は月 5 米ドル相当、通知は実績の 50%・90%・100% と予測の 100%。通知は支出の上限ではない。spend cap は Cloud Run にも使えるが、対象は単一プロジェクトの単一サービスで、適用の遅れによる超過分は課金される。Gemini の利用料は Gemini のプロジェクトに計上されるため、そちらの予算は別に確かめる |

Terraform を足す理由（新しい仕組みを足すときの確認）: 切り替えの条件 9 が求める要件で、k3s で実際に起きた乖離（[`k3s-live-state.md`](k3s-live-state.md)）を塞ぐ。Phase 5 で DB・ジョブ基盤・ストレージを足すときも同じ道具で管理する。増える負担は、Dev Container の道具（gcloud と Terraform）と、state の置き場所（STG のプロジェクトの、バージョニングを有効にしたバケット）である。

## 2. Cloud Run の設定で明示する項目

既定に任せず、すべて `infra/` に書く。値は試行で決める（計画書の「切り替えの前に入れる保護」）。下の「出発点」は試行を始める値で、決定ではない。

| 項目 | 出発点と、試行で確かめること |
|---|---|
| CPU とメモリ | k3s と同じ上限（1 vCPU・512Mi）で基準を取り、メモリを上げて比べる。1 vCPU では最大 4 GiB。標準のメモリ使用量と使用率は 60 秒ごとの標本で、短いピークを見逃しうる。試行の参考値と区別し、順序 3 でコンテナごとのピークの計測を整える。確認できなければ ADR-1 の容量の判定は保留する |
| 課金の方式 | リクエスト課金（要求の処理中と起動・終了時だけ課金）。起動時の CPU ブーストの有無も明示する |
| 実行環境の世代 | 既定は自動選択。第 1 世代と第 2 世代（512 MiB 以上）のどちらで測るかを明示する。世代でメモリと起動の特性が変わりうるため、測定の記録に残す |
| 最小インスタンス数 | 0（決定済み） |
| 最大インスタンス数（サービス単位） | 1 から始め、2 と比べる。1 なら、プロセスごとの上限（クロップの直列化など）が、そのまま全体の上限に近くなる。ただし厳密な上限ではない（計画書） |
| インスタンスあたりの同時実行数 | 試行では現行のクロップの受付枠に合わせた 2 と、単発解析 4 件の同時受付を想定した 4 を比較候補とする。受付制限（順序 3）と合わせて決める |
| リクエストのタイムアウト | アプリ側の期限（順序 3 で入れる）より長くする。前段の Cloudflare は、origin の応答を 125 秒待って 524 を返す（Enterprise 以外は変更できない）。認証プロキシの Worker を経由する要求にも当てはまるかは、確かめていない |
| 一時ファイル | サイズ上限つきのメモリ上のボリュームを置き、`TMPDIR` でそこを指す（`os.tmpdir()` は `TMPDIR` に従う）。ボリュームの上限を超える書き込みは失敗する。先にコンテナ全体のメモリが尽きれば、インスタンスの終了は防げない。上限はメモリを追加で確保するものではなく、書き込んだ分はコンテナのメモリを使う。コードを変えずに効くかを確かめる |
| 起動の確認（startup probe） | `/healthz` への HTTP。指定しない場合の既定は TCP で、ポートが開いただけで起動とみなす |
| 生存の確認（liveness probe） | **試行の間は設定しない**。失敗が続くとコンテナは SIGKILL で止められ、処理中の要求は 503 になる。クロップがイベントループを占有する時間を試行で測ってから、設定するかと値を決める（計画書の「ヘルスチェック」） |
| ingress と IAM | ingress は `all`、Invoker IAM チェックを有効にする。サービスへの呼び出し権限は認証プロキシ専用のサービスアカウントだけに付与し、公開の付与がないことと、上位から継承した管理者などの実効権限を確認する。§3 |
| HTTP の版 | HTTP/1。要求の大きさの上限は 32 MiB で、アプリの上限（本文 26 MiB）より大きい。32 MiB を超える要求は、アプリに届く前に拒否される。そのときの応答は、ADR-1 の「前段で拒否された場合」として記録する |
| 環境変数と Secret の参照 | Secret は数値のバージョンで参照する。`CROP_MAX_IN_FLIGHT` など、アプリの上限を変える変数を置くなら、ここに書く |

## 3. 入口の実証

対象は「Access → 認証プロキシ → IAM 認証必須の Cloud Run」。

- **構成**: STG のホスト名を Cloudflare Access のアプリケーションで守り、そのホスト名に Cloudflare Workers の認証プロキシを置く。プロキシは、呼び出し専用のサービスアカウントで Google の ID トークン（aud は STG のサービス URL）を得る。転送先の origin はその URL に固定し、受信した `X-Serverless-Authorization` を破棄し、取得した ID トークンを同ヘッダーに設定する。リダイレクトは自動追従せず、認証ヘッダーを他の宛先へ送らない。Cloud Run は、ID トークンを持たない要求を、コンテナに届く前に IAM で拒否する。アプリは、今と同じく `Cf-Access-Jwt-Assertion` を検証する（二重の確認として残す）。
- **固定費**: Workers の無料プラン（1 日 10 万要求、要求あたりの CPU 時間 10 ms、要求の本文は Cloudflare のプランの上限で 100 MB）に収まれば、無い。
- **ID トークンの得方**（公式が挙げる、Google Cloud の外からの方法）: ① サービスアカウントの鍵で署名した JWT を、ID トークンに交換する ② Workload Identity Federation で得たトークンから、ID トークンを発行する。鍵の作成が許される場合に、まず ① で経路を実証する（**owner 決定 2026-12-21**: 長期鍵の保管は、STG の実証に限って認める）。① は長期の鍵を Cloudflare に置くことになるため、専用サービスアカウントの権限を STG のサービスの呼び出しだけに限り、交換の手順を用意する。② で鍵を持たずに済むか（Access の JWT を、連携する ID として使えるか）は、確かめていない。本番で採る方法は、実証の後に決める。

確かめること（切り替えの条件 1 を、STG の範囲で）:

1. `run.app` の URL への直接の要求が、ID トークン無し・偽造した `Cf-Access-Jwt-Assertion` つきのどちらでも、コンテナに届かずに拒否される。同じパスへの正規経路の成功を対照とし、IAM の拒否応答と Cloud Run のリクエストログを突き合わせる。アプリのログが無いことだけでは判定しない。
2. STG のホスト名への、Access のセッションが無い要求が、Access で止まる。
3. 認証プロキシに、Access を通らずに届く経路が無い。初回公開前から `workers.dev` とプレビュー URL をともに無効にするか、Worker 全体を Access で保護し、各入口で拒否を確かめる。
4. 同じホスト名に、パスを指定した別の Access の設定（Bypass を含む）が無い。
5. Worker を経由して、`Cf-Access-Jwt-Assertion` がアプリに届き、検証が通る。IAM を通った場合も保護対象の API で Access の JWT の欠落・不正・別 AUD を拒否できることを、公開の迂回路を作らずに別途試す。
6. 25 MiB と 26 MiB の境界のアップロードが、Worker を経由しても ADR-1 の「容量を超えた入力」のとおりに振る舞う。本文を溜めずに転送し、CPU 時間も測る。Worker の `Content-Length` は本文の型から決まる。送信時とアプリ到達時の有無・値を照合し、既知長の正常な転送で早期の検査が失われていないことを確認する。欠落・不正のケースは別に記録する。
7. クロップ・一括解析の 1 件・見積書の分類と抽出について、通信を含め、どの段の期限が先に来るかを測る。125 秒を Worker 経由の保証値にしない。
8. ID トークンの期限切れと再取得、鍵の交換が、要求を失敗させない。
9. 入口を加えた初回応答が、ADR-1 の上限に収まる見込みがある（合否は順序 4 で判定する）。

STG の Access の JWT が本番で拒否されることは、本番の Cloud Run を立てるとき（順序 5）に確かめる。この実装が失敗したら他の認証プロキシや認証方法を検討し、費用と運用負担の範囲内で入口の要件を満たせない場合に ADR-1 の再検討トリガ 1 に従う。

## 4. owner の準備

owner だけができる作業。上から順に行う。1〜3 は STG の GCP プロジェクトを作る前にでき、3 は結果しだいで STG のスモークの範囲が変わるため、早く済ませる。コマンドは、構成の PR で実行して確かめたものを本書に追記する（2026-12-20 の時点では、資格情報のある環境で実行していない）。

| 順 | 作業 | 確認の方法 |
|---|---|---|
| 1 | **1Password**: STG 専用の vault を作る。開発用・CI 用（`chumon-hub-ci`）・本番用の vault と分ける。Dev Container から読むための、読み取り専用のサービスアカウントを STG の vault に限って作る | そのサービスアカウントで、STG の vault の項目を読め、他の vault を読めない |
| 2 | **Cloudflare**: STG のホスト名を決める。Access のアプリケーション（self-hosted）を、そのホスト名で本番とは別に作る。ポリシーは owner だけを許可する。AUD とチーム名を 1 の vault に入れる。`CLOUDFLARE_TEAM_DOMAIN` は `lib/auth-cloudflare.ts` が URL を組み立てるので、`https://` と `.cloudflareaccess.com` を除いた部分だけを設定する。**ホスト名に何かを向ける前に作る**（保護の無い時間を作らないため） | アプリケーションの AUD が本番と違う。同じホスト名に、パスを指定した別のアプリケーションと Bypass が無い。向け先を置いた後は、セッション無しの `curl -sI` が Access へのリダイレクトになる |
| 3 | **Gemini**: 既存の Gemini のプロジェクトに、STG 専用の API キーを作る（本番のキーとプロジェクトは作り直さない）。キーを 1 の vault に入れる。`API_SECRET` も STG 用に新しく生成して入れる（`openssl rand -hex 32`） | 先に AI Studio でモデル別の枠（RPM・TPM・RPD）と使用量を確認する。Dev Container で STG 用の参照だけを使い、機密を含まない合成入力で `lib/ai/models.ts` の 3 モデルを各 1 件試す。図面は C1 の合成ケース 1 件に限定し、見積書は分類から抽出まで行う。実際の応答モデルと試験用ファイルのアップロードの成否を確認する。疎通確認に引数なしの `pnpm eval:drawing`（既定で全段・全件）や、取引先の実データを使わない。削除失敗でも解析は成功しうる（`lib/ai/pipeline/upload.ts`）。試験用ファイルに対する削除 API の成功応答を別途確認する。キーの値やファイル名を残さず、成功時は「資格情報は分離、クォータは共有」と記録する。失敗時は計画書の「Gemini の API キー」に従う |
| 4 | **GCP の課金**: 使う請求先アカウントを決める（Cloud Run の無料枠は、請求先アカウントの単位で、プロジェクトをまたいで集計される）。組織の有無と、サービスアカウントの鍵の作成を禁じるポリシーの有無を確かめる（§3 の ① に要る） | 請求先アカウントの ID と通貨を記録する。鍵を作れない場合は、§3 の ② を先に確かめる |
| 5 | **GCP のプロジェクト**: STG のプロジェクトを作り、請求先アカウントに結び付ける。プロジェクト ID は後から変えられない | プロジェクトの番号と ID を記録する。課金が有効になっている |
| 6 | **予算の通知**: 5 と同じ日に、STG のプロジェクトを対象にした予算を作る（§1） | 予算の一覧に、対象のプロジェクト・金額・しきい値・通知先が出る |
| 7 | **GHCR**: パッケージの公開設定を確認する。非公開なら STG の上流認証用に読み取り専用の資格情報（PAT classic、`read:packages`）を別に用意し、1 の vault に格納する。期限と更新手順も決める | k3s の資格情報を流用しない。8b の完了後に、選んだ取得元から §5 の digest を取得できることを確認する |
| 8a | **初期構成**（構成の PR の後）: 非公開・バージョニング有効の state バケットを先に用意し、バックエンドを初期化する。必要な API、実行用と呼び出し用のサービスアカウント、Secret の入れ物、IAM を先に適用する | state のアクセス権を確認する。この段階では Cloud Run サービスを作らない |
| 8b | **値の登録**: owner が 1Password から Secret Manager に値を登録する。非公開 GHCR なら上流用 Secret は別に設け、Artifact Registry のサービスエージェントに読み取り権限を付けてリモートリポジトリを構成する | 実行用のアカウントが読むのはアプリの 4 件だけ。参照する各バージョンが有効で、数値で指定されている |
| 8c | **サービスの作成**: §5 の digest と 8b の参照で初回の revision を作る | Ready を確認し、公開されていないこと、Secret の参照、§5 のイメージの対応、再度の `plan` に意図しない差分がないことを確かめる |
| 9 | **入口**（入口の PR の後）: §3 の ① の場合だけ呼び出し用の鍵を作って 1 の vault と Worker の秘匿に入れる。① を採らない場合は ② の成立を先に確認し、どちらも成立しなければ公開しない。§3 の入口の保護を初回デプロイから有効にする | §3 の 1〜5 |

GitHub の environment と Workload Identity Federation の設定は、デプロイの経路を作るとき（[`branch-and-deploy.md`](branch-and-deploy.md) §3.4）に行う。試行の間のデプロイは、owner が手で行う。

共有クォータを使う負荷試験は、本番の利用がない時間帯に、当日の残枠と再試行を含む上限を確認してから行う。本番・STG のどちらかで Gemini の 429 を検知したら、新規送信と再試行を直ちに止める。監視と停止ができるまでは実 API の負荷試験を行わない（計画書の条件 4、ADR-1「Gemini」）。

## 5. 試行の間のイメージの扱い

### 5.1 測るイメージ

- 測るのは、`deploy.yml` が main からビルドしたイメージで、**digest で参照する**。`:latest` で参照しない。試行のためにビルドし直さない。runner の `GLIBC_TUNABLES` を持つイメージであること（計画書の順序 1 の申し送り ①）と、`@google/genai` が 2.24.0 であること（計画書「決定事項と未決事項」の「`@google/genai` の更新（移行期間中）」）を、測定の前に確かめる。
- **基準の digest** を 1 つ決める。試行を始める時点で、main でビルドとデプロイの両方が最後に成功した Build and Deploy の run の digest とし、その run のジョブサマリ（ビルドした SHA・digest）と、k3s で稼働中のイメージの記録（deploy ジョブのステップ 3）が一致することを確かめる。run の記録は、その run の時点の状態である。後の run が restart の後に失敗するとステップ 3 は実行されず、Pod が後から別のイメージで起動しうる。また、ビルドが成功した run は、デプロイが失敗しても `:latest` を動かしており、次に Pod が作り直されるとそのイメージを取得する（[`branch-and-deploy.md`](branch-and-deploy.md) §2.1）。そのため、選ぶときに、稼働中の Pod の `imageID`（読み方は deploy ジョブのステップ 3 と同じ）と、GHCR の `:latest` の digest を読み直し、どちらも基準の digest と一致することを確かめる。一致しなければ、その digest を基準にしない。
- 設定を比べる一連の測定は、同じ digest で行う。イメージが変わったら、そのイメージに依存する比較は取り直す。試行は設定を調整するための測定なので、途中でイメージを変えてよいが、イメージと設定を同時に変えない。
- 受け入れの測定（順序 4）は、順序 3 の保護を入れた後の 1 つの digest で、全項目を測る（ADR-1 の「受け入れの基準の変更」の 2）。

### 5.2 測定の記録

測定ごとに、次を残す。置き場所は本書の「試行の記録」の節（最初の測定のときに作る）で、生のデータは repo の外に置く。機密を含む入力は使わない。

- 日時、目的、試験の入力（fixture の一覧とハッシュ）
- ビルドした SHA、イメージの digest（`deploy.yml` の出力と、revision が解決した値の両方）、ベースイメージの digest。index と個別 manifest の digest が異なる場合は、元の index に対象プラットフォームの manifest が含まれることを確認して対応を残す。対応を証明できなければ測定を始めない
- revision の名前と、サービスの設定の書き出し（`gcloud run services describe` の export 形式。原本は repo 外に保管し、公開してよい設定だけを記録する）
- 入口の構成、Secret のバージョン、Gemini のキーの区別（STG 用）
- 結果と、次に変える 1 点

### 5.3 試行の間の依存の更新

試行の基準の digest を選ぶ前から、下記の「戻す条件」を満たすまでの扱い（期間は **owner 決定 2026-12-21**）。依存の PR は、マージすると STG を経ずに本番（k3s）へデプロイされ、次にビルドされるイメージを変える。

- **Dependabot Auto Merge のワークフローを、GitHub の画面で無効にする**。repo のファイルを変えないので、デプロイは起動しない（`.github/dependabot.yml` を変えると、本番の再ビルドと再デプロイが起動する）。#399 の切り替えのときも、Auto Merge を止めて本番の更新を控えた（[ADR-6](../architecture/ADR-6-base-image-glibc.md)）。無効化後、未完了の run が残っていないことを確かめてから、全件を再取得し、有効化済みの auto-merge を個別に解除する（[`dependabot-automerge.md`](dependabot-automerge.md) の「自動マージの条件を変えたときの切り替え」）。無効にした日と、戻す条件を本書に記録する。
- `@google/genai` には計画書「決定事項と未決事項」の「`@google/genai` の更新（移行期間中）」を優先する。通常の更新は #418 を含め、同表を参照するコメントを残してマージせずに閉じる。セキュリティ修正は個別に判断し、解除条件に該当したら同表の手順に従う。その他の依存の PR は、閉じずに置く。**セキュリティの修正で、本番の経路から到達しうるもの**だけを、個別に判断してマージする（1 件ずつ入れ、デプロイの後に本番の画面でクロップと解析を確かめる）。マージしたら基準の digest を決め直し、影響する測定を取り直す。
- 測った値に効く依存（ベースイメージ、`next`、`pdfjs-dist`、`@napi-rs/canvas`、`zod`）は、上の例外を除いて、試行の間は入れない。
- 置いた更新は、**順序 3 の保護を入れ終えた後、受け入れの測定の前**に、対象を再確認して 1 件ずつ入れる。毎回 k3s のデプロイ成功と本番画面でのクロップ・解析を確かめてから次へ進む。最後に digest を固定し、受け入れの測定中は更新しない。
- **戻す条件**: 受け入れの測定が終わり、旧経路で k3s に自動反映されず、デプロイの経路（STG への自動のデプロイとスモーク、本番への昇格の承認）ができ、依存の更新が STG を経るようになったら、ワークフローを有効に戻す（[`branch-and-deploy.md`](branch-and-deploy.md) §3.7）。

**停止の記録（2026-12-22）**。Dependabot Auto Merge を無効化した（`disabled_manually`）。未完了の run がなく、開いていた Dependabot の PR 6 件（#430〜#435）にも有効な auto-merge がないことを確認した。上の「戻す条件」をすべて満たすまで停止を続ける。

- `@google/genai` の更新 #435 は、上の `@google/genai` の方針に従って扱う。
- 停止後に届いた #437 は、本番と Dev Container のベースイメージを同じ digest に更新する。測定値に影響するため、上記のセキュリティ修正の例外を除き、試行の間は閉じずに保留する。

## 6. 作業の分け方と、確かめていないこと

| PR | 種類 | 内容 | 本番（k3s）へのデプロイ |
|---|---|---|---|
| 1 | docs | 本書（設計） | 無い |
| 2 | ci | **完了 #436 / 2026-12-22**。`deploy.yml` の `paths-ignore` に `infra/**` と `.devcontainer/**` を追加し、ルートの `.dockerignore` で `infra` と `.devcontainer` を除外した | **1 回**。本番の確認結果と基準の候補は下の「PR 2 の記録」を参照 |
| 3 | chore（構成のコード） | `infra/` に STG の構成（§1・§2）。Dev Container に gcloud と Terraform を足す | 差分が `infra/**`・`.devcontainer/**`・`docs/**`・`**.md` に収まれば通常は無い。範囲外の変更を含む場合は本番へのデプロイを見込む |
| 4 | feat（入口） | 認証プロキシのコードと設定、テスト（§3） | 差分が PR 2 で除外した範囲と文書に収まれば無い。範囲外なら本番へのデプロイを見込む |
| 5 | docs | 試行の結果、決めた値、入口の決定（本書と ADR-1） | 無い |
| 6 | ci | デプロイの経路（1 回のビルド → STG → スモーク → 承認 → 本番）。[`branch-and-deploy.md`](branch-and-deploy.md) §4 の項目を、この PR で決める | 有る |

順序 3 の保護（受付制限、期限、計測）は、通常の fix / feat の PR として別に進める。

**PR 2 の記録（#436 / 2026-12-22）**

- 本番イメージのビルドと現行 CI は `infra/`・`.devcontainer/` 内のファイルを必要としない。`.dockerignore` は `infra/**` ではなくディレクトリ名で書いた（`infra/**` では、空の `infra/` がビルドコンテキストに残る）。Dev Container は `.devcontainer/` をビルドコンテキストに使うため、ルートの `.dockerignore` の影響を受けない。Dependabot の更新が `.devcontainer/` だけに収まる場合も、本番へのデプロイは起動しない。
- マージ前に、稼働中の Pod の `imageID` が [Run 213](https://github.com/FumiakiC/chumon-hub/actions/runs/50912809389)（`3681385`）の `sha256:3a8f58b287554ee4a6732fc66b67d82ab8e454b9ea3ce07154daa8e645db3104` と一致することを確認し、切り戻し先として記録した。
- マージによる main への push で [Run 214](https://github.com/FumiakiC/chumon-hub/actions/runs/51064434616) が 1 回起動し、ビルドとデプロイが成功した。起動した SHA とビルドした SHA はともに `ffee078431f6e5f3c03da0e32177411055769930`。push した digest は `sha256:c5eed1e20f2ef24ae9a69970ef9c5dc4f6deb34f9021ca3f7919fe9feec2339e`。
- 取得確認用 Pod とデプロイ後の稼働中 Pod の `imageID` は、どちらも Run 214 の digest と一致した。ノードでも Pod が 1 つ、Ready 1/1、Running、再起動 0 回で、同じ digest であることを確認した。Cloudflare Access 経由で仮注文書（クロップと抽出）と本注文書（分類と抽出）の画面スモークが通った。
- **Run 214 の digest は試行の基準の候補**。試行を始める時点で §5.1 に従い、最後にビルドとデプロイの両方が成功した run の記録、稼働中の Pod の `imageID`、GHCR の `:latest` を照合して基準を決める。

**PR 3 への申し送り**。Terraform の生成物の除外は `infra/.gitignore` に書けば PR 2 の除外範囲に収まる。ルートの `.gitignore` や `.github/dependabot.yml` を変えると本番へのデプロイが起動する。差分が 3,000 ファイルを超える場合、GitHub のパス判定で対象ファイルを見落としうる。必要なデプロイが起動しなかった場合は、未反映の変更を確認して main から `workflow_dispatch` で起動する。

確かめていないこと（2026-12-21。該当する PR で確かめる）:

- GHCR のパッケージが公開か（この設計の環境からは確かめられなかった）。
- IAM で拒否された要求の、応答のステータスの実測値（公式のトラブルシューティングにはトークン欠落時の 403 の例がある）。
- Secret Manager の無料枠の残り、通知のポリシーの料金。
- 選んだ経路で `Cf-Access-Jwt-Assertion` がアプリまで届くか、25 MiB の本文を CPU 時間 10 ms の中で転送できるか、Cloudflare の 125 秒の期限が Worker の転送にも当てはまるか。
- Access の JWT を Workload Identity Federation の連携元にできるか。
- build-push の出力の digest（image index）と、Cloud Run の revision が記録する digest が、同じ形か。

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

### 追加で確認した一次情報（2026-12-21）

- Terraform の [GCS バックエンド](https://developer.hashicorp.com/terraform/language/backend/gcs) と [ignore_changes](https://developer.hashicorp.com/terraform/language/meta-arguments/lifecycle)（初回作成と更新の違い）。
- Cloud Run の [Secret の参照](https://docs.cloud.google.com/run/docs/configuring/services/secrets)（環境変数は起動時に取得し、取得できなければ起動しない）、[IAM](https://docs.cloud.google.com/run/docs/securing/managing-access)、[認証エラー](https://docs.cloud.google.com/run/docs/troubleshooting)、[メモリ](https://docs.cloud.google.com/run/docs/configuring/services/memory-limits)、[実行環境](https://docs.cloud.google.com/run/docs/configuring/execution-environments)、[標準指標の採取間隔](https://docs.cloud.google.com/monitoring/api/metrics_gcp_p_z)。
- [GHCR の認証](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)、[Artifact Registry の上流認証](https://docs.cloud.google.com/artifact-registry/docs/repositories/configure-remote-authentication)、[Secret Manager の料金](https://cloud.google.com/secret-manager/pricing)（請求先単位で月 6 有効バージョン相当・アクセス 1 万回まで無料。無効化したバージョンも課金対象）、上記の支出上限の対象と制約。
- Cloudflare の [JWT の検証](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)（チームとアプリの区別、Worker でのヘッダー取得例）と [Workers の Request](https://developers.cloudflare.com/workers/runtime-apis/request/)（リダイレクトと本文の長さ）。
