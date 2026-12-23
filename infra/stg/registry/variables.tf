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

variable "ghcr_username" {
  type     = string
  nullable = false

  validation {
    condition     = trimspace(var.ghcr_username) != ""
    error_message = "GHCR のユーザー名を指定してください。"
  }
}

variable "ghcr_pat_version" {
  type     = number
  nullable = false

  validation {
    condition     = var.ghcr_pat_version >= 1 && floor(var.ghcr_pat_version) == var.ghcr_pat_version
    error_message = "PAT の Secret の版は 1 以上の整数で指定してください。"
  }
}
