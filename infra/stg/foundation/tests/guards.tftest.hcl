mock_provider "google" {
  mock_data "google_project" {
    defaults = { number = "123456789" }
  }
}

variables {
  project_id      = "chumon-hub-stg-test"
  project_number  = "123456789"
  ghcr_visibility = "public"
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

run "reject_unknown_visibility" {
  command = plan
  variables {
    ghcr_visibility = "internal"
  }
  expect_failures = [var.ghcr_visibility]
}

run "public_ghcr" {
  command = apply

  assert {
    condition = toset(keys(output.secret_ids)) == toset([
      "GOOGLE_API_KEY", "API_SECRET", "CLOUDFLARE_TEAM_DOMAIN", "CLOUDFLARE_AUDIENCE"
    ]) && alltrue([for s in google_secret_manager_secret.this : s.deletion_protection])
    error_message = "公開時は保護されたアプリ用 Secret 4 件だけが必要です。"
  }

  assert {
    condition = length(google_secret_manager_secret_iam_member.run) == 4 && alltrue([
      for name, grant in google_secret_manager_secret_iam_member.run :
      grant.secret_id == name && contains(keys(output.secret_ids), name) &&
      grant.member == "serviceAccount:${google_service_account.run.email}" &&
      grant.role == "roles/secretmanager.secretAccessor"
    ])
    error_message = "実行用 SA の読み取り対象がアプリ用 Secret と一致しません。"
  }

  assert {
    condition = toset(keys(google_project_service.api)) == toset(["run", "iam", "logging", "secretmanager"]) && alltrue([
      for name, api in google_project_service.api : api.service == "${name}.googleapis.com" && !api.disable_on_destroy
    ])
    error_message = "公開時の API または削除時の扱いが違います。"
  }

  assert {
    condition = (
      google_logging_project_bucket_config.default.bucket_id == "_Default" &&
      google_logging_project_bucket_config.default.location == "global" &&
      google_logging_project_bucket_config.default.retention_days == 30 &&
      !google_logging_project_bucket_config.default.locked
    )
    error_message = "ログは _Default に 30 日保持し、ロックしません。"
  }
}

run "private_ghcr" {
  command = apply
  variables {
    ghcr_visibility = "private"
  }

  assert {
    condition = (
      length(output.secret_ids) == 5 && contains(keys(output.secret_ids), "GHCR_READ_PAT") &&
      alltrue([for s in google_secret_manager_secret.this : s.deletion_protection])
    )
    error_message = "非公開時は PAT を含む 5 件の Secret を保護してください。"
  }

  assert {
    condition = length(google_secret_manager_secret_iam_member.run) == 4 && alltrue([
      for name, grant in google_secret_manager_secret_iam_member.run :
      grant.secret_id == name && contains(keys(run.public_ghcr.secret_ids), name) &&
      grant.member == "serviceAccount:${google_service_account.run.email}" &&
      grant.role == "roles/secretmanager.secretAccessor"
    ])
    error_message = "実行用 SA はアプリ 4 件だけを読み、PAT を読めません。"
  }

  assert {
    condition = (
      length(google_project_service.api) == 5 &&
      google_project_service.api["artifactregistry"].service == "artifactregistry.googleapis.com" &&
      alltrue([for api in google_project_service.api : !api.disable_on_destroy])
    )
    error_message = "非公開時は Artifact Registry API を追加し、削除時に API を無効化しません。"
  }
}
