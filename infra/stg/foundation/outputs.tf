output "run_email" {
  value = google_service_account.run.email
}

output "invoker_email" {
  value = google_service_account.invoker.email
}

output "secret_ids" {
  value = { for name, secret in google_secret_manager_secret.this : name => secret.id }
}
