output "url" {
  value = google_cloud_run_v2_service.this.uri
}

output "latest_ready_revision" {
  value = google_cloud_run_v2_service.this.latest_ready_revision
}

output "image" {
  value = google_cloud_run_v2_service.this.template[0].containers[0].image
}
