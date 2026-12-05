# Mixed Pallets

Zero-build, live multi-device web app and installable PWA replacing the weekly Mixed Pallets Excel checklist.

## Features

- **2-Column Aligned Grid**: Strict CSS Grid vertical alignment for Product Name, Ordered, On Hand, and Complete checkmarks.
- **Fast Editing**: Click product names to rename inline, tap Ordered / On Hand bubbles for instant numeric entry and auto-completion when On Hand meets Ordered, one-click completion checkmarks, and pointer-based drag-and-drop sorting (up/down and across columns).
- **Live Multi-Device Sync**: Zero-SDK Firebase Realtime Database REST + Server-Sent Events (SSE) under `/mixed_pallets/MAIN.json`, with offline queueing and safe remote buffering while typing or dragging.
- **Read-Only by Default**: New devices start in clean View mode; unlock editing per-device with the synced PIN (`5313` default).
- **Omarchy Themes**: Per-device theme switcher with **Tokyo Night**, **Nord**, and **Omarchy White**.
- **Installable PWA**: Offline Service Worker caching (`mixed-pallets-v1`) and custom icons with isolated manifest ID (`/mixed-pallets/`).
