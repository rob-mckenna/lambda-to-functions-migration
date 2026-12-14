# Output stubs. Provisional names from SQUAD_BOOTSTRAP.md §6, consumed by the docs, labcheck and the reference app layer; #46 makes them stable.
# They return null (or an empty map) until the M2 resources exist; each M2 work item replaces its stub with a real value.

output "vnet_id" {
  description = "Resource ID of the shared virtual network."
  value       = null
}

output "subnet_ids" {
  description = "Subnet resource IDs of the shared network, keyed by role (private endpoints, jumpbox, Bastion, runner, participant integration subnets)."
  value       = {}
}

output "private_dns_zone_ids" {
  description = "Private DNS zone resource IDs, keyed by private endpoint type."
  value       = {}
}

output "servicebus_namespace_id" {
  description = "Resource ID of the shared Service Bus Premium namespace."
  value       = null
}

output "servicebus_namespace_fqdn" {
  description = "Fully qualified domain name of the shared Service Bus namespace."
  value       = null
}

output "cosmos_account_id" {
  description = "Resource ID of the shared Cosmos DB for NoSQL account."
  value       = null
}

output "cosmos_endpoint" {
  description = "Endpoint of the shared Cosmos DB account."
  value       = null
}

output "log_analytics_workspace_id" {
  description = "Resource ID of the shared Log Analytics workspace."
  value       = null
}

output "nat_egress_ip" {
  description = "Public IP address of the NAT gateway, the only address the partner simulator allows."
  value       = null
}

output "partner_simulator_url" {
  description = "HTTPS URL of the partner simulator."
  value       = null
}

output "jumpbox_access_instructions" {
  description = "How a participant reaches the jumpbox through Bastion."
  value       = null
}

output "participants" {
  description = "Per participant, keyed by alias: the resource group name and the three function-app identities keyed by role (java, node, notify), each with its resource ID, client ID and principal ID."
  value       = {}
}
