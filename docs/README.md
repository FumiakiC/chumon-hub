# docs — 文書の索引と「正」の所在

この repo の文書が、それぞれ何の「正（Source of Truth）」なのかを示す索引。
人・Copilot・その他の AI アシスタントは、作業の前にまずここを読む。

## 優先順位

- **現在の挙動**の正は、最新の `main` のコード。
- **これからの要件・設計・決定事項と未決事項・エポック順序・申し送り**の正は [`roadmap/PHASE4_PLUS_ROADMAP.md`](roadmap/PHASE4_PLUS_ROADMAP.md)。
- **アーキテクチャ決定**（実行基盤・認証認可・永続化など）の正は [`architecture/`](architecture/README.md) の ADR。計画書からは ADR 番号で参照する。
- **運用手順と個別の設計**（`ops/` など）は、それぞれの冒頭（「目的と位置づけ」など）に書いた範囲の正。範囲の外の事項は、その文書が挙げる正に従う。
- **AI 向けの作業・コーディング規約**の正は [`.github/copilot-instructions.md`](../.github/copilot-instructions.md)。開発の現在地・進捗・決定事項は持たない。
- 「履歴」に分類した文書は当時の記録であり、現行の指示として適用しない。現行の文書と矛盾する場合は現行の側に従う。
- repo 外の資料（Claude スキル `chumon-hub-dev` など、AI アシスタント向けの手順書）は役割と手順だけを持ち、計画・決定・進捗の正は持たない。repo の文書と矛盾する場合は repo に従う。

## 現在地と読む順序

**現在地**（進行中のエポックと段階、直近の節目、次の作業の正の所在）は、計画書の冒頭の[「現在地」](roadmap/PHASE4_PLUS_ROADMAP.md#現在地)で確かめる。「現在地」は計画書のエポック表と詳細計画への案内で、独立した正ではない。食い違う場合は、エポック表・詳細計画・決定表・ADR・コードに従う。本書には進捗を書かない。

作業の前に、次の順に読む。現在の挙動に依存する判断は、どの段階でも最新の `main` のコードと照合する。

1. 計画書の「現在地」で、進行中のエポックと段階、次の作業の正を確かめる。
2. 計画書 第2部 §4 のエポック表から、対象のエポックの詳細計画（計画書の中の節、または独立文書）へ辿って読む。「決定事項と未決事項」表の関連する行もあわせて読む。
3. 対象の個別の設計文書を読む。
4. 関連する ADR を、[一覧](architecture/README.md)で状態と置換先を確かめてから読む。
5. 必要な運用手順と、関連するインシデントの未対応の欠陥・残るリスクを確かめる。
6. 経緯が要るときだけ、記録を読む（次節）。

## 現行の指示と記録の区別

文書は役割で次の 3 つに分かれる。計画書・ADR・インシデントのように、1 つの文書が複数を含むことがある。

| 役割 | 内容 | 主な置き場所 |
|---|---|---|
| 現在地（NOW） | いまどこにいて、次に何を読むかの案内。独立した正ではない | 計画書の冒頭の「現在地」 |
| 現行の正（NORMATIVE） | 現在有効な要件・設計・決定・未決事項・運用手順・実装の規約 | 計画書の本文と決定表、ADR の「決定」「決定（暫定）」の決定と「検討中」の検討事項（状態は一覧と本文に従う）、運用手順、`.github/copilot-instructions.md` |
| 記録・証拠（HISTORY / EVIDENCE） | 当時の計画・判断・測定・事故・検証の記録 | 「履歴」の文書、インシデントの本文、計画書・ADR の中の完了の記録と経緯、棄却・置換した ADR の旧決定 |

- 計画書・ADR の中の「現状」「現行」「未対応」「未確認」「未着手」は、書いた時点の状態のことがある。取り消し線・旧設定・解消済みの事項を、現在の作業指示にしない。
- 日付つきの追記でも、現在有効な決定（承認済みの基準、owner の決定など）は有効なまま扱う。日付が付いていることだけでは、記録とみなさない。
- ADR は、[一覧](architecture/README.md)と本文の状態に従って扱う。「検討中」の案を確定事項として扱わず、「決定（暫定）」は暫定として扱う。「置換」の ADR は置換先を正とし、「棄却」「置換」の旧決定は記録として扱う。
- インシデントの本文は、発生時点の調査と判断の記録である。欠陥表・アクションアイテム表に残る未対応の項目は、今も有効とも解消済みとも決めつけず、最新のコード・決定表・運用手順と照合してから扱う。

## 分類

| 分類 | 文書 | 内容 |
|---|---|---|
| 正（現行） | [`roadmap/PHASE4_PLUS_ROADMAP.md`](roadmap/PHASE4_PLUS_ROADMAP.md) | Phase 4+ の要件定義・基本設計・決定事項と未決事項・エポック表・申し送り。冒頭に「現在地」 |
| ADR | [`architecture/`](architecture/README.md) | アーキテクチャ決定の記録。一覧と運用ルールは同ディレクトリの README |
| 規約 | [`.github/copilot-instructions.md`](../.github/copilot-instructions.md) | AI 向けの作業・コーディング規約（Copilot が自動で読む）。現在地・進捗・決定事項は持たない |
| 運用手順 | [`ops/k3s-node-config.md`](ops/k3s-node-config.md) | k3s ノードのリソース予約と適用手順。対象は現行の k3s 本番 |
| 運用手順 | [`ops/k3s-live-state.md`](ops/k3s-live-state.md) | k3s 本番と repo のマニフェストの照合手順（`ops/tools/` のスクリプト）、2026-10-10 の照合と是正の結果、Secret の構成と経緯。対象は現行の k3s 本番 |
| 運用手順 | [`ops/dependabot-automerge.md`](ops/dependabot-automerge.md) | Dependabot auto-merge の構成（GitHub App トークン・自動マージの対象）、グループ除外依存のマージ前の確認、条件の切り替え、ローテーション、切り分け |
| 運用手順 | [`ops/branch-and-deploy.md`](ops/branch-and-deploy.md) | ブランチの規則（GitHub Flow、main への直接 push とその例外、フックの迂回）と、デプロイの流れ（現行の k3s と、移行エポックで導入する STG・digest の昇格・本番の権限の分離・切り戻し） |
| 運用手順 | [`ops/cloud-run-stg.md`](ops/cloud-run-stg.md) | STG（Cloud Run）の構築。構築の前に決めたこと（リージョン・構成を管理する道具・入口の実証の順・秘匿の注入・ログの保持・費用の通知）、明示する Cloud Run の設定、owner の準備、試行の間のイメージと依存の更新の扱い、作業の分け方 |
| 運用手順 | [`infra/README.md`](../infra/README.md) | STG の Terraform 構成の適用（8a〜8c）、イメージの更新、停止・復旧と認証情報の取り消し |
| 運用手順 | [`SETUP_DEVCONTAINER.md`](SETUP_DEVCONTAINER.md) | Dev Container と 1Password の初回セットアップ、main への直接 push を防ぐ pre-push フック |
| インシデント | [`incidents/2026-08-20-next-16.3.1-standalone.md`](incidents/2026-08-20-next-16.3.1-standalone.md) | Next.js 16.3.1 の standalone 起動不全による本番デプロイ失敗 |
| インシデント | [`incidents/2026-09-19-crop-concurrency-node-exhaustion.md`](incidents/2026-09-19-crop-concurrency-node-exhaustion.md) | クロップの同時実行によるノード資源枯渇。§5 に未対応の欠陥が残る |
| インシデント | [`incidents/2026-11-14-ghcr-pull-secret-expiry.md`](incidents/2026-11-14-ghcr-pull-secret-expiry.md) | イメージ取得用トークンの期限切れによる、デプロイ時の本番停止。§7 のアクションアイテムは完了した。§6.3 に残るリスクがある |
| 評価 | [`eval/GOLDEN_SET.md`](eval/GOLDEN_SET.md) | golden set の置き場所とラベル形式（実データは private repo） |
| 履歴 | [`refactoring/REFACTORING_PLAN.md`](refactoring/REFACTORING_PLAN.md) | リファクタ Phase 0〜3（PR-01〜12、2026-07 完了）の計画と完了記録 |
| 履歴 | [`refactoring/CLAUDE_HANDOFF.md`](refactoring/CLAUDE_HANDOFF.md) | リファクタ期の申し送り（2026-09-24 凍結） |
| 参照 | [`images/`](images/) | ルート README 用の画像 |

## 文書を追加・変更するとき

- 新しい文書は、この表に分類を付けて追加する。どこにも当てはまらない文書を作る前に、既存の文書の節で足りないかを確かめる。
- 文書を「履歴」へ移すときは、冒頭に凍結日と、現行の正がどこにあるかを書く。
