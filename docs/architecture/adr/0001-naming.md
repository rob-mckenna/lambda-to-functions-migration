# ADR 0001: Azure resource naming

| | |
|---|---|
| **Status** | Accepted by the product owner, 2026-12-14 |
| **Date** | 2026-12-14 |
| **Product-owner decisions** | Q17–Q20, Q26, Q30 and Q31, 2026-12-14 (see "Decisions (product owner)") |
| **Owner** | Lead / Migration Architect |
| **Reviewers** | Platform Engineer (naming), Lab Author (docs), Security & Identity Reviewer (identity and network names) |
| **Approver** | Product owner |
| **Applies to** | `infra/landing-zone/`, the Terraform state bootstrap script, the reference app layer, `labcheck`, the lab docs and the decision cards |
| **Work item** | [#17][issue-17] |

Section signs (§1–§5) refer to sections of this ADR. Every outside constraint the ADR relies on is restated in
Context, so the ADR stands on its own.

## Context

The lab deploys one shared landing zone and a set of per-participant resources into one sandbox subscription, and
the reference app layer adds three function apps per participant. Many adopters run the same public lab in their
own tenants, with the same default prefix (`bx`) and often the same participant aliases (`p01`, `p02`, ...).
Several of the resource types are named in a **global** namespace, so a convention that ignores that collides at
apply time, both between participants in one subscription and between adopters in different tenants.

Fixed inputs:

- The fictional workload is Contoso's Batch Exchange, prefix `bx`. The naming prefix is a customization point for
  adopters, so it can't be hard-coded.
- Resource groups `rg-bx-shared` and `rg-bx-<alias>`. The reference app layer has three function app roles,
  `func-bx-java`, `func-bx-node` and `func-bx-notify`. The landing zone creates one user-assigned managed identity
  per app role and participant, and this ADR names them.
- Service Bus entities in the shared namespace are prefixed with the alias: queues `intake`, `validate`, `notify`;
  topic `batch-status` with subscriptions `release` and `audit`. Cosmos DB database `<alias>` in the shared account,
  with containers `batches`, `records` and `leases`.
- Data storage containers `landing`, `staged` and `releases`; one separate storage account for the Functions host
  and deployment packages.
- The partner simulator runs on Azure Container Apps or App Service. The hosting choice is made later, so §3 names
  both.
- Terraform state lives in a separate storage account that a state bootstrap script creates before the landing
  zone exists, outside the landing zone's Terraform.
- Single region (`westus3`) and a single sandbox environment.
- Destructive or irreversible changes, such as a purge or a rename of applied resources, need explicit human
  approval after a plan review.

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
  account across a participant's three apps.
- **Key Vault soft delete.** A deleted vault keeps its name, globally, for the retention period (7–90 days, 90 by
  default), and the name can't be reused until the vault is recovered or purged
  ([Learn: soft-delete overview][kv-soft-delete], [recovery][kv-recovery]).
- **Reserved words.** Resources with an accessible endpoint, such as a fully qualified domain name, can't use
  reserved words or trademarks in their names. Azure checks the name when the resource is created, even if the
  endpoint isn't enabled ([Learn: reserved resource name errors][reserved]). Learn's list has three match modes:
  - **Whole word:** `ACCESS`, `APP_CODE`, `APP_THEMES`, `APP_DATA`, `APP_GLOBALRESOURCES`, `APP_LOCALRESOURCES`,
    `APP_WEBREFERENCES`, `APP_BROWSERS`, `AZURE`, `BING`, `BIZSPARK`, `BIZTALK`, `CORTANA`, `DIRECTX`, `DOTNET`,
    `DYNAMICS`, `EXCEL`, `EXCHANGE`, `FOREFRONT`, `GROOVE`, `HOLOLENS`, `HYPERV`, `KINECT`, `LYNC`, `MSDN`, `O365`,
    `OFFICE`, `OFFICE365`, `ONEDRIVE`, `ONENOTE`, `OUTLOOK`, `POWERPOINT`, `SHAREPOINT`, `SKYPE`, `VISIO`,
    `VISUALSTUDIO`, `WEB.CONFIG`, `XBOX`.
  - **Whole word or substring anywhere in the name:** `MICROSOFT`, `WINDOWS`.
  - **Start of the name only** (allowed later in the name): `LOGIN`.

Learn also says not to put personal or confidential information in resource names
([Learn: Cosmos DB limits][cosmos-limits], [naming rules][rules]). The lab applies the same rule to everything in
its repository.

## Decision drivers

1. Names fit every Azure rule above for every allowed prefix and alias, not just for the defaults.
2. Globally scoped names don't collide between participants or between adopters.
3. Re-applying Terraform produces the same names (idempotent), so no resource is replaced by a rename.
4. Changing the prefix breaks nothing that consumes the landing zone.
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
| `prefix` | Workload prefix: the Terraform input `name_prefix` | `^[a-z][a-z0-9]{1,3}$` (2–4 characters), not a reserved word | `bx` |
| `scope` | `shared` or a one-word use for landing-zone resources; otherwise the participant alias | Alias: `^[a-z][a-z0-9]{1,9}$` (2–10 characters), not `shared`, `tfstate` or a reserved word | `shared`, `nat`, `jump`, `partner`, `tfstate`; `p01`, `p02`, ... |
| `role` | Logical function-app role, plus `deploy` for the deployment identity (reserved, §2) | Fixed set | `java`, `node`, `notify`, `deploy` |
| `instance` | Two-digit instance number, only where a resource repeats | `^[0-9]{2}$` | `01`, `02`, ... |
| `purpose` | Storage-account purpose code (compact form only) | 1–3 characters | `d` data, `h` Functions host and deployment, `tf` Terraform state |
| `suffix` | Uniqueness suffix, on globally scoped names only | `^[0-9a-f]{4}$` | First 4 hex characters of `sha256(lower(subscription_id))` |

**Prefix.** Every `bx` in a resource name is `<prefix>`, the value of `name_prefix`, default `bx`; the docs show
names with the default. The prefix is a customization point for adopters. It carries no environment or region: the
lab has one environment (sandbox) and one region. An adopter who runs more than one landing zone in a subscription
gives each its own prefix. The prefix must not be a reserved whole word; within 2–4 characters that rejects `bing`,
`lync`, `msdn`, `o365` and `xbox`.

**Alias.** Lowercase letters and digits only, starting with a letter. No hyphens, so the alias is a single token in
hyphenated names and is valid inside a storage account name. Aliases are **non-identifying** (`p01`, `p02`, ...;
Q19): they appear in resource names, logs and screenshots, so they never contain a person's name, email or
employee ID. The facilitator keeps the alias-to-person mapping outside the repository.

**Reserved-word checks.** The prefix and the alias are checked against Learn's list in its three match modes
(Context, [Learn][reserved]), case-insensitively:

- Neither token may equal a whole word. Whole words that contain `_` or `.` can't match a token that passes the
  regex, so only the others matter.
- The alias must not contain `microsoft` or `windows`. Storage account names join the prefix and the alias with
  nothing between them, so the check also runs on `<prefix><alias>`: prefix `win` and alias `dows01` would
  otherwise form `stwindows01d7c2e`. The prefix alone is too short to contain either word.
- The alias must not start with `login`, and must not be `shared` or `tfstate`: they would plan the existing
  resource groups `rg-<prefix>-shared` and `rg-<prefix>-tfstate`.

Terraform copies the list from the Learn page into a local. Each variable validation must refer to its own
variable, so the prefix check sits in `name_prefix`'s validation, and the alias check in the `participants`
validation, which may also refer to the local list and `var.name_prefix`. Azure has the last word at creation: a
`ReservedResourceName` error at apply means the list or a token needs to change.

**Suffix.** Only globally scoped resources carry it: storage accounts, key vaults, function apps, the Service Bus
namespace, the Cosmos DB account and, if the partner simulator is hosted on App Service, its web app. It
is derived, not random (Q18): `substr(sha256(lower(var.subscription_id)), 0, 4)`. It is therefore known at plan time,
stable across applies, the same for every participant in a subscription and different between adopters'
subscriptions (a 1-in-65,536 chance that two subscriptions share it; the prefix and alias must then also match for
a collision). Hex digits can't form `-sb` or `-mgmt`, so the Service Bus namespace rule always holds. An optional
`name_suffix` input, validated with the same pattern, overrides it when a name is taken anyway. The landing zone
exposes the value as an output; the app layer reads it from there and never recomputes it. The Terraform state
bootstrap script, which runs before the landing zone exists, computes the same value from the same subscription ID,
or takes the same `name_suffix` override.

**Suffix input and test vector.** The hash input is the subscription ID, lowercased, encoded as UTF-8, with no
surrounding whitespace and no trailing newline or carriage return. The suffix is the first 4 characters of the
lowercase hex digest. The state bootstrap script and its test must reproduce this vector:

| Input (exact bytes) | SHA-256, first 16 hex characters | Suffix |
|---|---|---|
| `00000000-0000-0000-0000-000000000000`, no newline | `12b9377cbe7e5c94` | `12b9` (correct) |
| The same, followed by LF | — | `2b26` (wrong) |
| The same, followed by CRLF | — | `333b` (wrong) |

The vector has no letters, so it doesn't exercise the lowercasing step; the script's test covers that with an
uppercase input it builds at runtime.

A trailing newline is the usual mistake: `echo` adds one, and `az account show --query id -o tsv` returns CRLF
under Git Bash on Windows. PowerShell's hash helpers return uppercase hex, which fails `^[0-9a-f]{4}$`. Trim the
input and lowercase the output, for example in PowerShell 7:

```powershell
$id = $subscriptionId.Trim().ToLowerInvariant()
$hash = [System.Security.Cryptography.SHA256]::HashData([System.Text.Encoding]::UTF8.GetBytes($id))
$suffix = [System.Convert]::ToHexString($hash).Substring(0, 4).ToLowerInvariant()
```

**Set the suffix before the first apply.** The suffix is one value for the whole subscription: it's in the shared
Service Bus Premium namespace and Cosmos DB account as well as in every participant's storage accounts, key vault
and function apps. Changing `name_suffix` after the first apply replaces every globally named resource, including
the shared namespace and the Cosmos DB account, losing their data and taking a long time to re-create; such a
rename also needs explicit human approval. Azure doesn't check name availability at plan time, so a taken name
shows up as a failed, partly applied run. The override is therefore meant for use before the first apply: a
facilitator preflight in the environment runbook checks that the planned global names are available and, if one
is taken, sets `name_suffix` before anything is applied. A per-participant override, which would let one
participant's resources change name without touching the shared ones, can be added later if the product owner
wants it.

The suffix and its `name_suffix` override are a **collision mechanism, not a security boundary**. They are 16 bits
derived from a value that isn't secret, so anyone who knows the subscription ID can compute them, and a squatter
can take a name first. The override recovers from a taken name before the first apply. Protection against hostname
takeover comes from secure unique default hostnames (§5), not from the suffix.

### 2. Logical names and physical names

`func-bx-java`, `func-bx-node` and `func-bx-notify` in the lab docs, the decision cards and the diagrams are
**logical names**: they name a role, not a resource (Q20). A function app name is global, so every participant's
physical app name adds the alias and the suffix: `func-bx-p01-java-7c2e`. The docs keep using the logical names
where they mean the role.

Consumers never construct a physical name. The landing zone (and later the app layer) publishes names and IDs as
Terraform outputs **keyed by role** (`java`, `node`, `notify`), not by resource name, so changing the prefix or
suffix changes values, never keys. The landing-zone outputs contract ([#46][issue-46]) owns the final shape; for
naming it must contain at least:

- a `participants` output keyed by alias, with, for each alias:
  - `resource_group_name`;
  - `identities.java`, `identities.node` and `identities.notify`, each with `name`, `id` (resource ID),
    `client_id` and `principal_id`;
  - the Service Bus entity names (queues, topic, subscriptions) and the Cosmos DB database name;
- the top-level outputs `name_prefix` and `name_suffix`.

The landing-zone skeleton's `participants` output already has the IDs per alias and role. A follow-up adds the
identity `name`, the entity names, the database name and the top-level prefix and suffix.

**Identity count.** The landing zone creates **three** identities per participant, one per app role. `deploy` is a
reserved role token for a per-participant deployment identity, and which layer creates that identity isn't decided
yet. If the landing zone creates it, it becomes a fourth key, `identities.deploy`, next to the three app
identities.

**How participants get the values.** Participants can't read the landing-zone Terraform state. Per-participant
values, and shared values such as the Service Bus FQDN and the Cosmos DB endpoint, reach them through a facilitator
handout generated from the outputs. `labcheck` finds a participant's resources by resource type in
`rg-bx-<alias>`. Neither the docs nor `labcheck` assemble names. The handout's format belongs to [#46][issue-46]
and the facilitator guide.

A participant's skill-generated IaC (Module 5) may use its own names: this ADR binds the landing zone, the
Terraform state bootstrap script, the reference app layer (including the partner simulator), `labcheck` and the
docs, not the participant's choices.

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
| Partner simulator on Container Apps | `cae`, `ca` | `cae-<prefix>-shared`, `ca-<prefix>-partner` | `cae-bx-shared`, `ca-bx-partner` |
| Partner simulator on App Service | `asp`, `app` | `asp-<prefix>-partner`, `app-<prefix>-partner-<suffix>` | `asp-bx-partner`, `app-bx-partner-7c2e` |
| Private endpoint | `pep` | `pep-<target resource name>-<subresource>` | `pep-sbns-bx-shared-7c2e-namespace` |
| Private endpoint NIC | `nic` | `nic-<private endpoint name>` | `nic-pep-sbns-bx-shared-7c2e-namespace` |

**Per participant, in `rg-<prefix>-<alias>`:**

| Resource | CAF abbreviation | Pattern | Example | Created by |
|---|---|---|---|---|
| Resource group | `rg` | `rg-<prefix>-<alias>` | `rg-bx-p01` | Landing zone |
| Integration subnet (in the shared virtual network) | `snet` | `snet-<alias>-int`, or `snet-<alias>-<role>` if an app gets its own | `snet-p01-int` | Landing zone |
| User-assigned managed identity, one per app | `id` | `id-<prefix>-<alias>-<role>` | `id-bx-p01-java`, `id-bx-p01-node`, `id-bx-p01-notify` | Landing zone |
| Deployment identity (reserved, §2) | `id` | `id-<prefix>-<alias>-deploy` | `id-bx-p01-deploy` | Not decided yet |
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

**Terraform state, created by the state bootstrap script before the landing zone exists:**

| Resource | CAF abbreviation | Pattern | Example |
|---|---|---|---|
| Resource group | `rg` | `rg-<prefix>-tfstate` | `rg-bx-tfstate` |
| Storage account | `st` | `st<prefix>tf<suffix>` | `stbxtf7c2e` |
| Blob container | — | Fixed | `tfstate` |
| State blob (one per root module) | — | `<root module>.tfstate` | `landing-zone.tfstate` |

The state resources sit in their own resource group because the landing zone's Terraform doesn't manage them. The
script uses the same prefix and the same suffix as the landing zone, including any `name_suffix` override; it reads
both from its own inputs, because the landing zone doesn't exist yet. The landing zone's `backend.hcl` carries the
account name, so nothing else depends on the script's suffix matching.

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
scope of its role assignments.

### 4. Length budget

The worst case uses the longest allowed tokens: prefix `labx` (4), alias `p000000042` (10, the `p01` form at its
maximum length), role `notify` (6) and suffix `9f3c` (4).

| Resource | Worst-case name | Arithmetic | Limit | Headroom |
|---|---|---|---|---|
| Storage account, data | `stlabxp000000042d9f3c` | 2 + 4 + 10 + 1 + 4 = 21 | 24 | 3 |
| Storage account, per-app host (reserved) | `stlabxp000000042hnt9f3c` | 2 + 4 + 10 + 3 + 4 = 23 | 24 | 1 |
| Storage account, Terraform state | `stlabxtf9f3c` | 2 + 4 + 2 + 4 = 12 | 24 | 12 |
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

Every function app in the lab's reference app layer, and the partner simulator's web app if it's hosted on App
Service, **MUST** be created with [secure unique default hostnames][unique-hostname], with the hash scope
**`NoReuse`**. This section doesn't bind function apps that participants deploy with their own IaC (§2); whether
the lab modules teach the setting to participants is a question for the modules, not for this ADR.

- **Property.** `properties.autoGeneratedDomainNameLabelScope = "NoReuse"` on `Microsoft.Web/sites`, API version
  2024-04-01 or later ([template reference][arm-sites], [change log][arm-sites-changelog]). The allowed values are
  `TenantReuse`, `SubscriptionReuse`, `ResourceGroupReuse` and `NoReuse`. The portal turns the feature on by default,
  but ARM, the REST API and therefore Terraform must opt in on the create request. The setting applies only at
  creation; an existing app can't be switched to it. Learn's sample spells the property
  `AutoGeneratedDomainNameLabelScope`; the `azapi` embedded schema uses `autoGeneratedDomainNameLabelScope` and
  rejects other spellings at `terraform validate`.
- **Terraform.** `azurerm` 5.16's [`azurerm_function_app_flex_consumption`][azurerm-flex] has no argument for the
  property (its `default_hostname` is output only), so the reference app layer creates each function app with
  [`azapi_resource`][azapi-resource] (`azapi` ~> 2.14, type `Microsoft.Web/sites@2025-03-01`, with
  `functionAppConfig` for Flex Consumption) and sets the property in the create body. The resource also sets:
  - `replace_triggers_refs = ["properties.autoGeneratedDomainNameLabelScope"]`, so a changed value replaces the
    app instead of sending an update that has no effect;
  - `response_export_values = ["properties.defaultHostName"]`, because `azapi_resource` has no hostname
    attribute; the app-layer outputs publish this value.

  The app must not be created with `azurerm` and patched later with `azapi_update_resource`, because the property
  has no effect after creation. This is an `azapi` use that `infra/landing-zone/versions.tf` allows ("settings
  that azurerm does not expose yet"); this section is its Learn and registry source. If `azurerm` gains an
  argument, a `moved` block can't move state from `azapi_resource` to another resource type. The move uses a
  `removed` block with `lifecycle { destroy = false }` plus an `import` block, so the app isn't re-created.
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
- **To verify in the app-layer spike**, before the reference app layer is built:
  - Flex Consumption accepts the property. Learn says the feature is generally available for function apps and
    applies "on all supported SKUs", but it doesn't list those SKUs or name Flex Consumption.
  - The private endpoint's `privatelink.azurewebsites.net` records resolve the unique hostname.
  - After apply, `terraform plan` is empty: the property reads back without a perpetual diff.

  If Flex Consumption rejects the property, this ADR records the gap and the lab falls back on App Service's
  default name reservation, which keeps a deleted app's hostname for the owning tenant
  ([Learn][unique-hostname]). The lab also never points a custom-domain CNAME at a lab app, and never reuses a
  deleted app's name in another tenant. A follow-up then tracks the feature for Flex Consumption.

## Options considered

**Prefix fixed or configurable.** A fixed `bx` would let the docs and `labcheck` hard-code names, but the prefix is
a customization point for adopters. Chosen: configurable, with role-keyed outputs so consumers don't depend on it.

**Uniqueness on global names.**

| Option | For | Against |
|---|---|---|
| None (prefix and alias only) | Shortest, most readable | Two adopters with the default `bx` and alias `p01` collide on every global name |
| `random_string` kept in Terraform state | Unique; re-creating a deleted key vault gets a new name, avoiding the soft-delete clash | Lost with the state; differs per root module unless passed along; unknown until apply |
| Facilitator-supplied cohort code | Readable | Adopters pick the same codes; one more input to get wrong |
| **Hash of the subscription ID, overridable (chosen)** | Deterministic, known at plan time, no state; differs per adopter | Re-creating a deleted key vault in the same subscription meets its soft-deleted twin (see Consequences); 16 bits only; one value for all global names, so it's fixed before the first apply (§1) |

**Component order.** CAF's examples combine type, workload, environment, region and instance. The lab has one
environment and one region, so those tokens would spend scarce storage and key vault characters on constants.
Chosen: type, prefix, scope, role, instance, suffix. An adopter who runs several regions or environments adds a
token and re-checks §4.

**Identity names.** Naming identities after their apps (`func-bx-java`) reads well in prose, but it makes
the identity and the app indistinguishable in role-assignment lists, and it would carry the app's global-name
suffix for no reason (identities are resource-group scoped). Chosen: CAF `id`, with the alias included so that role
assignments on the shared Service Bus namespace and Cosmos DB account show whose identity they belong to.

## Consequences

- Every name fits its Azure rule for every allowed prefix and alias (§4). The validation patterns for `name_prefix`
  and participant aliases become `^[a-z][a-z0-9]{1,3}$` and `^[a-z][a-z0-9]{1,9}$` (Q17), plus the reserved-word
  checks of §1 on both the prefix and the alias, and a check that the alias isn't `shared` or `tfstate`.
- Global names don't collide between adopters, and re-applies don't rename anything.
- **The suffix is fixed at the first apply.** Changing it later replaces the shared Service Bus namespace and Cosmos
  DB account along with every other global name (§1), so the environment runbook's preflight checks name
  availability first.
- Outputs are keyed by role, so renaming the prefix changes values, never output keys.
- **Key vault re-creation.** Because the name is deterministic, re-creating a participant's vault within the
  retention period clashes with the soft-deleted vault. The app layer recovers it rather than purging: its `azurerm`
  provider block sets `features { key_vault { recover_soft_deleted_key_vaults = true } }`, while the landing zone
  keeps `features {}`. A purge is permanent deletion and stays a human decision that needs explicit approval. The
  retention period (7–90 days) can't be changed after creation, and purge
  protection, once on, can't be turned off and blocks the name for the whole retention period
  ([Learn][kv-soft-delete], [recovery][kv-recovery]). The purge-protection setting, the retention period and the
  recovery and name-reuse runbook are an open security decision, tracked in [#69][issue-69] (owner: Security &
  Identity Reviewer; decision: product owner). It must be settled before the app-layer key vault is implemented,
  and purge protection isn't turned off just to make sandbox teardown easier.
- **Function apps are created through `azapi`.** Secure unique default hostnames (§5) need a create-time property
  that `azurerm` 5.16 doesn't expose, so the reference app layer uses `azapi_resource` for `Microsoft.Web/sites`,
  and hostnames are read from outputs, never assembled.
- **Function code reads entity names from settings.** Queue and topic names carry the alias, so the reference
  functions take them from app settings (binding expressions such as `%INTAKE_QUEUE_NAME%`), never from literals.
- **Physical names are longer than the logical role names.** For landing-zone and reference resources, the docs give
  the physical pattern at the first mention in a module, for example "`func-bx-java` (physical name
  `func-bx-<alias>-java-<suffix>`)". Apps that participants deploy with their own IaC are named by that IaC; the
  docs call them, for example, "your Java app (the `func-bx-java` role)" and show how to look up the name.

## Validation

- Every example and worst-case name above was checked against the rule table for length and character set; §4
  shows the arithmetic.
- When the landing zone is built, `terraform plan` for the two test participants (`p01`, `p02`) evaluates the input
  validations and shows every name, and the human plan review before apply checks them against this ADR. The
  landing-zone tests cover the suffix test vector (§1, `12b9`), a reserved prefix (`o365`), reserved aliases
  (`azure`, `shared`, `tfstate`), the prefix and alias pair `win` and `dows01`, whose joined storage account name
  would contain `windows`, and an invalid `name_suffix` (`ZZZZ`).
- To verify when the landing zone and app layer are built: Learn's naming-rules page doesn't list Event Grid system
  topics or NAT gateways. The patterns above stay within the 3–50 characters Event Grid allows for topics and the
  1–80 characters allowed for other network resources.
- To verify in the app-layer spike: Flex Consumption accepts `autoGeneratedDomainNameLabelScope`, private DNS
  resolves the unique hostname, and `terraform plan` is empty after apply (§5).

## Decisions (product owner)

The product owner answered the open naming questions on 2026-12-14 and accepted this ADR the same day.

1. **Q17: Length caps.** `name_prefix` is 2–4 characters (`^[a-z][a-z0-9]{1,3}$`) and participant aliases are
   2–10 characters (`^[a-z][a-z0-9]{1,9}$`), as §4 requires. The landing-zone validations (still 2–8 and 2–12)
   change in a follow-up.
2. **Q18: Uniqueness suffix.** Global names carry 4 hex characters taken from `sha256(lower(subscription_id))`,
   with a `name_suffix` input that overrides it (§1).
3. **Q19: Non-identifying aliases.** Neutral aliases in the form `p01`, `p02`, ... are the documented form. The
   facilitator keeps the alias-to-person mapping outside the repository.
4. **Q20: Role names.** `func-bx-java`, `func-bx-node` and `func-bx-notify` name roles, not literal resource names
   (§2). The lab's build specification is clarified to match in a separate change, not in this ADR's change.
5. **Q26: Review notes and acceptance.** The Platform Engineer's and Lab Author's review notes are applied in this
   change, and the ADR is accepted.
6. **Q30: Terraform state names.** The state resource group, storage account and container are named as in §3
   (`rg-<prefix>-tfstate`, `st<prefix>tf<suffix>`, `tfstate`), and `tfstate` is reserved as an alias, like
   `shared`.
7. **Q31: Reserved-word check on storage names.** The `microsoft` and `windows` check also runs on the joined
   `<prefix><alias>` (§1), and the validation tests include the pair `win` and `dows01`.

## References

- [Define your naming convention (CAF)][caf-naming]
- [Abbreviation recommendations for Azure resources (CAF)][caf-abbr]
- [Naming rules and restrictions for Azure resources][rules]
- [Reserved resource name errors][reserved]
- [Storage considerations for Azure Functions: host ID considerations][hostid]
- [AZFD0004: Host ID collision][azfd0004]
- [Azure Functions Flex Consumption plan: considerations][flex-considerations]
- [Prevent subdomain takeovers in Azure App Service][unique-hostname]
- [Azure Key Vault soft-delete overview][kv-soft-delete]
- [Azure Key Vault recovery overview][kv-recovery]
- [Service Bus quickstart: create a namespace (name rules)][sbns]
- [Azure Cosmos DB service quotas and default limits][cosmos-limits]
- [Azure Bastion configuration settings: subnet][bastion-subnet]
- [Azure Private Endpoint private DNS zone values][pe-dns]
- [Microsoft.Web/sites template reference (`autoGeneratedDomainNameLabelScope`)][arm-sites]
- [Microsoft.Web/sites API version change log][arm-sites-changelog]
- [Terraform registry: `azurerm_function_app_flex_consumption` (azurerm 5.16.0)][azurerm-flex]
- [Terraform registry: `azapi_resource` (azapi 2.14.0)][azapi-resource]
- [Decision: Key Vault purge protection and soft-delete retention for lab vaults (#69)][issue-69]
- [Naming ADR (#17)][issue-17]
- [Landing-zone outputs contract (#46)][issue-46]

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
[issue-17]: https://github.com/rob-mckenna/lambda-to-functions-migration/issues/17
[issue-46]: https://github.com/rob-mckenna/lambda-to-functions-migration/issues/46
