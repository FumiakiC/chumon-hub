# ADR-3: インフラ・認証・DB の移行順序

- 状態: 検討中
- 関連: [ADR-1](ADR-1-runtime.md)（実行基盤）／[ADR-2](ADR-2-in-app-identity.md)（アプリ内認証）／[ADR-5](ADR-5-database.md)（DB 選定）／計画書 基本設計 §3（非同期ジョブ実行基盤）

> 2026-10-02: repo への移設時に、DB 選定を [ADR-5](ADR-5-database.md) として分離した。本 ADR は、3つの決定を動かす**順序**だけを扱う。

## 背景 / 課題（結合関係）

- Cloud Run 化は、Cloudflare Tunnel の撤去とセット。Cloudflare Access は Cloud Run 化の後も併存し、③ のアプリ内認証（Auth0）への移行時に撤去する（ADR-2）。
- アプリ内認証は、ユーザーの永続化（DB）が前提。
- 非同期ジョブ実行基盤（Cloud Tasks 等。計画書 基本設計 §3-4）も ADR-1 と結合する。

## 現時点の傾き

① Cloud Run へリフト&シフト（認証は当面 Access 併存）→ ② Phase 5 の DB 基盤確定（ADR-5）→ ③ アプリ内認証（Auth0）へ移行し Access を撤去。

3つを同時に動かさず、別エポックで行う。

## 2026-10-11 追記（① の決定と時期）

[ADR-1](ADR-1-runtime.md) で Cloud Run の採用を決め、① を Phase 4b の前に置いた（計画書のエポック表 2b「移行エポック」。理由は ADR-1 の「決定と理由」）。
移行期間中は、Phase 4b と Gemini 3.x への移行（`chore/gemini-3x`）を重ねない。障害の原因を切り分けられなくなるため。4b は k3s の撤去を終えてから着手する。
② と ③ の順序は、上記の傾きから変えない。

## 2026-12-20 追記（`chore/gemini-3x` と重ねない規則の例外）

`extractOrder` のモデル ID の変更（`gemini-2.5-flash` → `gemini-3.5-flash-lite`）だけは、移行期間中に入れてよい例外とする。`gemini-2.5-flash` への要求は 2026-12-01 から `gemini-3.5-flash-lite` へ自動で転送されており、ID を変えても応答するモデルと `@google/genai` は変わらないため、障害の原因の切り分けへの影響は限定的と判断した。`classify` と `extractDrawing` の移行、および Phase 4b は、上記の規則のまま重ねない。根拠と実測は計画書 §3.2 の「モデル移行」。
