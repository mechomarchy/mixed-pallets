# Mixed Pallets

Zero-build, live multi-device web app and installable PWA replacing the weekly Mixed Pallets Excel checklist, styled in Omarchy White with a green-order palette.

## Features

- **2-Column Aligned Grid**: Strict CSS Grid vertical alignment for **Product**, **Ordered**, **On Hand**, **Done**, and **Pallet** (`1`–`7`+).
- **Rapid Column-Cycling Keyboard Entry**: Direct inline inputs where `Enter`, `Tab`, and `↑`/`↓` cycle top-to-bottom down each column (flowing seamlessly from Left → Right, and rolling cleanly from Product Names → Ordered → On Hand → Pallet).
- **Fresh-Week Clear**: Confirmation-protected Clear popover defaulting to wiping the list to a clean blank row ready to rapid-type a new week (with a second option to clear counts only, plus Undo via toast or `Ctrl+Z`).
- **Auto-Complete & Partial Cases**: `On Hand` supports trailing `.` notation (e.g., `8.`, `0.`) for partial cases, `Done` auto-checks live when `On Hand >= Ordered` with a high-contrast solid emerald checkmark, plus pointer-based drag-and-drop sorting up/down and across columns.
- **Live Multi-Device Sync**: Zero-SDK Firebase Realtime Database REST + Server-Sent Events (SSE) under `/mixed_pallets/MAIN.json`, with offline queueing and safe remote buffering while typing or dragging.
- **Read-Only by Default**: New devices start in clean View mode; unlock editing per-device with the synced PIN (`5313` default).
- **Installable PWA**: Offline Service Worker caching (`mixed-pallets-v5`) and custom icons with isolated manifest ID (`/mixed-pallets/`).
