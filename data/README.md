# `data/` — synthetic batch file generator

Deterministic generator for the Batch Exchange (`bx`) partner batch files that the source estate processes.
Node.js built-ins only (no `npm install`). All data is synthetic: fictional identifiers (`BX-000123`,
`PARTNER-07`, `ACCT-000123`), no names, emails, domains, or payment- or health-like values.

## Run

```text
node data/generate.mjs --seed <n> --records <n> [--out <file>]
```

| Option | Default | Meaning |
|---|---|---|
| `--seed` | `1` | Integer 0 to 4294967295. Same seed and size always give identical bytes. |
| `--records` | `100` | Number of detail records, 1 to 999999 (larger values are rejected so `REC-nnnnnn` keeps 6 digits and sorts correctly). |
| `--out` | stdout | Output file (parent folders are created). |

Generated files are not committed. `data/out/` is git-ignored, so write samples there.

```text
node data/generate.mjs --seed 42 --records 100 --out data/out/batch-42.dat
node --test data/generate.test.mjs
```

The generator is also importable: `import { generate } from './generate.mjs'; generate({ seed, records })`
returns the file as a string.

## Format (version 1)

UTF-8, no BOM, pipe-delimited, one record per line. **Every line ends with `\n`, including the last; no `\r`.**
Fields never contain `|`. Exactly one header, then the detail records, then one trailer.

| Record | Fields (in order) |
|---|---|
| Header | `H` \| format `BX-BATCH` \| version `1` \| fileId `BX-nnnnnn` \| partnerId `PARTNER-nn` \| createdAt `YYYY-MM-DDThh:mm:ssZ` \| detailCount |
| Detail | `D` \| recordId `REC-nnnnnn` \| action `NEW`, `CHANGE` or `CLOSE` \| accountId `ACCT-nnnnnn` \| effectiveDate `YYYY-MM-DD` \| segment `SEG-A` to `SEG-D` \| units (integer 0–9999) \| note |
| Trailer | `T` \| detailCount \| newCount \| changeCount \| closeCount \| unitsTotal (sum of detail `units`) |

Example (`--seed 42 --records 10`):

```text
H|BX-BATCH|1|BX-601104|PARTNER-09|2026-11-08T16:04:25Z|10
D|REC-000001|NEW|ACCT-000006|2026-11-16|SEG-C|5265|Sample account 000006
D|REC-000002|CLOSE|ACCT-000003|2026-12-01|SEG-B|8820|Closed: REQUESTED
...
T|10|5|4|1|52435
```

A valid file has a header `detailCount` equal to the number of detail lines, and trailer counts equal to the
number of detail lines in total and per action.

- **Parse `unitsTotal` as a 64-bit integer.** Detail `units` average about 5,000, so `unitsTotal` can exceed
  2^31 − 1 (2,147,483,647) from about 430,000 records (about 5 billion at 999999). Java `Integer.parseInt` fails
  on such a trailer; use `long`. The same applies to any other summed field.
- **Do not check ordering or account state across parts.** A CHANGE or CLOSE can reference an account that a NEW
  opened in another part (and effective dates are random, so a CHANGE can be dated before its NEW). Records are
  validated independently: the validator must not check ordering or account state across parts.

### Choices the bootstrap did not specify

`SQUAD_BOOTSTRAP.md` §4 only says "pipe-delimited batch files (header, detail and trailer records; detail record
types `NEW`, `CHANGE`, `CLOSE`)" and that the splitter "validates header and trailer counts". These are the
generator's choices (also listed in the PR for confirmation):

- Record-type markers `H`, `D`, `T`; the action is a field of the detail record.
- Header carries a declared `detailCount`; trailer carries total and per-action counts plus a `unitsTotal`
  control total. The header `fileId` is not the DynamoDB `batchId`; the bootstrap has the splitter derive that
  idempotently from the S3 object key and version ID.
- `recordId` (`REC-nnnnnn`) is the 1-based position in the file; it is the intended `bx-records` sort key.
- Realistic action semantics: some accounts exist before the file (`max(5, records/4)`, `ACCT-000001` upward).
  `NEW` creates the next account number, `CHANGE` targets an open account, `CLOSE` closes an open account (and it
  is never touched again). Action mix is about 40% `NEW`, 45% `CHANGE`, 15% `CLOSE`; the three actions are not
  forced to appear in very small files.
- All timestamps derive from the seed on a fixed 2026 epoch (header `createdAt` within 2026; effective dates
  within 30 days after it). The clock is never read.
- No malformed-file mode: faulty variants (malformed trailer, poison record) are scenario work for M1.

## Determinism rules

- Seeded `mulberry32` PRNG implemented in `generate.mjs`; no `Math.random`, no clock, no locale formatting, no
  `os.EOL`. Integer math only, so output is the same on Windows and Linux.
- The expected SHA-256 for **seed 42, 100 records** is committed in `generate.test.mjs`:

  ```text
  8131a84a974a8393f48025f5293ab17eb494d1202da6e9b7b91e0c8bde5ed0ee
  ```

  Change it only for a deliberate format change, and update this README with it.
