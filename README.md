# Smart Barangay System — Panabo City, Davao del Norte

Zero-dependency, full-viewport **Discrete 5-Scene Continuous Auto-Animation** landing page built with pure **HTML5**, **CSS3**, **inline SVGs**, and **ES6+ JavaScript**.  
Every scene stays continuously alive even when the user stops scrolling, with exact scene-to-artwork matching and **relative subpath-safe asset paths**.

---

## Project Structure

```text
.
├── index.html          # Locked 5-scene viewport, live SVG ambient FX & Login / Auto-Scan modals
├── css/
│   └── style.css       # Notosan transparent editorial theme, Ken Burns motion, Flag wipe & FX
├── js/
│   ├── scroll-engine.js # Discrete scene controller (wheel, swipe, keyboard, hash & dual media)
│   └── modals.js       # Auto-Capture ID Scan demo flow, Resident Login & mobile drawer
├── assets/
│   ├── images/         # Mode A (Default — instant load, continuous Ken Burns + SVG FX)
│   │   ├── scene-1.jpeg # Scene 0 — Aerial Panabo City GIS map (PANABO)
│   │   ├── scene-2.jpeg # Optional reserve still (street-level house pin)
│   │   ├── scene-3.jpeg # Scene 1 — Upright ID card + phone (Instant Fill-Up)
│   │   ├── scene-4.jpeg # Scene 2 — Waving Philippine Flag (Tatak Pilipino) & wipe
│   │   ├── scene-5.jpeg # Scene 3 — Davao Gulf sunset AI & bell (Matalinong Datos)
│   │   └── scene-6.jpeg # Scene 4 — Blue-hour fiesta Barangay Hall (Nasa Palad Mo)
│   └── scenes/         # Mode B (Optional — live looping MP4 clip per scene)
│       ├── scene-1.mp4
│       ├── scene-2.mp4
│       ├── scene-3.mp4
│       ├── scene-4.mp4
│       ├── scene-5.mp4
│       └── flag-wipe.mp4
└── README.md
```

---

## Two Lightweight Media Modes

`js/scroll-engine.js` automatically detects the best asset for each scene without blocking first paint:

1. **Images Mode (Default, instant out-of-the-box):**
   - Uses the high-resolution `16:9` stills in `assets/images/` paired with continuous per-scene CSS Ken Burns motion and frame-locked live SVG ambient FX (GIS radar rings, ID scan beam, flowing data threads, checkmark halo, drifting flag sheen, golden bell signal arcs, AI bar shimmer, and fiesta bulb twinkles).
2. **Live Looping Clips Mode (Optional, true video motion):**
   - Drop looping MP4 clips into `assets/scenes/scene-1.mp4` through `scene-5.mp4` (and optional `assets/scenes/flag-wipe.mp4`).
   - Any scene whose `.mp4` exists automatically upgrades to `<video muted loop playsinline>` when active and pauses when hidden to save battery and RAM.

> **Cleanup note:** Legacy scroll-scrubbing assets (`assets/frames/` and `assets/video/barangay-scroll.mp4`) are no longer loaded by the webpage and can safely be removed once you are satisfied with the 5-scene stage.

---

## Navigation Controls

- **Mouse wheel / trackpad:** 1 deliberate scroll advances/rewinds by 1 scene (`~780ms` debounce).
- **Touch swipe (mobile):** Vertical swipe moves 1 scene forward/backward.
- **Keyboard:** `ArrowDown` / `PageDown` / `Space`, `ArrowUp` / `PageUp`, `Home`, `End`, and `1`–`5` (disabled automatically while modals or text inputs are open).
- **UI controls:** Top navbar links, right-edge 5 progress ticks, and scene CTAs (`Simulan Ngayon`, `— Subukan ang Auto-Scan`, `— Buksan ang Resident Portal`, `Log In`, `Register`).
- **Alignment tuning:** Ambient FX coordinates live as CSS custom properties in `:root` inside `css/style.css`; preview dashed guides anytime in DevTools Console via `window.__setFxDebug("gis" | "ch2" | "ch4" | "finale" | null)`.

---

## Local Preview

Serve the folder with any static server:

```bash
npx serve .
```

Then visit `http://localhost:3000` (or Live Server at `http://127.0.0.1:5500`).
