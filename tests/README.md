# Tests

Shared test definitions for the AWS characterization tests and the Azure parity tests. Both sides run the same
scenarios and compare their effects with the same golden outputs.

*Placeholder — the scenario catalogue and golden files arrive with the AWS source estate.*

The table below catalogs the characterization and parity assets only; other subfolders (for example `hooks/`)
document themselves.

| Path | Contents |
|---|---|
| `scenarios.md` | Scenario catalogue: scenarios, the hazards they cover and the inputs for each function |
| [`golden/`](golden/) | Normalized expected effects for each scenario, captured from the AWS code, and their schema |

The Azure parity tests (`tests/parity/`) live on the `solution` branch.
