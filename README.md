# Smart Barangay System — Panabo City, Davao del Norte

Zero-dependency, Apple-style full-bleed scroll-scrubbing landing page built with pure **HTML5**, **CSS3**, **inline SVGs**, and **ES6+ JavaScript**.  
Designed for any static host, local dev server, or future PHP / Laravel Blade integration using **relative asset paths only**.

---

## Project Structure

```text
.
├── index.html                  # Semantic landing page, 550vh scroll stage, Bento overview & modals
├── css/
│   └── style.css               # Civic-modern design system, scrims, 5 chapter animations & bottom sheets
├── js/
│   ├── scroll-engine.js        # rAF lerp scroll controller + 3-tier automatic media engine
│   └── modals.js               # Auto-Capture ID Scan demo flow, Resident Login & mobile drawer
├── assets/
│   ├── video/
│   │   └── barangay-scroll.mp4 # (Drop in) Keyframe-dense merged Google Flow MP4 video
│   ├── images/
│   │   ├── scene-1.jpg         # (Drop in) Ch 1 — Morning aerial Panabo City GIS map
│   │   ├── scene-2.jpg         # (Drop in) Ch 2 — Street-level Auto-Scan ID profiling
│   │   ├── scene-3.jpg         # (Drop in) Ch 3 — Pre-flag cultural vista
│   │   ├── scene-4.jpg         # (Drop in) Ch 3 — Post-flag Davao Gulf reveal bridge
│   │   ├── scene-5.jpg         # (Drop in) Ch 4 — Davao Gulf sunset AI & live alerts
│   │   └── scene-6.jpg         # (Drop in) Ch 5 — Blue-hour fiesta Smart Barangay Hub
│   └── frames/
│       └── frame_0001.webp ... # (Optional Pro Mode) Extracted WebP canvas sequence
└── README.md
```

---

## 3-Tier Automatic Playback Engine

`js/scroll-engine.js` exposes `SCROLL_MEDIA_CONFIG` at the top of the file and automatically selects the highest-quality available source without showing errors to visitors:

1. **Tier 1 — WebP Canvas Sequence (Optional Pro Mode):**  
   Set `framesEnabled: true` in `js/scroll-engine.js` after extracting WebP frames into `assets/frames/`.
2. **Tier 2 — Scrubbed MP4 Video (`mode: "auto"` default):**  
   Drop `barangay-scroll.mp4` into `assets/video/` — it is automatically detected and scrubbed smoothly forward and backward with a seek-queue guard (`!video.seeking`).
3. **Tier 3 — 6-Keyframe Cinema Fallback (Instant Preview):**  
   Works immediately out of the box even before adding MP4/JPG files, using rich procedural Panabo City twilight gradients, animated GIS pinpoints, a holographic ID scanner, a flying Philippine Flag silk SVG wipe (`44%–56%`), Davao Gulf sunset analytics, and blue-hour fiesta *banderitas*. Any JPG dropped into `assets/images/scene-1.jpg`..`scene-6.jpg` automatically fades in over its matching scene.

---

## Video & Frame Optimization (FFmpeg)

### 1. Re-Encode Google Flow MP4 with Dense Keyframes (`-g 2`)
Standard exported MP4s have sparse keyframes (every 2–10 seconds), causing stutter when scrubbing backward. Re-encode with dense keyframes and `faststart`:

```bash
ffmpeg -i raw-flow-export.mp4 -vf "scale=1920:-2" -c:v libx264 -pix_fmt yuv420p -g 2 -crf 23 -an -movflags +faststart assets/video/barangay-scroll.mp4
```

### 2. (Optional) Extract WebP Frames for 60fps Canvas Scrubbing
For Apple-grade frame-exact scrubbing on every device, extract compressed WebP frames:

```bash
ffmpeg -i raw-flow-export.mp4 -vf "fps=12,scale=1440:-2" -c:v libwebp -quality 78 assets/frames/frame_%04d.webp
```

Then update `SCROLL_MEDIA_CONFIG` at the top of `js/scroll-engine.js`:

```js
const SCROLL_MEDIA_CONFIG = {
  mode: "auto",
  videoSrc: "assets/video/barangay-scroll.mp4",
  framesEnabled: true,
  framesPattern: "assets/frames/frame_{index}.webp",
  frameCount: 190, // Update to match actual number of extracted frames
  framePadLength: 4,
  ...
};
```

---

## Local Preview

Open `index.html` directly or serve locally with any static server (recommended for smooth video byte-range scrubbing):

```bash
# Python 3
python -m http.server 8080

# Or Node.js
npx serve .
```

Then visit `http://localhost:8080`.
