---
id: 9a24d0b6-8d46-44fb-bdee-0ed01cf066e2
class: DECISION
loadGuidance: [ALWAYS]
title: "M0-10 data generator: batch file format choices"
author: "AWS Source Builder"
createdAt: 2026-12-13T07:15:52.510Z
metadata: {}
---

M0-10 (PR #55): The bootstrap does not specify the batch file layout, so the generator (data/generate.mjs) chose: record markers H/D/T; header = H|BX-BATCH|1|fileId|partnerId|createdAt|detailCount; detail = D|recordId|action|accountId|effectiveDate|segment|units|note; trailer = T|detailCount|new|change|close|unitsTotal. recordId = 1-based position (REC-nnnnnn). CHANGE/CLOSE target open accounts only. Timestamps derive from seed on a fixed 2026 epoch. Golden hash seed 42 / 100 records = 8131a84a...d0ee (same on Windows and Linux). Needs Lead/Rob confirmation; downstream M1 splitter/validator must match this format. Details in data/README.md.
