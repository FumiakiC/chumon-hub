data "google_project" "this" {
  project_id = var.project_id

  lifecycle {
    postcondition {
      condition     = tostring(self.number) == var.project_number
      error_message = "project_id と project_number が一致しません。適用先を確認してください。"
    }
  }
}

data "google_service_account" "run" {
  project    = data.google_project.this.project_id
  account_id = "chumon-hub-run"
}

data "google_service_account" "invoker" {
  project    = data.google_project.this.project_id
  account_id = "chumon-hub-invoker"
}

locals {
  registry = var.ghcr_visibility == "public" ? "ghcr.io" : "asia-northeast1-docker.pkg.dev/${data.google_project.this.project_id}/ghcr"
  image    = "${local.registry}/fumiakic/chumon-hub@${var.image_digest}"
}

resource "google_cloud_run_v2_service" "this" {
  project              = data.google_project.this.project_id
  name                 = "chumon-hub"
  location             = "asia-northeast1"
  launch_stage         = "GA"
  ingress              = "INGRESS_TRAFFIC_ALL"
  invoker_iam_disabled = false
  default_uri_disabled = false
  deletion_protection  = true

  scaling {
    scaling_mode       = "AUTOMATIC"
    min_instance_count = 0
    max_instance_count = var.max_instances
  }

  # 試行の出発点。決定ではない。revision 単位の上限は設定しない。
  # その上限の手動変更は plan に出ないため、infra/README.md の 8c で確認する。
  template {
    service_account                  = data.google_service_account.run.email
    execution_environment            = var.execution_environment
    max_instance_request_concurrency = var.max_concurrency
    timeout                          = "300s"

    volumes {
      name = "tmp"
      empty_dir {
        medium     = "MEMORY"
        size_limit = "128Mi"
      }
    }

    containers {
      image = local.image

      resources {
        limits = {
          cpu    = "1"
          memory = var.memory
        }
        cpu_idle          = true
        startup_cpu_boost = true
      }

      ports {
        name           = "http1"
        container_port = 3000
      }

      # liveness_probe は試行中は設定しない（クロップ中の応答を測ってから決める）。
      startup_probe {
        http_get {
          path = "/healthz"
          port = 3000
        }
        period_seconds    = 5
        timeout_seconds   = 3
        failure_threshold = 24
      }

      volume_mounts {
        name       = "tmp"
        mount_path = "/mnt/tmp"
      }

      # PORT は自動注入。CROP_MAX_IN_FLIGHT はアプリの既定 2、GLIBC_TUNABLES はイメージの値を使う。
      env {
        name  = "TMPDIR"
        value = "/mnt/tmp"
      }

      dynamic "env" {
        for_each = var.secret_versions
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = env.key
              version = tostring(env.value)
            }
          }
        }
      }
    }
  }

  traffic {
    type    = "TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST"
    percent = 100
  }

  lifecycle {
    prevent_destroy = true
    ignore_changes  = [template[0].containers[0].image]
  }
}

# 不一致は警告だけで適用を止めない。revision が解決した digest の証明にはならない。
check "image_matches_input" {
  assert {
    condition     = google_cloud_run_v2_service.this.template[0].containers[0].image == local.image
    error_message = "設定上の image が入力と一致しません。稼働中の revision と digest を照合してください。"
  }
}

resource "google_cloud_run_v2_service_iam_member" "invoker" {
  project  = data.google_project.this.project_id
  location = google_cloud_run_v2_service.this.location
  name     = google_cloud_run_v2_service.this.name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${data.google_service_account.invoker.email}"
}
