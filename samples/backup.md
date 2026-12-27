---
title: Database backup checks
project: operations
tags: [it,storage]
owner: Operations Team
effective_date: 2026-01-01
---

Fictional Papercloud Ltd. procedure.

## Nightly job

The scheduled export starts at 02:00 UTC. Inspect the exit status in the operator console before morning shift change.

```sh
# verify archive
gzip -t daily.sql.gz
```

## Verification
Restore the latest archive into the isolated test database each Monday. Compare order counts with the export manifest.

## Verification
If a restore fails, preserve the last good snapshot and page the storage lead. Suspend automatic pruning until cleared.
