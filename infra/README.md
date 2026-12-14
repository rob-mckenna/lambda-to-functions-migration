# Infrastructure

*The landing zone is a Terraform skeleton for now; its resources arrive in M2.*

| Path | Contents |
|---|---|
| [`landing-zone/`](landing-zone/) | Terraform for the private sandbox landing zone, applied by the facilitator once per sandbox subscription: shared network, private DNS, Service Bus, Cosmos DB, Log Analytics, Bastion and jumpbox, and per-participant resources |

Participants' application-layer Terraform is not here: they generate it during the lab, and the reference version
lives on the `solution` branch.

Every Azure change is made with Terraform in the sandbox subscription only, from a saved plan
(`terraform plan -out tfplan`, then `terraform apply tfplan`) that a person has reviewed and approved.
