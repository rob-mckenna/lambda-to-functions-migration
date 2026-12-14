#!/usr/bin/env node
// Documentation quality checks: markdown lint, relative links and external links. See scripts/README.md.
// Exit codes: 0 clean, 1 findings, 2 usage, configuration or tool error.

import { main } from "./docs-check-lib.mjs";

process.exitCode = await main(process.argv.slice(2));
