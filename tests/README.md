# Tests

Shared test definitions for the AWS characterization tests and the Azure parity tests. Both sides run the same
scenarios and compare their effects with the same golden outputs.

The scenario catalogue, the hazard matrix and the golden-file schema are committed. The golden files themselves
arrive with the functions, because their values are captured from running code.

The table below catalogs the characterization and parity assets only; other subfolders (for example `hooks/`)
document themselves.

| Path | Contents |
|---|---|
| [`scenarios.md`](scenarios.md) | Scenario catalogue: scenarios, the hazards they cover and the inputs for each function |
| [`golden/`](golden/) | Normalized expected effects for each scenario, captured from the AWS code, and their [schema](golden/schema.json) and [rules](golden/README.md) |

The Azure parity tests (`tests/parity/`) live on the `solution` branch.
