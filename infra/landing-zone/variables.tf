# tflint-ignore-file: terraform_unused_declarations
# The skeleton has no resources yet, so most inputs are unused. The M2 work items consume them; remove this line in #47 (M2-10), which requires every suppression to be justified.

variable "subscription_id" {
  description = "ID of the sandbox subscription. Guardrail 9: `az account show` must return this subscription before any command that changes Azure."
  type        = string

  validation {
    condition     = can(regex("^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$", var.subscription_id))
    error_message = "subscription_id must be a GUID."
  }
}

variable "tenant_id" {
  description = "ID of the Microsoft Entra tenant that owns the sandbox subscription."
  type        = string

  validation {
    condition     = can(regex("^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$", var.tenant_id))
    error_message = "tenant_id must be a GUID."
  }
}

variable "location" {
  description = "Azure region for every resource (L-08: westus3)."
  type        = string
  default     = "westus3"
}

variable "name_prefix" {
  description = "Workload prefix in resource names, for example `rg-bx-shared` and `rg-bx-<alias>`. The naming ADR in docs/architecture/adr/ is the authority for abbreviations."
  type        = string
  default     = "bx"

  validation {
    condition     = can(regex("^[a-z][a-z0-9]{1,7}$", var.name_prefix))
    error_message = "name_prefix must be 2 to 8 lowercase letters or digits and start with a letter."
  }
}

variable "address_space" {
  description = "Address space of the shared virtual network. Choose a range that does not overlap the facilitator's own networks."
  type        = list(string)
  default     = ["10.40.0.0/16"]
}

variable "participants" {
  description = "Participant aliases. Each alias gets rg-<name_prefix>-<alias>, its own subnet(s), Service Bus entities, a Cosmos DB database and three user-assigned managed identities."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for alias in var.participants : can(regex("^[a-z][a-z0-9]{1,11}$", alias))])
    error_message = "Each alias must be 2 to 12 lowercase letters or digits and start with a letter."
  }

  validation {
    condition     = length(var.participants) == length(distinct(var.participants))
    error_message = "Participant aliases must be unique."
  }
}

variable "policy_mode" {
  description = "Effect of the enterprise-guardrail policy assignments: `audit` or `deny`. The three mandatory policies on participant resource groups are always `deny`, whatever this says."
  type        = string
  default     = "deny"

  validation {
    condition     = contains(["audit", "deny"], var.policy_mode)
    error_message = "policy_mode must be \"audit\" or \"deny\"."
  }
}

variable "approved_feeds" {
  description = "Package feeds and registries for the jumpbox toolchain. Nothing is hard-coded to a public registry; leave an entry null to use none. Never embed credentials in a URL."
  type = object({
    npm       = optional(string)
    maven     = optional(string)
    container = optional(string)
    os        = optional(string)
  })
  default = {}
}

variable "tags" {
  description = "Tags applied to every resource. Keep them synthetic: no customer, project or people names."
  type        = map(string)
  default     = {}
}
