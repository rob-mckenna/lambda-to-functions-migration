# Authentication comes from the environment (Azure CLI sign-in for the facilitator, or ARM_* variables for OIDC).
# No credentials, secrets or client IDs belong in this repository.
provider "azurerm" {
  features {}

  subscription_id = var.subscription_id
  tenant_id       = var.tenant_id

  # No automatic resource provider registration (the provider default since 5.0). The facilitator registers the
  # providers the landing zone needs before the first plan.
  resource_provider_registrations = "none"
}

provider "azapi" {
  subscription_id = var.subscription_id
  tenant_id       = var.tenant_id
}
