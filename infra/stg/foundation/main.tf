data "google_project" "this" {
  project_id = var.project_id

  lifecycle {
    postcondition {
      condition     = tostring(self.number) == var.project_number
      error_message = "project_id と project_number が一致しません。適用先を確認してください。"
    }
  }
}

locals {
  private_ghcr = var.ghcr_visibility == "private"
  app_secrets = toset([
    "GOOGLE_API_KEY", "API_SECRET", "CLOUDFLARE_TEAM_DOMAIN", "CLOUDFLARE_AUDIENCE"
  ])
}

resource "google_project_service" "api" {
  for_each = setunion(
    toset(["run", "secretmanager", "iam", "logging"]),
    local.private_ghcr ? toset(["artifactregistry"]) : toset([])
  )

  project            = data.google_project.this.project_id
  service            = "${each.key}.googleapis.com"
  disable_on_destroy = false
}

resource "google_service_account" "run" {
  project         = data.google_project.this.project_id
  account_id      = "chumon-hub-run"
  deletion_policy = "PREVENT"

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.api]
}

resource "google_service_account" "invoker" {
  project         = data.google_project.this.project_id
  account_id      = "chumon-hub-invoker"
  deletion_policy = "PREVENT"

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.api]
}

resource "google_secret_manager_secret" "this" {
  for_each = setunion(local.app_secrets, local.private_ghcr ? toset(["GHCR_READ_PAT"]) : toset([]))

  project             = data.google_project.this.project_id
  secret_id           = each.key
  deletion_protection = true

  replication {
    auto {}
  }

  # private から public への変更でも PAT を削除させない。
  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.api]
}

resource "google_secret_manager_secret_iam_member" "run" {
  for_each = local.app_secrets

  project   = data.google_project.this.project_id
  secret_id = google_secret_manager_secret.this[each.key].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.run.email}"
}

resource "google_logging_project_bucket_config" "default" {
  project        = data.google_project.this.project_id
  location       = "global"
  bucket_id      = "_Default"
  retention_days = 30
  locked         = false

  depends_on = [google_project_service.api]
}
