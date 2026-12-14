---
name: simultan-developer
description: Use when fixing a bug, changing shared behavior or writing regression tests.
---

- Trace the affected path through callers, configuration and side effects. Share code only where the rules must change together.
- For a bug, reproduce the failure first. For a refactor, compare the same behavior before and after.
- Check existing coverage. Add the smallest missing assertion at the boundary that owns the guarantee. For rejected writes, verify both the error and unchanged data.
