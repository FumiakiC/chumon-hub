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
