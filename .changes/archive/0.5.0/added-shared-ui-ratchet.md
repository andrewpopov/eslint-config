---
kind: added
summary: shared-ui-ratchet fails a change that grows the list of hand-made controls
---

Run `eslint . && shared-ui-ratchet` on the PR gate. It compares the bulk suppression lists with the merge base, and also fails on a directive that names `shared-ui/exception`. A repo adopting it adds a `.shared-ui-adopted` file at its root.
