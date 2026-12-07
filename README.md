# Mac-format backup for santi020k/dep-beacon

This is a recovery branch, not a deployment or an app branch.

The files and history for your primary checkout are intact at commit **015c078306049f6474f515e65c199fa7497b372d**.

To restore it after cloning:

```sh
git fetch origin backup/mac-2026-12-07
git switch -c recovered-mac 015c078306049f6474f515e65c199fa7497b372d
```

See recovery.json for every local branch, stash, and linked-worktree snapshot. To recreate another branch, use the recorded commit with git branch or git switch -c. Ignored files, caches, or dangling Git objects are not included. The backup branch itself holds this index only and should never be merged or deployed.
