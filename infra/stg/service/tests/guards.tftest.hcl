mock_provider "google" {
  mock_data "google_project" {
    defaults = { number = "123456789" }
  }
}

variables {
  project_id      = "chumon-hub-stg-test"
  project_number  = "123456789"
  ghcr_visibility = "public"
  image_digest    = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  secret_versions = {
    GOOGLE_API_KEY         = 1
    API_SECRET             = 2
    CLOUDFLARE_TEAM_DOMAIN = 3
    CLOUDFLARE_AUDIENCE    = 4
  }
}

run "private_image" {
  command = plan
  variables {
    ghcr_visibility = "private"
  }
  assert {
    condition     = output.image == "asia-northeast1-docker.pkg.dev/chumon-hub-stg-test/ghcr/fumiakic/chumon-hub@${var.image_digest}"
    error_message = "非公開時は STG のリモートリポジトリ経由で参照してください。"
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

run "reject_tag" {
  command = plan
  variables {
    image_digest = "latest"
  }
  expect_failures = [var.image_digest]
}

run "reject_malformed_digest" {
  command = plan
  variables {
    image_digest = "sha256:abcXYZ"
  }
  expect_failures = [var.image_digest]
}

run "reject_example_digest" {
  command = plan
  variables {
    image_digest = "sha256:0000000000000000000000000000000000000000000000000000000000000000"
  }
  expect_failures = [var.image_digest]
}

run "reject_zero_version" {
  command = plan
  variables {
    secret_versions = merge(var.secret_versions, { API_SECRET = 0 })
  }
  expect_failures = [var.secret_versions]
}

run "reject_fractional_version" {
  command = plan
  variables {
    secret_versions = merge(var.secret_versions, { API_SECRET = 1.5 })
  }
  expect_failures = [var.secret_versions]
}

run "reject_null_version" {
  command = plan
  variables {
    secret_versions = merge(var.secret_versions, { API_SECRET = null })
  }
  expect_failures = [var.secret_versions]
}

run "reject_missing_secret" {
  command = plan
  variables {
    secret_versions = { for name, version in var.secret_versions : name => version if name != "API_SECRET" }
  }
  expect_failures = [var.secret_versions]
}

run "reject_extra_secret" {
  command = plan
  variables {
    secret_versions = merge(var.secret_versions, { GHCR_READ_PAT = 1 })
  }
  expect_failures = [var.secret_versions]
}

run "reject_instances" {
  command = plan
  variables {
    max_instances = 3
  }
  expect_failures = [var.max_instances]
}

run "reject_concurrency" {
  command = plan
  variables {
    max_concurrency = 3
  }
  expect_failures = [var.max_concurrency]
}

run "reject_memory" {
  command = plan
  variables {
    memory = "8Gi"
  }
  expect_failures = [var.memory]
}

run "reject_environment" {
  command = plan
  variables {
    execution_environment = "EXECUTION_ENVIRONMENT_GEN3"
  }
  expect_failures = [var.execution_environment]
}

run "create_public" {
  command = apply

  assert {
    condition = (
      output.image == "ghcr.io/fumiakic/chumon-hub@${var.image_digest}" &&
      google_cloud_run_v2_service.this.scaling[0].scaling_mode == "AUTOMATIC" &&
      google_cloud_run_v2_service.this.scaling[0].min_instance_count == 0 &&
      google_cloud_run_v2_service.this.scaling[0].max_instance_count == 1 &&
      google_cloud_run_v2_service.this.template[0].containers[0].resources[0].cpu_idle &&
      google_cloud_run_v2_service.this.template[0].containers[0].resources[0].startup_cpu_boost
    )
    error_message = "公開 GHCR の参照、サービス単位の上限またはリクエスト課金の設定が違います。"
  }

  assert {
    condition = (
      google_cloud_run_v2_service.this.ingress == "INGRESS_TRAFFIC_ALL" &&
      !google_cloud_run_v2_service.this.invoker_iam_disabled &&
      !google_cloud_run_v2_service.this.default_uri_disabled &&
      google_cloud_run_v2_service_iam_member.invoker.member == "serviceAccount:${data.google_service_account.invoker.email}" &&
      google_cloud_run_v2_service_iam_member.invoker.role == "roles/run.invoker"
    )
    error_message = "IAM チェックを有効にし、呼び出し用 SA にだけ実行権限を付与してください。"
  }

  # メールアドレスは mock が SA ごとに別の値を作る。取り違えると一致しなくなる。
  assert {
    condition = (
      data.google_service_account.run.account_id == "chumon-hub-run" &&
      data.google_service_account.invoker.account_id == "chumon-hub-invoker" &&
      data.google_service_account.run.email != data.google_service_account.invoker.email &&
      google_cloud_run_v2_service.this.template[0].service_account == data.google_service_account.run.email
    )
    error_message = "サービスは実行用 SA で動かし、呼び出し用 SA と分けてください。"
  }

  assert {
    condition = (
      google_cloud_run_v2_service.this.template[0].containers[0].startup_probe[0].http_get[0].path == "/healthz" &&
      google_cloud_run_v2_service.this.template[0].containers[0].startup_probe[0].http_get[0].port == 3000 &&
      google_cloud_run_v2_service.this.template[0].containers[0].startup_probe[0].period_seconds == 5 &&
      google_cloud_run_v2_service.this.template[0].containers[0].startup_probe[0].timeout_seconds == 3 &&
      google_cloud_run_v2_service.this.template[0].containers[0].startup_probe[0].failure_threshold == 24 &&
      length(google_cloud_run_v2_service.this.template[0].containers[0].liveness_probe) == 0
    )
    error_message = "試行中は指定の HTTP startup probe だけを使ってください。"
  }

  assert {
    condition = (
      one(google_cloud_run_v2_service.this.template[0].volumes).name == "tmp" &&
      one(google_cloud_run_v2_service.this.template[0].volumes).empty_dir[0].medium == "MEMORY" &&
      one(google_cloud_run_v2_service.this.template[0].volumes).empty_dir[0].size_limit == "128Mi" &&
      one(google_cloud_run_v2_service.this.template[0].containers[0].volume_mounts).name == "tmp" &&
      one(google_cloud_run_v2_service.this.template[0].containers[0].volume_mounts).mount_path == "/mnt/tmp" &&
      one([for e in google_cloud_run_v2_service.this.template[0].containers[0].env : e.value if e.name == "TMPDIR"]) == "/mnt/tmp"
    )
    error_message = "TMPDIR はサイズ制限付きのメモリボリュームを指す必要があります。"
  }

  assert {
    condition = (
      length(google_cloud_run_v2_service.this.template[0].containers[0].env) == 5 &&
      !contains([for e in google_cloud_run_v2_service.this.template[0].containers[0].env : e.name], "PORT") &&
      { for e in google_cloud_run_v2_service.this.template[0].containers[0].env :
        e.name => e.value_source[0].secret_key_ref[0].version
        if e.name != "TMPDIR" && e.name == e.value_source[0].secret_key_ref[0].secret
      } == { for name, version in var.secret_versions : name => tostring(version) }
    )
    error_message = "PORT は指定せず、4 件の Secret をそれぞれ指定した版で参照してください。"
  }
}

run "digest_only" {
  command = plan
  variables {
    image_digest = "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  }
  expect_failures = [check.image_matches_input]

  assert {
    condition     = output.image == run.create_public.image
    error_message = "作成後に入力 digest だけを変えても image は変わりません。"
  }
}

run "change_limit" {
  command = plan
  variables {
    max_instances = 2
  }
  assert {
    condition     = google_cloud_run_v2_service.this.scaling[0].max_instance_count == 2
    error_message = "サービス単位の上限変更は plan に反映してください。"
  }
}
