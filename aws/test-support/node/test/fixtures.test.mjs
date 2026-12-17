import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { goldenProblems } from "../src/contract.mjs";
import { batchFile, duplicateDelivery, malformedTrailer, stuckBatch } from "./support/scenarios.mjs";

const dir = new URL("../../fixtures/", import.meta.url);
const text = (document) => `${JSON.stringify(document, null, 2)}\n`;

// UPDATE_FIXTURES=1 rewrites the fixtures; the Java self-tests reproduce their sections, so regenerate both sides together.
for (const [name, build] of Object.entries({ "malformed-trailer": malformedTrailer, "duplicate-delivery": duplicateDelivery, "stuck-batch": stuckBatch })) {
  test(`fixture ${name}: the recorder reproduces it and it meets the golden-file contract`, async () => {
    const { document } = await build();
    const file = new URL(`${name}.json`, dir);
    if (process.env.UPDATE_FIXTURES === "1") fs.writeFileSync(file, text(document), "utf8");
    const onDisk = fs.readFileSync(file, "utf8");
    assert.equal(onDisk, text(document), `${name}.json is stale; run with UPDATE_FIXTURES=1`);
    assert.deepEqual(goldenProblems(JSON.parse(onDisk), true), []);
    assert.equal(onDisk.includes("\r"), false, "LF line endings");
  });
}

test("the batch file the Java self-tests read is the one the Node scenarios generate", () => {
  const copy = new URL("../../java/src/test/resources/BX-601104.dat", import.meta.url);
  if (process.env.UPDATE_FIXTURES === "1") fs.writeFileSync(copy, batchFile(), "utf8");
  assert.equal(fs.readFileSync(copy, "utf8"), batchFile(), "BX-601104.dat is stale; run with UPDATE_FIXTURES=1");
});