variable "project_id" {
  type     = string
  nullable = false

  validation {
    condition     = can(regex("^chumon-hub-stg(-[a-z0-9]+)*$", var.project_id)) && length(var.project_id) <= 30
    error_message = "STG のプロジェクト ID を 30 文字以内で指定してください。"
  }
}

variable "project_number" {
  type     = string
  nullable = false

  validation {
    condition     = can(regex("^[0-9]+$", var.project_number))
    error_message = "プロジェクト番号は数字だけで指定してください。"
  }
}

variable "ghcr_visibility" {
  type     = string
  nullable = false

  validation {
    condition     = contains(["public", "private"], var.ghcr_visibility)
    error_message = "GHCR の公開設定は public または private を指定してください。"
  }
}

variable "image_digest" {
  type     = string
  nullable = false

  validation {
    condition     = can(regex("^sha256:[0-9a-f]{64}$", var.image_digest)) && !can(regex("^sha256:0{64}$", var.image_digest))
    error_message = "照合済みの sha256 digest を指定してください。全桁 0 の例示値は使用できません。"
  }
}

variable "secret_versions" {
  type     = map(number)
  nullable = false

  validation {
    condition = toset(keys(var.secret_versions)) == toset([
      "GOOGLE_API_KEY", "API_SECRET", "CLOUDFLARE_TEAM_DOMAIN", "CLOUDFLARE_AUDIENCE"
    ])
    error_message = "アプリの Secret 4 件だけをすべて指定してください。"
  }

  validation {
    condition = alltrue([
      for version in values(var.secret_versions) :
      version == null ? false : version >= 1 && floor(version) == version
    ])
    error_message = "各 Secret の版は 1 以上の整数で指定してください。"
  }
}

# 以下は試行の出発点。決定ではない。
variable "max_instances" {
  type     = number
  default  = 1
  nullable = false

  validation {
    condition     = contains([1, 2], var.max_instances)
    error_message = "最大インスタンス数は 1 または 2 を指定してください。"
  }
}

variable "max_concurrency" {
  type     = number
  default  = 2
  nullable = false

  validation {
    condition     = contains([2, 4], var.max_concurrency)
    error_message = "同時実行数は 2 または 4 を指定してください。"
  }
}

variable "memory" {
  type     = string
  default  = "512Mi"
  nullable = false

  validation {
    condition     = contains(["512Mi", "1Gi", "2Gi", "4Gi"], var.memory)
    error_message = "メモリは 512Mi、1Gi、2Gi、4Gi のいずれかを指定してください。"
  }
}

variable "execution_environment" {
  type     = string
  default  = "EXECUTION_ENVIRONMENT_GEN2"
  nullable = false

  validation {
    condition     = contains(["EXECUTION_ENVIRONMENT_GEN1", "EXECUTION_ENVIRONMENT_GEN2"], var.execution_environment)
    error_message = "実行環境は EXECUTION_ENVIRONMENT_GEN1 または EXECUTION_ENVIRONMENT_GEN2 を指定してください。"
  }
}
