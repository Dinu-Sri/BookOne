# CoreGuard waivers

A waiver accepts a known finding for a limited time (guide §6.6). Only the owner approves one. The finding then shows "Known gaps" (amber) and turns red again when the waiver expires.

One file per waiver, named `CGW-NNNN.md`, with these four lines:

```
- **Applies to:** CG-A01
- **Reason:** why this is accepted for now
- **Approved by:** owner name, 2026-12-01
- **Expires:** 2026-12-31
```

Several checks or golden events are separated by commas. The expiry date is at most 90 days after the approval date. The Health check screen offers only valid files that name the finding's check. Waiver files are part of the web image, so a new one appears after the next deployment. Commit trailer: `CoreGuard-Waiver: CGW-NNNN`.
