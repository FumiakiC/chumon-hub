mock_provider "google" {
  mock_data "google_project" {
    defaults = { number = "123456789" }
  }
  mock_data "google_secret_manager_secret" {
    defaults = { id = "projects/chumon-hub-stg-test/secrets/GHCR_READ_PAT" }
  }
}

variables {
  project_id       = "chumon-hub-stg-test"
  project_number   = "123456789"
  ghcr_username    = "example-reader"
  ghcr_pat_version = 7
}

run "private_upstream" {
  command = plan

  assert {
    condition = (
      google_artifact_registry_repository.ghcr.mode == "REMOTE_REPOSITORY" &&
      google_artifact_registry_repository.ghcr.format == "DOCKER" &&
      google_artifact_registry_repository.ghcr.remote_repository_config[0].docker_repository[0].custom_repository[0].uri == "https://ghcr.io" &&
      google_artifact_registry_repository.ghcr.remote_repository_config[0].upstream_credentials[0].username_password_credentials[0].username == var.ghcr_username &&
      google_artifact_registry_repository.ghcr.remote_repository_config[0].upstream_credentials[0].username_password_credentials[0].password_secret_version == "projects/123456789/secrets/GHCR_READ_PAT/versions/7"
    )
    error_message = "GHCR の上流設定または PAT の版の参照が違います。"
  }

  assert {
    condition = (
      google_secret_manager_secret_iam_member.registry.secret_id == "GHCR_READ_PAT" &&
      google_secret_manager_secret_iam_member.registry.role == "roles/secretmanager.secretAccessor" &&
      google_secret_manager_secret_iam_member.registry.member == "serviceAccount:service-123456789@gcp-sa-artifactregistry.iam.gserviceaccount.com"
    )
    error_message = "PAT の読み取りは Artifact Registry のサービスエージェントだけに付与してください。"
  }
}

run "reject_non_stg" {
  command = plan
  variables {
    project_id = "chumon-hub-prod"
  }
  expect_failures = [var.project_id]
}

run "reject_wrong_number" {
  command = plan
  variables {
    project_number = "123456788"
  }
  expect_failures = [data.google_project.this]
}

run "reject_empty_username" {
  command = plan
  variables {
    ghcr_username = ""
  }
  expect_failures = [var.ghcr_username]
}

run "reject_zero_version" {
  command = plan
  variables {
    ghcr_pat_version = 0
  }
  expect_failures = [var.ghcr_pat_version]
}

run "reject_fractional_version" {
  command = plan
  variables {
    ghcr_pat_version = 1.5
  }
  expect_failures = [var.ghcr_pat_version]
}
