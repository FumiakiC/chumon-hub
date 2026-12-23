data "google_project" "this" {
  project_id = var.project_id

  lifecycle {
    postcondition {
      condition     = tostring(self.number) == var.project_number
      error_message = "project_id と project_number が一致しません。適用先を確認してください。"
    }
  }
}

data "google_secret_manager_secret" "pat" {
  project   = data.google_project.this.project_id
  secret_id = "GHCR_READ_PAT"
}

resource "google_secret_manager_secret_iam_member" "registry" {
  project   = data.google_project.this.project_id
  secret_id = data.google_secret_manager_secret.pat.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:service-${var.project_number}@gcp-sa-artifactregistry.iam.gserviceaccount.com"
}

resource "google_artifact_registry_repository" "ghcr" {
  project         = data.google_project.this.project_id
  location        = "asia-northeast1"
  repository_id   = "ghcr"
  format          = "DOCKER"
  mode            = "REMOTE_REPOSITORY"
  deletion_policy = "PREVENT"

  remote_repository_config {
    docker_repository {
      custom_repository {
        uri = "https://ghcr.io"
      }
    }

    upstream_credentials {
      username_password_credentials {
        username                = var.ghcr_username
        password_secret_version = "projects/${var.project_number}/secrets/${data.google_secret_manager_secret.pat.secret_id}/versions/${var.ghcr_pat_version}"
      }
    }
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_secret_manager_secret_iam_member.registry]
}
