terraform {
  required_version = ">= 1.13.0, < 2.0.0"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 5.16"
    }

    # Only for settings that azurerm does not expose yet. Every use needs a Learn or registry source in its PR.
    azapi = {
      source  = "azure/azapi"
      version = "~> 2.14"
    }
  }
}
