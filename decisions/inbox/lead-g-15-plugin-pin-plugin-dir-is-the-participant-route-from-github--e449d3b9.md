---
id: e449d3b9-62d3-4b6b-91fb-427353aeee07
class: DECISION
loadGuidance: [ALWAYS]
title: "G-15 plugin pin: --plugin-dir is the participant route; --from-github is a follow-up"
author: "lead"
createdAt: 2026-12-13T21:35:19.154Z
metadata: {}
---

2026-12-13, Lead (re-review of PR #59 / issue #16 at 73da358). Participants pin the Azure Skills plugin with a `--plugin-dir` clone of tag v1.2.149, checked by commit 6ba8673946c3571c5b0dcf51fe0422cc26d2ada6, under a clean COPILOT_HOME with COPILOT_AUTO_UPDATE=false. The marketplace is a policy fallback only, and anyone using it records the version they got. The minimum Copilot CLI is stable 1.0.125. Lead ran it hands-on (SHA-256 verified): --plugin-dir, the "External Plugins" section of plugin list, and --from-github are all present. Whether `copilot plugin install --from-github <resource@revision> --descriptor-digest --bundle-digest` can pin v1.2.149 is a documented FOLLOW-UP, not a blocker. Azure Skills v1.2.149 publishes no such command; its only one-click link, ghapp://plugins/install?source=azure@awesome-copilot, is a marketplace source. Owner: functions-migration-engineer; re-check at M3-02 and in M8. If a digest-pinned command is published, it becomes the primary route and --plugin-dir becomes the fallback. Q5=A applies: VS Code uses the skills that come with the GitHub Copilot for Azure 1.0.256 extension, and any skill-version difference from the CLI is recorded as an M3 finding, not a blocker.
