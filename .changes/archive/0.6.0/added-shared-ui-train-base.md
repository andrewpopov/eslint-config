---
kind: added
summary: shared-ui-ratchet runs in the merge train's PR check, which has no git history
---

Add `.shared-ui-adopted` and each `eslint-suppressions.json`, by exact path, to `prCi.baseFiles` in `.train.json`. The check then compares with the files the train attaches. On `master` and release tiers it compares nothing and says so.
