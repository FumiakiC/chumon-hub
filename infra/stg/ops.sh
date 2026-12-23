# shellcheck shell=bash
# STG の構成を適用するときに使う関数。bash で `source infra/stg/ops.sh` して使う。
# 手順と停止条件は infra/README.md を参照。
# 各関数は、途中で失敗したら後続を実行せずに終わる（set -e に頼らない）。

_stg_ng() { echo "NG: $*" >&2; }

# 1Password のトークンを渡さずに gcloud を呼ぶ
_stg_gcloud() { env -u OP_SERVICE_ACCOUNT_TOKEN gcloud "$@"; }

# 作業用データの置き場所をプロジェクトと root ごとに分ける（別プロジェクトの state につながったまま使わないため）
_stg_tf() {
  env -u OP_SERVICE_ACCOUNT_TOKEN -u TF_WORKSPACE \
    -u TF_CLI_ARGS -u TF_CLI_ARGS_init -u TF_CLI_ARGS_plan -u TF_CLI_ARGS_apply \
    TF_DATA_DIR="$HOME/.cache/chumon-hub-tf/$PROJECT_ID/$(basename "$PWD")" \
    terraform "$@"
}

_stg_in_root() {
  case "$PWD" in
    */infra/stg/foundation | */infra/stg/registry | */infra/stg/service) ;;
    *) _stg_ng "infra/stg の foundation / registry / service のどれかで実行する"; return 1 ;;
  esac
}

_stg_default_workspace() {
  local name
  name="$(_stg_tf workspace show)" || { _stg_ng "workspace を取得できない"; return 1; }
  [ "$name" = default ] || { _stg_ng "workspace が default ではない"; return 1; }
}

# プロジェクトの照合。PROJECT_NUMBER には owner が控えた値を手で入れる
stg_check_project() {
  local actual
  [[ "${PROJECT_ID:-}" =~ ^chumon-hub-stg(-[a-z0-9]+)*$ ]] || { _stg_ng "PROJECT_ID が STG の名前ではない"; return 1; }
  [[ "${PROJECT_NUMBER:-}" =~ ^[0-9]+$ ]] || { _stg_ng "PROJECT_NUMBER が未設定か、数字ではない"; return 1; }
  actual="$(_stg_gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')" \
    || { _stg_ng "プロジェクトを取得できない"; return 1; }
  [ "$actual" = "$PROJECT_NUMBER" ] || { _stg_ng "プロジェクト番号が控えた値と違う"; return 1; }
}

# state バケットの所有プロジェクトの照合
stg_check_bucket() {
  local actual
  stg_check_project || return 1
  actual="$(_stg_gcloud storage buckets describe "gs://${PROJECT_ID}-tfstate" --raw --format='value(projectNumber)')" \
    || { _stg_ng "state バケットを取得できない"; return 1; }
  [ "$actual" = "$PROJECT_NUMBER" ] || { _stg_ng "state バケットが STG のプロジェクトのものではない"; return 1; }
}

# 最初の 1 回だけ。同名のバケットが既にあれば、触らずに止まる
stg_bootstrap() {
  stg_check_project || return 1
  _stg_gcloud services enable serviceusage.googleapis.com cloudresourcemanager.googleapis.com storage.googleapis.com \
    --project="$PROJECT_ID" || { _stg_ng "API を有効にできない"; return 1; }
  _stg_gcloud storage buckets create "gs://${PROJECT_ID}-tfstate" --project="$PROJECT_ID" --location=asia-northeast1 \
    --uniform-bucket-level-access --public-access-prevention || { _stg_ng "バケットを作れない"; return 1; }
  stg_check_bucket || return 1
  _stg_gcloud storage buckets update "gs://${PROJECT_ID}-tfstate" --versioning \
    || { _stg_ng "バージョニングを有効にできない"; return 1; }
}

stg_init() {
  _stg_in_root && stg_check_bucket || return 1
  _stg_tf init -input=false -lockfile=readonly -backend-config="bucket=${PROJECT_ID}-tfstate" || return 1
  _stg_default_workspace || return 1
  echo "state にあるリソース:"
  _stg_tf state list
}

# stg_plan が作った場所かを確かめる。STG_PLAN_DIR は外からも設定できるため、そのまま信用しない
_stg_plan_dir_ok() {
  local dir="$1" base="$HOME/.cache/chumon-hub-tf"
  if [ "${dir%/*}" = "$base" ] && [[ "${dir##*/}" =~ ^plan\.[A-Za-z0-9]{6}$ ]] &&
    [ ! -L "$base" ] && [ ! -L "$dir" ] && [ ! -L "$dir/stg.tfplan" ]; then
    # 既に無い場合は、消すものが無いだけなので問題ない
    if [ ! -e "$dir" ] || { [ -d "$dir" ] && [ -O "$dir" ]; }; then return 0; fi
  fi
  _stg_ng "STG_PLAN_DIR が stg_plan の作った場所ではない。何も削除していない"
  return 1
}

# plan のファイルと、空になったディレクトリだけを消す（再帰削除はしない）
stg_discard_plan() {
  local dir="${STG_PLAN_DIR:-}"
  if [ -n "$dir" ]; then
    _stg_plan_dir_ok "$dir" || return 1
    if [ -d "$dir" ]; then
      if ! rm -f -- "$dir/stg.tfplan" || ! rmdir -- "$dir"; then
        _stg_ng "plan を削除できない: $dir"
        return 1
      fi
    fi
  fi
  unset STG_PLAN_DIR STG_PLAN_ROOT STG_PLAN_PROJECT STG_PLAN_NUMBER
}

# 差分を表示し、repo の外の新しい場所に plan を保存する。適用はしない
stg_plan() {
  local base="$HOME/.cache/chumon-hub-tf"
  stg_discard_plan || return 1
  _stg_in_root && stg_check_bucket && _stg_default_workspace || return 1
  mkdir -p "$base" || return 1
  [ ! -L "$base" ] || { _stg_ng "$base がシンボリックリンクになっている"; return 1; }
  STG_PLAN_DIR="$(mktemp -d "$base/plan.XXXXXX")" || { unset STG_PLAN_DIR; return 1; }
  # -var は terraform.tfvars より優先される
  if ! _stg_tf plan -input=false -lock-timeout=5m -var="project_id=$PROJECT_ID" -var="project_number=$PROJECT_NUMBER" \
    -out="$STG_PLAN_DIR/stg.tfplan"; then
    _stg_ng "plan に失敗した"
    stg_discard_plan
    return 1
  fi
  STG_PLAN_ROOT="$PWD" STG_PLAN_PROJECT="$PROJECT_ID" STG_PLAN_NUMBER="$PROJECT_NUMBER"
  echo "未適用。差分を確認し、想定どおりのときだけ stg_apply を実行する。"
}

# 直前の stg_plan だけを適用する。保存した plan の apply は確認を求めないため、ここで確認する
stg_apply() {
  local answer rc
  [ -n "${STG_PLAN_DIR:-}" ] && [ -f "$STG_PLAN_DIR/stg.tfplan" ] || { _stg_ng "先に stg_plan を実行する"; return 1; }
  _stg_plan_dir_ok "$STG_PLAN_DIR" || return 1
  [ "${STG_PLAN_ROOT:-}" = "$PWD" ] && [ "${STG_PLAN_PROJECT:-}" = "${PROJECT_ID:-}" ] \
    && [ "${STG_PLAN_NUMBER:-}" = "${PROJECT_NUMBER:-}" ] \
    || { _stg_ng "plan を作ったときと root・プロジェクト ID・番号のどれかが違う"; return 1; }
  read -r -p "$(basename "$PWD") を適用する。続けるにはプロジェクト ID を入力: " answer || { _stg_ng "中止した"; return 1; }
  [ "$answer" = "$PROJECT_ID" ] || { _stg_ng "入力が一致しないため中止した"; return 1; }
  # plan の後に変わっていないことを、適用の直前に確かめ直す
  _stg_in_root && stg_check_bucket && _stg_default_workspace || return 1
  _stg_tf apply -input=false -lock-timeout=5m "$STG_PLAN_DIR/stg.tfplan"
  rc=$?
  stg_discard_plan || { echo "適用の終了コードは $rc。残った plan を確かめる。" >&2; [ "$rc" -ne 0 ] || rc=1; }
  return "$rc"
}

# 適用後の確認。0 = 差分なし、1 = エラー、2 = 差分あり
stg_verify() {
  _stg_in_root && stg_check_bucket && _stg_default_workspace || return 1
  _stg_tf plan -input=false -lock-timeout=5m -detailed-exitcode \
    -var="project_id=$PROJECT_ID" -var="project_number=$PROJECT_NUMBER"
}

# STG の vault を読むトークンを受け取る。export しない（op 以外に渡さないため）
stg_read_token() {
  { set +x; } 2>/dev/null
  unset STG_OP_TOKEN
  local answer
  export -n answer
  read -rsp 'STG 用の 1Password トークン: ' answer || { echo; _stg_ng "入力を読めない"; return 1; }
  echo
  [ -n "$answer" ] || { _stg_ng "トークンが空"; return 1; }
  [ "$answer" != "${OP_SERVICE_ACCOUNT_TOKEN:-}" ] || { _stg_ng "開発用のトークンと同じ"; return 1; }
  STG_OP_TOKEN="$answer"
  export -n STG_OP_TOKEN
}

# 1Password から Secret Manager へ 1 件登録する。値は表示しない。サブシェルで動かし、値を残さない
stg_add_secret() (
  { set +x; } 2>/dev/null
  set +a # 有効なままだと、代入した値が export されて gcloud に渡る
  unset name ref value # 同名の環境変数があっても export を引き継がない
  name="${1:-}" ref="${2:-}"
  case "$name" in
    GOOGLE_API_KEY | API_SECRET | CLOUDFLARE_TEAM_DOMAIN | CLOUDFLARE_AUDIENCE | GHCR_READ_PAT) ;;
    *) _stg_ng "対象外の Secret 名: $name"; exit 1 ;;
  esac
  [ -n "$ref" ] || { _stg_ng "op:// の参照が無い: $name"; exit 1; }
  # op は Connect の設定をサービスアカウントのトークンより優先する。別の保管先を読まないために止める
  if [ -n "${OP_CONNECT_HOST+x}${OP_CONNECT_TOKEN+x}" ]; then
    _stg_ng "OP_CONNECT_HOST / OP_CONNECT_TOKEN が設定されている。unset してからやり直す"
    exit 1
  fi
  [ -n "${STG_OP_TOKEN:-}" ] || { _stg_ng "先に stg_read_token を実行する"; exit 1; }
  stg_check_project || exit 1
  value="$(OP_SERVICE_ACCOUNT_TOKEN="$STG_OP_TOKEN" op read "$ref")" || { _stg_ng "取得に失敗した: $name"; exit 1; }
  [ -n "$value" ] || { _stg_ng "値が空: $name"; exit 1; }
  printf '%s' "$value" | _stg_gcloud secrets versions add "$name" --data-file=- --project="$PROJECT_ID" \
    || { _stg_ng "登録に失敗した: $name"; exit 1; }
)
