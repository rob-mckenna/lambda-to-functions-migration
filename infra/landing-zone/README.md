# Landing zone (Terraform skeleton)

Terraform for the private sandbox landing zone that the facilitator applies once per sandbox subscription
(`SQUAD_BOOTSTRAP.md` §6). This directory is the **skeleton only** (M0-12): provider and version pins, inputs,
output stubs and the backend configuration. It contains **no resources**. The resources arrive with the M2 work
items, and nothing here touches Azure.

## Layout

| File | Purpose |
|---|---|
| `versions.tf` | Terraform and provider version constraints |
| `providers.tf` | `azurerm` and `azapi` provider configuration (no credentials) |
| `backend.tf` | `azurerm` remote-state backend with Entra ID authentication; no real values |
| `backend.hcl.example` | Example backend values; copy to the untracked `backend.hcl` |
| `variables.tf` | Inputs: subscription, tenant, region, naming prefix, address space, participants, policy mode, feeds, tags |
| `terraform.tfvars.example` | Example input values; copy to the untracked `terraform.tfvars` |
| `outputs.tf` | Output stubs with the provisional names from §6 (#46 makes them stable); values are `null` or `{}` until M2 |
| `.terraform.lock.hcl` | Provider lock file, committed (guardrail 11) |

M2 adds resources in files by concern, plus a local per-participant module (#44); #63 decides where stage 2 lives.
Nothing in this directory holds a secret, a real subscription or tenant ID, or a real backend value (guardrails 1
and 15): the examples use the all-zeros GUID and `example.com`.

## Versions

Verified 2026-12-14 on the Terraform registry and the provider documentation.

| Component | Constraint | Locked | Source |
|---|---|---|---|
| Terraform | `>= 1.13.0, < 2.0.0` | n/a | Range, not a pin. Validated with 1.13.5; the pinned toolchain version is in [`docs/versions.md`](../../docs/versions.md) |
| `hashicorp/azurerm` | `~> 5.16` | 5.16.0 | [Registry](https://registry.terraform.io/providers/hashicorp/azurerm/latest), [5.0 upgrade guide](https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/guides/5.0-upgrade-guide) |
| `azure/azapi` | `~> 2.14` | 2.14.0 | [Registry](https://registry.terraform.io/providers/Azure/azapi/latest) |

- `azurerm` 5.x changes the provider defaults: `resource_provider_registrations` is `none`, and `subscription_id` is
  needed for `plan` and `apply` but not for `validate`
  ([provider reference](https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs)). `providers.tf` sets
  `none` explicitly, so the facilitator registers the resource providers the landing zone needs before the first plan.
  M2 confirms the list.
- `providers.tf` sets `storage_use_azuread = true` (the default is `false`), so Storage Blob and Queue data-plane
  calls use Entra ID, not the account key (guardrail 7)
  ([provider reference](https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs)).
- `azapi` is declared for settings that `azurerm` doesn't expose. It is unused until a work item needs it, and each
  use cites its source in the PR (guardrail 10).
- `.terraform.lock.hcl` records hashes for `linux_amd64`, `linux_arm64`, `darwin_amd64`, `darwin_arm64` and
  `windows_amd64`, so the devcontainer, CI and facilitators' machines get the same selections. After changing a
  constraint, run `terraform init -upgrade -backend=false` and then `terraform providers lock` with those five
  `-platform` flags.

## Remote state (N-04)

The backend is `azurerm` with `use_azuread_auth = true` ([backend reference](https://developer.hashicorp.com/terraform/language/backend/azurerm),
[Learn: store Terraform state in Azure Storage](https://learn.microsoft.com/azure/developer/terraform/store-state-in-azure-storage)).
The storage account is a separate bootstrap account that this Terraform doesn't manage: the product owner creates
it once with a bootstrap script under guardrail 9, with shared key access disabled, versioning and soft delete on,
and a `CanNotDelete` lock. Storage Blob Data Contributor goes to the product owner and the deploy identity.

```text
cp backend.hcl.example backend.hcl      # fill in the account, container, key and tenant
terraform init -backend-config=backend.hcl
```

`backend.hcl` is ignored by Git. The account name is not a secret, but real values stay out of the repository.

**Local-state fallback.** If the remote backend isn't available, add an untracked `backend_override.tf`
(ignored by Git) that replaces it, and run `terraform init -reconfigure`:

```hcl
terraform {
  backend "local" {}
}
```

## Validate locally

No Azure sign-in is needed. These run locally for now; the CI job that enforces them (`terraform fmt -check`,
`terraform init -backend=false -lockfile=readonly` and `terraform validate`) ships in #14.

```text
terraform fmt -check -recursive
terraform init -backend=false
terraform validate
tflint
```

`variables.tf` carries a justified `tflint-ignore-file` for `terraform_unused_declarations`, because the inputs have
no consumers until M2. Remove it in #47 (M2-10) when the resources land. `checkov` joins in M2.

## Working rules

- Every Azure change is made with Terraform in the sandbox subscription only, from a saved plan
  (`terraform plan -out tfplan`, then `terraform apply tfplan`) that a person has reviewed and approved
  (guardrail 9). Confirm that `az account show` returns the subscription in `terraform.tfvars` first.
- `terraform destroy` and `az group delete` are human-only.
- The target state is keyless and private (guardrail 7), and every role assignment appears in
  `docs/architecture/rbac-matrix.md` (guardrail 8). The M2 resources implement both.

## To complete in M2

This README gains the sections that `SQUAD_BOOTSTRAP.md` §6 requires once the resources exist: prerequisites,
quotas (including the Flex Consumption regional memory quota for the cohort size, L-08), cost drivers, onboarding a
participant and human-only teardown.
