# ADR 0001: Azure resource naming

| | |
|---|---|
| **Status** | Proposed |
| **Date** | 2026-12-14 |
| **Product-owner decisions** | Q17–Q20, 2026-12-14 (see "Decisions (product owner, Q17–Q20)") |
| **Owner** | Lead / Migration Architect |
| **Reviewers** | Platform Engineer (naming), Lab Author (docs), Security & Identity Reviewer (identity and network names) |
| **Approver** | Product owner |
| **Applies to** | `infra/landing-zone/`, the reference app layer, `labcheck`, the lab docs and the decision cards |
| **Work item** | M0-17 |

## Context

The lab deploys one shared landing zone and a set of per-participant resources into one sandbox subscription
(`SQUAD_BOOTSTRAP.md` §6), and the reference app layer adds three function apps per participant (§5.2). Many
adopters run the same public lab in their own tenants, with the same default prefix (`bx`) and often the same
participant aliases (`p01`, `p02`, ...). Several of the resource types are named in a **global** namespace, so a
convention that ignores that collides at apply time, both between participants in one subscription and between
adopters in different tenants.

Fixed inputs:

- The fictional workload is Contoso's Batch Exchange, prefix `bx` (§0). The naming prefix is a customization point
  for adopters (§16), so it can't be hard-coded.
- Resource groups `rg-bx-shared` and `rg-bx-<alias>` (§6); function apps `func-bx-java`, `func-bx-node` and
  `func-bx-notify` (§5.2); three user-assigned managed identities per participant, "names per the naming ADR"
  (§6).
- Service Bus entities in the shared namespace are prefixed with the alias: queues `intake`, `validate`, `notify`;
  topic `batch-status` with subscriptions `release` and `audit` (§6, L-05). Cosmos DB database `<alias>` with
  containers `batches`, `records` and `leases` (§6).
- Data storage containers `landing`, `staged` and `releases`; one separate storage account for the Functions host
  and deployment packages (§5.1).
- Single region (`westus3`, L-08), sandbox only.

The tightest Azure rules (Microsoft Learn, [naming rules and restrictions][rules], unless another link is given):

| Resource | Scope of uniqueness | Length | Characters |
|---|---|---|---|
| Storage account | Global | 3–24 | Lowercase letters and digits only |
| Key vault | Global | 3–24 | Letters, digits and hyphens; starts with a letter; ends with a letter or digit; no consecutive hyphens |
| Function app (`Microsoft.Web/sites`) | Global; the default hostname changes shape with [secure unique default hostnames][unique-hostname] (§5) | 2–60 | Letters, digits and hyphens; can't start or end with a hyphen |
| Service Bus namespace | Global | 6–50 | Letters, digits and hyphens; starts with a letter; ends with a letter or digit; [can't end with `-sb` or `-mgmt`][sbns] |
| Cosmos DB account | Global | 3–44 | Lowercase letters, digits and hyphens; starts with a letter or digit |
| Container app | Resource group | 2–32 | Lowercase letters, digits and hyphens; starts with a letter; ends with a letter or digit |
| Log Analytics workspace | Resource group | 4–63 | Letters, digits and hyphens; starts and ends with a letter or digit |
| User-assigned managed identity | Resource group | 3–128 | Letters, digits, hyphens and underscores; starts with a letter or digit |
| Resource group | Subscription | 1–90 | Letters, digits, underscores, hyphens, periods and parentheses; can't end with a period |
| Service Bus queue or topic | Namespace | 1–260 | Letters, digits, periods, hyphens, underscores and slashes; starts and ends with a letter or digit |
| Service Bus topic subscription | Topic | 1–50 | Letters, digits, periods, hyphens and underscores; starts and ends with a letter or digit |
| Blob container | Storage account | 3–63 | Lowercase letters, digits and hyphens; starts with a letter or digit; no consecutive hyphens |
| Cosmos DB database or container | Account or database | Up to 255 ([Learn][cosmos-limits]) | — |
| Virtual network, subnet, NSG, public IP, Bastion, NIC, private endpoint | Resource group (subnet: virtual network) | 1–80 (virtual network and private endpoint: 2–64) | Letters, digits, underscores, periods and hyphens; starts with a letter or digit; ends with a letter, digit or underscore |
| Event Grid event subscription | Resource group | 3–64 | Letters, digits and hyphens |

Three more constraints shape the budget:

- **Function app host ID.** The Functions runtime derives the host ID from the first 32 characters of the app name.
  Apps that share a host storage account, have names longer than 32 characters and share the first 32 characters
  collide ([Learn: host ID considerations][hostid], [AZFD0004][azfd0004]). The reference shares one host storage
  account across a participant's three apps (§5.1).
- **Key Vault soft delete.** A deleted vault keeps its name, globally, for the retention period (7–90 days, 90 by
  default), and the name can't be reused until the vault is recovered or purged
  ([Learn: soft-delete overview][kv-soft-delete], [recovery][kv-recovery]).
- **Reserved words.** Names of resources with a public endpoint can't contain reserved words or trademarks, such as
  `azure`, `office` or `xbox`; can't contain `microsoft` or `windows` anywhere; and can't start with `login`
  ([Learn: reserved resource names][reserved]).

Learn also says not to put personal or confidential information in resource names
([Learn: Cosmos DB limits][cosmos-limits], [naming rules][rules]); guardrail 1 says the same for the repository.

## Decision drivers

1. Names fit every Azure rule above for every allowed prefix and alias, not just for the defaults.
2. Globally scoped names don't collide between participants or between adopters.
3. Re-applying Terraform produces the same names (idempotent), so no resource is replaced by a rename.
4. Changing the prefix (§16) breaks nothing that consumes the landing zone.
5. Names are readable in the portal, in role-assignment lists on shared resources and in KQL results.
6. Follow the Cloud Adoption Framework (CAF) [naming convention][caf-naming] and
   [resource abbreviations][caf-abbr] unless a rule above forces otherwise.

## Decision

### 1. Name grammar

```text
<type>-<prefix>-<scope>[-<role>][-<instance>][-<suffix>]    hyphenated form (default)
<type><prefix><scope><purpose><suffix>                      compact form (storage accounts only)
```

All names are lowercase, except the fixed name `AzureBastionSubnet`. Learn treats names as case-insensitive and
may return a different casing ([naming rules][rules]); lowercase everywhere avoids casing drift in Terraform plans
and KQL joins.

| Token | Meaning | Rule | Default or values |
|---|---|---|---|
| `type` | CAF abbreviation for the resource type ([Learn][caf-abbr]) | Tables in §3 | `rg`, `func`, `st`, `kv`, ... |
| `prefix` | Workload prefix: the Terraform input `name_prefix` | `^[a-z][a-z0-9]{1,3}$` (2–4 characters) | `bx` |
| `scope` | `shared` or a one-word use for landing-zone resources; otherwise the participant alias | Alias: `^[a-z][a-z0-9]{1,9}$` (2–10 characters) | `shared`, `nat`, `jump`, `partner`; `p01`, `p02`, ... |
| `role` | Logical function-app role, plus `deploy` for the deployment identity | Fixed set | `java`, `node`, `notify`, `deploy` |
| `instance` | Two-digit instance number, only where a resource repeats | `^[0-9]{2}$` | `01`, `02`, ... |
| `purpose` | Storage-account purpose code (compact form only) | 1–3 characters | `d` data, `h` Functions host and deployment, `tf` Terraform state |
| `suffix` | Uniqueness suffix, on globally scoped names only | `^[0-9a-f]{4}$` | First 4 hex characters of `sha256(lower(subscription_id))` |

**Prefix.** Every `bx` in a resource name is `<prefix>`, the value of `name_prefix`, default `bx`; the docs show
names with the default. This follows from §16 (the prefix is a customization point). The prefix carries no
environment or region: the lab has one environment (sandbox) and one region (L-08). An adopter who runs more than
one landing zone in a subscription gives each its own prefix.

**Alias.** Lowercase letters and digits only, starting with a letter. No hyphens, so the alias is a single token in
hyphenated names and is valid inside a storage account name. The alias must not be `shared`, must not be or
contain a reserved word ([Learn][reserved]) and must not start with `login`. Aliases are **non-identifying**
(`p01`, `p02`, ...; Q19): they appear in resource names, logs and screenshots, so they never contain a person's name,
email or employee ID. The facilitator keeps the alias-to-person mapping outside the repository.

**Suffix.** Only globally scoped resources carry it: storage accounts, key vaults, function apps, the Service Bus
namespace, the Cosmos DB account and, if N-05's hosting choice is App Service, the partner simulator's web app. It
is derived, not random (Q18): `substr(sha256(lower(var.subscription_id)), 0, 4)`. It is therefore known at plan time,
stable across applies, the same for every participant in a subscription and different between adopters'
subscriptions (a 1-in-65,536 chance that two subscriptions share it; the prefix and alias must then also match for
a collision). Hex digits can't form `-sb` or `-mgmt`, so the Service Bus namespace rule always holds. An optional
`name_suffix` input, validated with the same pattern, overrides it when a name is taken anyway. The landing zone
exposes the value as an output; the app layer reads it from there and never recomputes it. The Terraform state
bootstrap script (N-04), which runs before the landing zone exists, computes the same value from the same
lowercase subscription ID.

The suffix and its `name_suffix` override are a **collision mechanism, not a security boundary**. They are 16 bits
derived from a value that isn't secret, so anyone who knows the subscription ID can compute them, and a squatter
can take a name first. The override recovers from a taken name. Protection against hostname takeover comes from
secure unique default hostnames (§5), not from the suffix.

### 2. Logical names and physical names

`func-bx-java`, `func-bx-node` and `func-bx-notify` in the bootstrap, the decision cards and the diagrams are
**logical names**: they name a role, not a resource (Q20). A function app name is global, so every participant's
physical app name adds the alias and the suffix: `func-bx-p01-java-7c2e`. The docs keep using the logical names
where they mean the role.

Consumers never construct a physical name. The landing zone (and later the app layer) publishes names and IDs as
Terraform outputs **keyed by role** (`java`, `node`, `notify`), not by resource name, so changing the prefix or
suffix changes values, never keys. For the landing-zone outputs contract (M2-09) this means, per alias:

- the resource group name;
- `identities.<role>`: name, resource ID, client ID and principal ID;
- the Service Bus entity names (queues, topic, subscriptions) and the Cosmos DB database name;

and, at the top level, `name_prefix` and `name_suffix`.

`labcheck` and the docs read those outputs, or search a resource group by resource type; they don't assemble
names. A participant's skill-generated IaC (Module 5) may use its own names: this ADR binds the landing zone, the
reference app layer, `labcheck` and the docs, not the participant's choices.

### 3. Names by resource

Examples use the default prefix `bx`, alias `p01` and an illustrative suffix `7c2e`.

**Shared, in `rg-<prefix>-shared` (landing zone):**

| Resource | CAF abbreviation | Pattern | Example |
|---|---|---|---|
| Resource group | `rg` | `rg-<prefix>-shared` | `rg-bx-shared` |
| Virtual network | `vnet` | `vnet-<prefix>-shared` | `vnet-bx-shared` |
| Subnets (children of the virtual network) | `snet` | `snet-<use>`; Bastion's must be `AzureBastionSubnet` ([Learn][bastion-subnet]) | `snet-pep`, `snet-jumpbox`, `snet-runner`, `AzureBastionSubnet` |
| Network security group | `nsg` | `nsg-<prefix>-<subnet use>` | `nsg-bx-pep`, `nsg-bx-p01-int` |
| NAT gateway | `ng` | `ng-<prefix>-shared` | `ng-bx-shared` |
| Public IP address | `pip` | `pip-<prefix>-<use>` | `pip-bx-nat`, `pip-bx-bastion` |
| Azure Bastion | `bas` | `bas-<prefix>-shared` | `bas-bx-shared` |
| Jumpbox virtual machine (Linux) | `vm` | `vm-<prefix>-jump-<instance>` | `vm-bx-jump-01` |
| Jumpbox NIC and OS disk | `nic`, `osdisk` | `<type>-<vm name>` | `nic-vm-bx-jump-01`, `osdisk-vm-bx-jump-01` |
| Private DNS zone | — | The `privatelink.*` zone name Learn prescribes ([Learn][pe-dns]) | `privatelink.servicebus.windows.net` |
| Private DNS zone virtual network link | — | `link-<virtual network name>` | `link-vnet-bx-shared` |
| Log Analytics workspace | `log` | `log-<prefix>-shared` | `log-bx-shared` |
| Service Bus namespace | `sbns` | `sbns-<prefix>-shared-<suffix>` | `sbns-bx-shared-7c2e` |
| Cosmos DB for NoSQL account | `cosno` | `cosno-<prefix>-shared-<suffix>` | `cosno-bx-shared-7c2e` |
| Partner simulator on Container Apps (N-05) | `cae`, `ca` | `cae-<prefix>-shared`, `ca-<prefix>-partner` | `cae-bx-shared`, `ca-bx-partner` |
| Partner simulator on App Service (N-05) | `asp`, `app` | `asp-<prefix>-partner`, `app-<prefix>-partner-<suffix>` | `asp-bx-partner`, `app-bx-partner-7c2e` |
| Private endpoint | `pep` | `pep-<target resource name>-<subresource>` | `pep-sbns-bx-shared-7c2e-namespace` |
| Private endpoint NIC | `nic` | `nic-<private endpoint name>` | `nic-pep-sbns-bx-shared-7c2e-namespace` |

**Per participant, in `rg-<prefix>-<alias>`:**

| Resource | CAF abbreviation | Pattern | Example | Created by |
|---|---|---|---|---|
| Resource group | `rg` | `rg-<prefix>-<alias>` | `rg-bx-p01` | Landing zone |
| Integration subnet (in the shared virtual network) | `snet` | `snet-<alias>-int`, or `snet-<alias>-<role>` if an app gets its own | `snet-p01-int` | Landing zone |
| User-assigned managed identity, one per app | `id` | `id-<prefix>-<alias>-<role>` | `id-bx-p01-java`, `id-bx-p01-node`, `id-bx-p01-notify` | Landing zone |
| Deployment identity (§5.3) | `id` | `id-<prefix>-<alias>-deploy` | `id-bx-p01-deploy` | Decided in M2 or M4 |
| Function app | `func` | `func-<prefix>-<alias>-<role>-<suffix>` | `func-bx-p01-notify-7c2e` | App layer |
| Flex Consumption plan (one app per plan, [Learn][flex-considerations]) | `asp` | `asp-<prefix>-<alias>-<role>` | `asp-bx-p01-notify` | App layer |
| Data storage account | `st` | `st<prefix><alias>d<suffix>` | `stbxp01d7c2e` | App layer |
| Functions host and deployment storage account | `st` | `st<prefix><alias>h<suffix>` | `stbxp01h7c2e` | App layer |
| Key vault | `kv` | `kv-<prefix>-<alias>-<suffix>` | `kv-bx-p01-7c2e` | App layer |
| Application Insights | `appi` | `appi-<prefix>-<alias>` | `appi-bx-p01` | App layer |
| Event Grid system topic (on the data account) | `egst` | `egst-<prefix>-<alias>` | `egst-bx-p01` | App layer |
| Event Grid event subscription | `evgs` | `evgs-<prefix>-<alias>-intake` | `evgs-bx-p01-intake` | App layer |

If a later decision gives each app its own host storage account, its purpose code is `h` plus a two-letter role
code (`hjv`, `hnd`, `hnt`), for example `stbxp01hnt7c2e`.

**Child names** (unique within their parent, so no prefix or suffix):

| Child | Pattern | Example |
|---|---|---|
| Service Bus queues (shared namespace) | `<alias>-<queue>` | `p01-intake`, `p01-validate`, `p01-notify` |
| Service Bus topic (shared namespace) | `<alias>-batch-status` | `p01-batch-status` |
| Service Bus topic subscriptions | Unprefixed: the topic is already per participant | `release`, `audit` |
| Cosmos DB database (shared account) | `<alias>` | `p01` |
| Cosmos DB containers | Fixed | `batches`, `records`, `leases` |
| Data blob containers | Fixed | `landing`, `staged`, `releases` |
| Flex Consumption deployment containers (host account) | `deploy-<role>` | `deploy-java`, `deploy-node`, `deploy-notify` |
| Functions inside an app | The AWS function name without `bx-` | `intake-splitter`, `notify-sender` |

The separator between alias and entity is a hyphen, not a period or a slash. The alias has no hyphens, so
`p01-intake` splits unambiguously, and a slash would add path segments to the entity's resource ID, which is the
scope of its role assignments (§6).

### 4. Length budget

The worst case uses the longest allowed tokens: prefix `labx` (4), alias `p000000042` (10, the `p01` form at its
maximum length), role `notify` (6) and suffix `9f3c` (4).

| Resource | Worst-case name | Arithmetic | Limit | Headroom |
|---|---|---|---|---|
| Storage account, data | `stlabxp000000042d9f3c` | 2 + 4 + 10 + 1 + 4 = 21 | 24 | 3 |
| Storage account, per-app host (reserved) | `stlabxp000000042hnt9f3c` | 2 + 4 + 10 + 3 + 4 = 23 | 24 | 1 |
| Storage account, Terraform state (N-04) | `stlabxtf9f3c` | 2 + 4 + 2 + 4 = 12 | 24 | 12 |
| Key vault | `kv-labx-p000000042-9f3c` | 3 + 4 + 1 + 10 + 1 + 4 = 23 | 24 | 1 |
| Function app | `func-labx-p000000042-notify-9f3c` | 5 + 4 + 1 + 10 + 1 + 6 + 1 + 4 = 32 | 32 (host ID); 60 | 0; 28 |
| Service Bus namespace | `sbns-labx-shared-9f3c` | 5 + 4 + 1 + 6 + 1 + 4 = 21 | 50 | 29 |
| Cosmos DB account | `cosno-labx-shared-9f3c` | 6 + 4 + 1 + 6 + 1 + 4 = 22 | 44 | 22 |
| Container app | `ca-labx-partner` | 3 + 4 + 1 + 7 = 15 | 32 | 17 |
| Service Bus topic | `p000000042-batch-status` | 10 + 1 + 12 = 23 | 260 | 237 |
| Private endpoint, function app | `pep-func-labx-p000000042-notify-9f3c-sites` | 4 + 32 + 1 + 5 = 42 | 64 | 22 |
| Function app default hostname, first DNS label (§5) | `func-labx-p000000042-notify-9f3c-<16-character hash>` | 32 + 1 + 16 = 49 | 63 | 14 |

The longest function app name is exactly 32 characters, so the runtime never truncates a host ID. Because the role
comes before the suffix, the three apps that share a host storage account would differ within their first 32
characters anyway. The key vault and the per-app host storage account have one character to spare, which is why
the prefix stops at 4 characters and the alias at 10.

That is tighter than the landing-zone skeleton's current validations (prefix 2–8, alias 2–12; Q17). With an
8-character prefix and a 12-character alias, `st` + 8 + 12 = 22 leaves 2 of the 24 characters for both the purpose
code and the suffix, and the key vault needs 3 + 8 + 1 + 12 = 24 characters before any suffix. Dropping the key
vault's hyphens would buy 2 characters, but it would make the vault the only hyphen-free name besides storage
accounts, which storage forces.

### 5. Function app default hostnames

Every function app, and the partner simulator's web app if N-05 chooses App Service, **MUST** be created with
[secure unique default hostnames][unique-hostname], with the hash scope **`NoReuse`**.

- **Property.** `properties.autoGeneratedDomainNameLabelScope = "NoReuse"` on `Microsoft.Web/sites`, API version
  2024-04-01 or later ([template reference][arm-sites], [change log][arm-sites-changelog]). The allowed values are
  `TenantReuse`, `SubscriptionReuse`, `ResourceGroupReuse` and `NoReuse`. The portal turns the feature on by default,
  but ARM, the REST API and therefore Terraform must opt in on the create request. The setting applies only at
  creation; an existing app can't be switched to it.
- **Terraform.** `azurerm` 5.16's [`azurerm_function_app_flex_consumption`][azurerm-flex] has no argument for the
  property, so the app layer creates each function app with [`azapi_resource`][azapi-resource] (`azapi` ~> 2.14,
  type `Microsoft.Web/sites@2025-03-01`, with `functionAppConfig` for Flex Consumption) and sets the property in
  the create body. The app must not be created with `azurerm` and patched later with `azapi_update_resource`,
  because the property has no effect after creation. This is an `azapi` use that `infra/landing-zone/versions.tf`
  allows ("settings that azurerm does not expose yet"); this section is its Learn and registry source. When
  `azurerm` gains an argument, moving the app to it needs a `moved`/import plan that doesn't re-create the app.
- **Shape and length.** The default hostname becomes `<app name>-<hash>.<region>.azurewebsites.net` and the
  SCM endpoint `<app name>-<hash>.scm.<region>.azurewebsites.net`, where `<hash>` is 16 characters and `<region>`
  is a region label such as `westus3-01` ([Learn][unique-hostname]). For example, `func-bx-p01-java-7c2e` gets
  `func-bx-p01-java-7c2e-<hash>.westus3-01.azurewebsites.net`. The first DNS label is at most 32 + 1 + 16 = 49
  characters (§4), within the 63-character DNS label limit. With the region label `westus3-01`, the whole hostname
  is at most 49 + 1 + 10 + 1 + 17 = 78 characters (82 for the SCM endpoint), within the 253-character DNS name
  limit. Learn says not to depend on the region-number part, and the hash isn't known until the app exists, so
  nothing constructs a hostname: consumers read `properties.defaultHostName` from the app-layer outputs.
- **Why `NoReuse`.** With `NoReuse` a deleted app's hostname is never issued again, to anyone, including this
  subscription. That rules out takeover of any leftover DNS record or configuration that still points at it. The
  benefit of the reuse scopes, a stable hostname across re-creation or across subscriptions, isn't needed: the lab
  has no custom domains and reads hostnames from outputs. The cost is that a re-created app gets a new hostname, so
  anything that pinned the old one re-reads the outputs.
- **To verify in the M4 spike**, before the app layer is built:
  - Flex Consumption accepts the property. Learn says the feature is generally available for function apps and
    applies "on all supported SKUs", but it doesn't list those SKUs or name Flex Consumption.
  - The private endpoint's `privatelink.azurewebsites.net` records resolve the unique hostname.

  If Flex Consumption rejects the property, this ADR records the gap and the lab falls back on App Service's
  default name reservation, which keeps a deleted app's hostname for the owning tenant
  ([Learn][unique-hostname]). The lab also never points a custom-domain CNAME at a lab app, and never reuses a
  deleted app's name in another tenant. A follow-up then tracks the feature for Flex Consumption.

## Options considered

**Prefix fixed or configurable.** A fixed `bx` would let the docs and `labcheck` hard-code names, but §16 makes the
prefix a customization point. Chosen: configurable, with role-keyed outputs so consumers don't depend on it.

**Uniqueness on global names.**

| Option | For | Against |
|---|---|---|
| None (prefix and alias only) | Shortest, most readable | Two adopters with the default `bx` and alias `p01` collide on every global name |
| `random_string` kept in Terraform state | Unique; re-creating a deleted key vault gets a new name, avoiding the soft-delete clash | Lost with the state; differs per root module unless passed along; unknown until apply |
| Facilitator-supplied cohort code | Readable | Adopters pick the same codes; one more input to get wrong |
| **Hash of the subscription ID, overridable (chosen)** | Deterministic, known at plan time, no state; differs per adopter | Re-creating a deleted key vault in the same subscription meets its soft-deleted twin (see Consequences); 16 bits only |

**Component order.** CAF's examples combine type, workload, environment, region and instance. The lab has one
environment and one region, so those tokens would spend scarce storage and key vault characters on constants.
Chosen: type, prefix, scope, role, instance, suffix. An adopter who runs several regions or environments adds a
token and re-checks §4.

**Identity names.** Naming identities after their apps (`func-bx-java`) reads well in the bootstrap, but it makes
the identity and the app indistinguishable in role-assignment lists, and it would carry the app's global-name
suffix for no reason (identities are resource-group scoped). Chosen: CAF `id`, with the alias included so that role
assignments on the shared Service Bus namespace and Cosmos DB account show whose identity they belong to.

## Consequences

- Every name fits its Azure rule for every allowed prefix and alias (§4). The validation patterns for `name_prefix`
  and participant aliases become `^[a-z][a-z0-9]{1,3}$` and `^[a-z][a-z0-9]{1,9}$` (Q17), plus a reserved-alias check
  (`shared`, the reserved words and a `login` start).
- Global names don't collide between adopters, and re-applies don't rename anything.
- Outputs are keyed by role, so renaming the prefix changes values, never output keys.
- **Key vault re-creation.** Because the name is deterministic, re-creating a participant's vault within the
  retention period clashes with the soft-deleted vault. The app layer recovers it (the `azurerm` provider's
  `recover_soft_deleted_key_vaults` feature) rather than purging; a purge is permanent deletion and stays a human
  decision under guardrail 9. The retention period (7–90 days) can't be changed after creation, and purge
  protection, once on, can't be turned off and blocks the name for the whole retention period
  ([Learn][kv-soft-delete], [recovery][kv-recovery]). The purge-protection setting, the retention period and the
  recovery and name-reuse runbook are an open security decision, tracked in [#69][issue-69] (owner: Security &
  Identity Reviewer; decision: product owner). It must be settled before the app-layer key vault is implemented,
  and purge protection isn't turned off just to make sandbox teardown easier.
- **Function apps are created through `azapi`.** Secure unique default hostnames (§5) need a create-time property
  that `azurerm` 5.16 doesn't expose, so the app layer uses `azapi_resource` for `Microsoft.Web/sites`, and
  hostnames are read from outputs, never assembled.
- **Function code reads entity names from settings.** Queue and topic names carry the alias, so the reference
  functions take them from app settings (binding expressions such as `%INTAKE_QUEUE_NAME%`), never from literals.
- Physical names are longer than the bootstrap's shorthand. The first time a module mentions an app, the docs say
  "`func-bx-java` (physical name `func-bx-<alias>-java-<suffix>`)".

## Validation

- Every example and worst-case name above was checked against the rule table for length and character set; §4
  shows the arithmetic.
- In M2, `terraform plan` for the two test participants (`p01`, `p02`) evaluates the input validations and shows
  every name, and the plan review (guardrail 9) checks them against this ADR before apply.
- To verify in M2 or M4: Learn's naming-rules page doesn't list Event Grid system topics or NAT gateways. The
  patterns above stay within the 3–50 characters Event Grid allows for topics and the 1–80 characters allowed for
  other network resources.
- To verify in the M4 spike: Flex Consumption accepts `autoGeneratedDomainNameLabelScope`, and private DNS
  resolves the unique hostname (§5).

## Decisions (product owner, Q17–Q20)

The product owner answered the open naming questions on 2026-12-14. This ADR stays Proposed until its reviews pass.

1. **Q17: Length caps.** `name_prefix` is 2–4 characters (`^[a-z][a-z0-9]{1,3}$`) and participant aliases are
   2–10 characters (`^[a-z][a-z0-9]{1,9}$`), as §4 requires. The landing-zone validations (still 2–8 and 2–12)
   change in a follow-up.
2. **Q18: Uniqueness suffix.** Global names carry 4 hex characters taken from `sha256(lower(subscription_id))`,
   with a `name_suffix` input that overrides it (§1).
3. **Q19: Non-identifying aliases.** Neutral aliases in the form `p01`, `p02`, ... are the documented form. The
   facilitator keeps the alias-to-person mapping outside the repository.
4. **Q20: Bootstrap wording.** `func-bx-java`, `func-bx-node` and `func-bx-notify` name roles, not literal
   resource names (§2). `SQUAD_BOOTSTRAP.md` §5.2 and §6 are clarified in a separate change, not in this ADR's
   change.

## References

- [Define your naming convention (CAF)][caf-naming]
- [Abbreviation recommendations for Azure resources (CAF)][caf-abbr]
- [Naming rules and restrictions for Azure resources][rules]
- [Resolve errors for reserved resource names][reserved]
- [Storage considerations for Azure Functions: host ID considerations][hostid]
- [AZFD0004: Host ID collision][azfd0004]
- [Azure Functions Flex Consumption plan: considerations][flex-considerations]
- [Secure unique default hostnames (App Service and Functions)][unique-hostname]
- [Azure Key Vault soft-delete overview][kv-soft-delete]
- [Azure Key Vault recovery management with soft delete and purge protection][kv-recovery]
- [Service Bus quickstart: create a namespace (name rules)][sbns]
- [Azure Cosmos DB service quotas and default limits][cosmos-limits]
- [Azure Bastion configuration settings: subnet][bastion-subnet]
- [Azure Private Endpoint private DNS zone values][pe-dns]
- [Microsoft.Web/sites template reference (`autoGeneratedDomainNameLabelScope`)][arm-sites]
- [Microsoft.Web/sites API version change log][arm-sites-changelog]
- [Terraform registry: `azurerm_function_app_flex_consumption` (azurerm 5.16.0)][azurerm-flex]
- [Terraform registry: `azapi_resource` (azapi 2.14.0)][azapi-resource]
- [Decision: Key Vault purge protection and soft-delete retention for lab vaults (#69)][issue-69]

[caf-naming]: https://learn.microsoft.com/azure/cloud-adoption-framework/ready/azure-best-practices/resource-naming
[caf-abbr]: https://learn.microsoft.com/azure/cloud-adoption-framework/ready/azure-best-practices/resource-abbreviations
[rules]: https://learn.microsoft.com/azure/azure-resource-manager/management/resource-name-rules
[reserved]: https://learn.microsoft.com/azure/azure-resource-manager/troubleshooting/error-reserved-resource-name
[hostid]: https://learn.microsoft.com/azure/azure-functions/storage-considerations#host-id-considerations
[azfd0004]: https://learn.microsoft.com/azure/azure-functions/errors-diagnostics/diagnostic-events/azfd0004
[flex-considerations]: https://learn.microsoft.com/azure/azure-functions/flex-consumption-plan#considerations
[unique-hostname]: https://learn.microsoft.com/azure/app-service/reference-dangling-subdomain-prevention
[kv-soft-delete]: https://learn.microsoft.com/azure/key-vault/general/soft-delete-overview
[kv-recovery]: https://learn.microsoft.com/azure/key-vault/general/key-vault-recovery
[sbns]: https://learn.microsoft.com/azure/service-bus-messaging/service-bus-quickstart-portal
[cosmos-limits]: https://learn.microsoft.com/azure/cosmos-db/concepts-limits
[bastion-subnet]: https://learn.microsoft.com/azure/bastion/configuration-settings#subnet
[pe-dns]: https://learn.microsoft.com/azure/private-link/private-endpoint-dns
[arm-sites]: https://learn.microsoft.com/azure/templates/microsoft.web/sites
[arm-sites-changelog]: https://learn.microsoft.com/azure/templates/microsoft.web/change-log/sites
[azurerm-flex]: https://registry.terraform.io/providers/hashicorp/azurerm/5.16.0/docs/resources/function_app_flex_consumption
[azapi-resource]: https://registry.terraform.io/providers/Azure/azapi/2.14.0/docs/resources/resource
[issue-69]: https://github.com/rob-mckenna/lambda-to-functions-migration/issues/69
