# Remote state (N-04): a separate bootstrap storage account that this configuration does not manage, created once by
# the product owner under guardrail 9. Only the Entra ID setting is fixed here. The account, container and key come
# from an untracked backend.hcl (see backend.hcl.example) passed with `terraform init -backend-config=backend.hcl`.
# Never put real values in this file.
terraform {
  backend "azurerm" {
    use_azuread_auth = true
  }
}
