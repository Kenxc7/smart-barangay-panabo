/* ==========================================================================
   Smart Barangay System — Panabo City, Davao del Norte
   Memory-Bounded Sliding-Window 60fps Canvas WebP Engine & Chapter Controller
   Pure Vanilla ES6+ · Zero Dependencies · Subpath-Safe Relative Asset Paths
   ========================================================================== */

// Single Source of Truth: drives chapter visibility, boundary fades, nav/rail jumps, Flag beat & live FX hold windows.
const CHAPTER_TIMING = [
  { id: "chapter-1", label: "Panabo",              start: 0.00, end: 0.21, jumpTo: 0.03, flagBeat: false, fxId: null,  fxWindow: null },
  { id: "chapter-2", label: "01 Auto-Scan",        start: 0.21, end: 0.42, jumpTo: 0.38, flagBeat: false, fxId: "ch2", fxWindow: [0.25, 0.415] },
  { id: "chapter-3", label: "02 Tatak Pilipino",   start: 0.42, end: 0.57, jumpTo: 0.50, flagBeat: true,  fxId: null,  fxWindow: null },
  { id: "chapter-4", label: "03 Matalinong Datos", start: 0.57, end: 0.78, jumpTo: 0.74, flagBeat: false, fxId: "ch4", fxWindow: [0.655, 0.775] },
  { id: "chapter-5", label: "04 Portal",           start: 0.78, end: 1.00, jumpTo: 0.92, flagBeat: false, fxId: null,  fxWindow: null },
];

// Non-Destructive Dead-Frame Skipping & Eased Pacing (calibrated to 480-frame master; auto-scales if totalFrames differs).
// Skips paused hold frames (80..95) and near-static finale tail (447..479) without deleting or renumbering any files on disk.
const SCROLL_SEGMENTS_REF_TOTAL = 480;
const SCROLL_SEGMENTS = [
  { scrollStart: 0.00, scrollEnd: 0.16, frameStart: 0,   frameEnd: 79,  easing: "smoothstep" },    // Aerial dive to Purok house & pin
  { scrollStart: 0.16, scrollEnd: 0.25, frameStart: 96,  frameEnd: 179, easing: "easeInOutQuad" }, // Cuts 80..95 pause; glides past tilted phone
  { scrollStart: 0.25, scrollEnd: 0.42, frameStart: 184, frameEnd: 203, easing: "linear" },        // Upright settled ID + phone hero hold (FX ch2)
  { scrollStart: 0.42, scrollEnd: 0.57, frameStart: 208, frameEnd: 288, easing: "smoothstep" },    // Full-screen Flying Philippine Flag wipe
  { scrollStart: 0.57, scrollEnd: 0.65, frameStart: 292, frameEnd: 352, easing: "smoothstep" },    // Davao Gulf sunset & rising AI panel
  { scrollStart: 0.65, scrollEnd: 0.78, frameStart: 354, frameEnd: 384, easing: "linear" },        // Settled AI dashboard & Bell hold (FX ch4)
  { scrollStart: 0.78, scrollEnd: 0.87, frameStart: 390, frameEnd: 428, easing: "easeInOutQuad" }, // Blue-hour Barangay Hall transition
  { scrollStart: 0.87, scrollEnd: 1.00, frameStart: 429, frameEnd: 446, easing: "smoothstep" },    // Crisp finale (skips 447..479 dead tail)
];

// Device-Adaptive Sliding-Window Memory Tier Config
const PERF_TIER_CONFIG = {
  high: {
    aheadRadius: 22,
    behindRadius: 14,
    maxBitmaps: 40,
    maxConcurrentFetches: 6,
    maxConcurrentDecodes: 3,
    maxDpr: 1.5, // Increase to 2 if sharper Retina scaling is preferred
    cacheCompressedBlobs: true,
    maxBlobs: 520,
  },
  lite: {
    aheadRadius: 14,
    behindRadius: 10,
    maxBitmaps: 26,
    maxConcurrentFetches: 4,
    maxConcurrentDecodes: 2,
    maxDpr: 1.25,
    cacheCompressedBlobs: !(navigator.connection && navigator.connection.saveData === true),
    maxBlobs: 120,
  },
};

const SCROLL_MEDIA_CONFIG = {
  mode: "auto", // "auto" | "frames" | "video" | "keyframes"
  framesPattern: "assets/frames/frame_{index}.webp", // Subpath-safe relative path (no leading /)
  framePadLength: 4,
  frameCount: 0, // Auto-detected via binary search
  maxFrameProbe: 1000,
  videoSrc: "assets/video/barangay-scroll.mp4",
  keyframes: [
    "assets/images/scene-1.jpeg",
    "assets/images/scene-2.jpeg",
    "assets/images/scene-3.jpeg",
    "assets/images/scene-4.jpeg",
    "assets/images/scene-5.jpeg",
    "assets/images/scene-6.jpeg",
  ],
};

window.CHAPTER_TIMING = CHAPTER_TIMING;
window.SCROLL_SEGMENTS = SCROLL_SEGMENTS;
window.SCROLL_MEDIA_CONFIG = SCROLL_MEDIA_CONFIG;

(() => {
  "use strict";

  function detectPerfTier() {
    const isCoarseOrSmall =
      window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 900;
    const lowMemory = typeof navigator.deviceMemory === "number" && navigator.deviceMemory <= 4;
    const lowCores =
      typeof navigator.hardwareConcurrency === "number" && navigator.hardwareConcurrency <= 4;
    const saveData = Boolean(navigator.connection && navigator.connection.saveData === true);
    return isCoarseOrSmall || lowMemory || lowCores || saveData ? "lite" : "high";
  }

  const PERF_TIER = detectPerfTier();
  const TIER_CONFIG = PERF_TIER_CONFIG[PERF_TIER];

  const FADE_EDGE = 0.015;
  const STALE_ABORT_BUFFER = 6;
  const BACKGROUND_KEEP_RADIUS = 3;

  const isTouchDevice =
    "ontouchstart" in window ||
    navigator.maxTouchPoints > 0 ||
    window.matchMedia("(pointer: coarse)").matches;

  const DAMPING_LAMBDA = isTouchDevice ? 14 : 9.5;
  const STOP_EPSILON = 0.0002;
  const MAX_DT_SEC = 0.05;
  const SEEK_THRESHOLD_SEC = 0.03;
  const SEEK_MIN_INTERVAL_MS = 16;

  // DOM References
  const root = document.documentElement;
  const header = document.getElementById("site-header");
  const topProgressFill = document.getElementById("top-progress-fill");
  const scrollTrack = document.getElementById("showcase");
  const scrollStage = document.getElementById("scroll-stage");
  const poster = document.getElementById("scroll-poster");
  const canvas = document.getElementById("scroll-canvas");
  const fxStage = document.getElementById("ambient-fx-stage");
  const fxLayerCh2 = document.getElementById("fx-layer-ch2");
  const fxLayerCh4 = document.getElementById("fx-layer-ch4");
  const video = document.getElementById("scroll-video");
  const flagWipe = document.getElementById("ph-flag-wipe");
  const scrollCue = document.getElementById("scroll-cue");
  const portalOverview = document.getElementById("portal-overview");

  const chapterEls = Array.from(document.querySelectorAll(".chapter"));
  const ch3Inner = chapterEls[2] ? chapterEls[2].querySelector(".chapter__inner") : null;
  const railDots = Array.from(document.querySelectorAll(".rail-dot"));
  const navLinks = Array.from(document.querySelectorAll(".nav-link"));
  const keyframeLayers = Array.from(document.querySelectorAll(".keyframe-layer"));
  const keyframeImgs = Array.from(document.querySelectorAll(".keyframe-img"));

  if (!scrollTrack || !scrollStage) {
    return;
  }

  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let prefersReducedMotion = reducedMotionQuery.matches;

  if (typeof reducedMotionQuery.addEventListener === "function") {
    reducedMotionQuery.addEventListener("change", (event) => {
      prefersReducedMotion = event.matches;
      applyScrollState(targetProgress, true);
    });
  }

  // Acquire GPU-accelerated 2D canvas context
  let ctx = null;
  if (canvas) {
    ctx =
      canvas.getContext("2d", { alpha: false, desynchronized: true }) ||
      canvas.getContext("2d", { alpha: false });
  }

  // Cached Layout Geometry (zero getBoundingClientRect inside scroll/rAF)
  let cachedTrackTop = 0;
  let cachedScrollable = 1;
  let cachedPortalTop = Infinity;
  let cachedInnerHeight = window.innerHeight;

  // Runtime Scroll State
  let activeTier = "keyframes";
  let targetProgress = 0;
  let smoothProgress = 0;
  let rafId = null;
  let lastTickTime = 0;
  let resizeTimer = null;
  let activeDpr = 1;

  // UI Diff Guards
  let activeChapterIndex = -1;
  let lastHeaderScrolled = false;
  let lastCueHidden = false;
  let lastFlagBeat = false;
  let lastNavBelowFold = false;
  let lastNavChapter = -1;
  let activeFx = null;
  const lastChapterOpacity = new Array(chapterEls.length).fill(-1);
  let fxStageBox = { x: 0, y: 0, width: 0, height: 0, dpr: 1 };

  // Two-Layer Memory-Bounded Sliding-Window Cache State
  const canCreateImageBitmap = typeof window.createImageBitmap === "function";
  const bitmapCache = new Map(); // Layer 1: decoded ImageBitmap / HTMLImageElement (capped at maxBitmaps)
  const blobCache = new Map(); // Layer 2: compressed WebP Blob (low RAM, zero repeat network)
  const inFlightFetches = new Map(); // Map<number, AbortController>
  const decodePending = new Set(); // Set<number>
  const failedFrames = new Set(); // Set<number>

  let pinnedBitmap = null; // Frame 0 (excluded from eviction)
  let totalFrames = 0;
  let probeCompleted = false;
  let frameSeqReady = false;
  let currentTargetIndex = 0;
  let lastEvictCenter = -1;
  let lastDrawnIndex = -1;
  let activeDrawIndex = -1;
  let scrollDirection = 1; // 1 = down, -1 = up
  let activeFetchCount = 0;
  let activeDecodeCount = 0;
  let isTabHidden = document.hidden;

  // Cached integer-aligned object-fit: cover rect
  let frameNaturalW = 0;
  let frameNaturalH = 0;
  let drawX = 0;
  let drawY = 0;
  let drawW = 0;
  let drawH = 0;

  // Tier 2: MP4 Video State
  let videoReady = false;
  let videoDuration = 0;
  let videoPrimed = false;
  let lastSeekTime = 0;
  let pendingSeekTime = null;

  // Minimal read-only diagnostic helper (zero DOM cost, zero visible UI)
  window.__ScrollEngineStats = () => ({
    tier: PERF_TIER,
    totalFrames,
    decodedCount: bitmapCache.size,
    windowCap: TIER_CONFIG.maxBitmaps,
    blobCount: blobCache.size,
    inFlight: inFlightFetches.size,
    currentFrame: lastDrawnIndex,
    targetFrame: currentTargetIndex,
    activeFx,
    fxStageBox: { ...fxStageBox },
  });

  // Console-only alignment fine-tune helper (hidden unless manually invoked)
  window.__setFxDebug = (mode) => {
    if (!fxStage) return null;
    fxStage.classList.toggle("is-fx-debug-ch2", mode === "ch2");
    fxStage.classList.toggle("is-fx-debug-ch4", mode === "ch4");
    return mode === "ch2" || mode === "ch4" ? mode : null;
  };

  // Helpers
  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function lerp(start, end, t) {
    return start + (end - start) * t;
  }

  function rangeProgress(value, start, end) {
    if (end <= start) return 0;
    return clamp((value - start) / (end - start), 0, 1);
  }

  function applySegmentEasing(t, easing) {
    const u = clamp(t, 0, 1);
    if (easing === "smoothstep") return u * u * (3 - 2 * u);
    if (easing === "easeInOutQuad") {
      return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
    }
    return u;
  }

  function mapProgressToFrame(progress, count) {
    if (count <= 1) return 0;
    const p = clamp(progress, 0, 1);
    const maxIdx = count - 1;
    const scale = count === SCROLL_SEGMENTS_REF_TOTAL ? 1 : maxIdx / Math.max(1, SCROLL_SEGMENTS_REF_TOTAL - 1);

    for (let i = 0; i < SCROLL_SEGMENTS.length; i += 1) {
      const seg = SCROLL_SEGMENTS[i];
      const isLast = i === SCROLL_SEGMENTS.length - 1;
      if (p >= seg.scrollStart && (isLast ? p <= seg.scrollEnd : p < seg.scrollEnd)) {
        const localT = rangeProgress(p, seg.scrollStart, seg.scrollEnd);
        const eased = applySegmentEasing(localT, seg.easing);
        const fStart = seg.frameStart * scale;
        const fEnd = seg.frameEnd * scale;
        return clamp(Math.round(lerp(fStart, fEnd, eased)), 0, maxIdx);
      }
    }
    return clamp(Math.round(p * maxIdx), 0, maxIdx);
  }

  function getFlagChapter() {
    for (let i = 0; i < CHAPTER_TIMING.length; i += 1) {
      if (CHAPTER_TIMING[i].flagBeat) return CHAPTER_TIMING[i];
    }
    return null;
  }

  function getChapterIndex(p) {
    const lastIdx = CHAPTER_TIMING.length - 1;
    for (let i = 0; i < CHAPTER_TIMING.length; i += 1) {
      const ch = CHAPTER_TIMING[i];
      if (i === lastIdx) {
        if (p >= ch.start) return i;
      } else if (p >= ch.start && p < ch.end) {
        return i;
      }
    }
    return 0;
  }

  function cacheLayoutMetrics() {
    const sy = window.scrollY;
    cachedInnerHeight = Math.max(1, window.innerHeight);
    cachedTrackTop = scrollTrack.getBoundingClientRect().top + sy;
    cachedScrollable = Math.max(1, scrollTrack.offsetHeight - cachedInnerHeight);
    cachedPortalTop = portalOverview
      ? portalOverview.getBoundingClientRect().top + sy
      : Infinity;
  }

  function computeTargetProgress() {
    return clamp((window.scrollY - cachedTrackTop) / cachedScrollable, 0, 1);
  }

  function scrollToProgress(progress) {
    const clamped = clamp(progress, 0, 1);
    const destY = cachedTrackTop + cachedScrollable * clamped;
    window.scrollTo({
      top: destY,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  }

  function hidePoster() {
    if (poster) {
      poster.classList.add("is-hidden");
    }
  }

  function detachVideo() {
    window.removeEventListener("touchstart", primeVideoForMobile);
    window.removeEventListener("pointerdown", primeVideoForMobile);
    if (!video) return;
    try {
      video.pause();
      video.removeAttribute("src");
      video.load();
    } catch (_err) {}
    video.style.display = "none";
  }

  function setMediaTier(tier) {
    activeTier = tier;
    scrollStage.setAttribute("data-media-tier", tier);

    if (flagWipe) {
      flagWipe.style.display = tier === "keyframes" ? "" : "none";
    }
    if (fxStage) {
      fxStage.style.display = tier === "frames" ? "" : "none";
    }
    if (tier !== "keyframes") {
      root.style.setProperty("--flag-opacity", "0");
    }
  }

  // ========================================================================
  // Canvas Setup & High-Quality Integer-Aligned Cover Geometry
  // ========================================================================
  function applySmoothing() {
    if (!ctx) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
  }

  function syncAmbientFxStageBox() {
    if (!fxStage) return;
    if (!drawW || !drawH || !activeDpr) return;
    const cssDrawW = drawW / activeDpr;
    const cssDrawH = drawH / activeDpr;
    const cssDrawX = drawX / activeDpr;
    const cssDrawY = drawY / activeDpr;
    fxStage.style.width = `${cssDrawW.toFixed(2)}px`;
    fxStage.style.height = `${cssDrawH.toFixed(2)}px`;
    fxStage.style.transform = `translate3d(${cssDrawX.toFixed(2)}px, ${cssDrawY.toFixed(2)}px, 0)`;
    fxStageBox = {
      x: Number(cssDrawX.toFixed(2)),
      y: Number(cssDrawY.toFixed(2)),
      width: Number(cssDrawW.toFixed(2)),
      height: Number(cssDrawH.toFixed(2)),
      dpr: activeDpr,
    };
  }

  function computeCoverRect() {
    if (!canvas || !frameNaturalW || !frameNaturalH) return;
    const cw = canvas.width;
    const ch = canvas.height;
    const scale = Math.max(cw / frameNaturalW, ch / frameNaturalH);
    drawW = Math.round(frameNaturalW * scale);
    drawH = Math.round(frameNaturalH * scale);
    drawX = Math.round((cw - drawW) * 0.5);
    drawY = Math.round((ch - drawH) * 0.5);
    syncAmbientFxStageBox();
  }

  function initOrResizeCanvas() {
    if (!canvas || !ctx) return;
    activeDpr = Math.min(window.devicePixelRatio || 1, TIER_CONFIG.maxDpr);
    const width = Math.max(1, scrollStage.clientWidth);
    const height = Math.max(1, scrollStage.clientHeight);
    const targetW = Math.round(width * activeDpr);
    const targetH = Math.round(height * activeDpr);

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      // Resizing resets 2D context state -> always re-apply high quality smoothing
      applySmoothing();
      computeCoverRect();
      if (frameSeqReady) {
        const redrawIdx = lastDrawnIndex;
        lastDrawnIndex = -1;
        if (redrawIdx >= 0 && bitmapCache.has(redrawIdx)) {
          drawEntryAt(redrawIdx);
        } else if (pinnedBitmap) {
          drawEntryAt(0);
        } else {
          drawNearestFrame(currentTargetIndex);
        }
      }
    } else {
      applySmoothing();
      if (!drawW || !drawH) {
        computeCoverRect();
      }
    }
  }

  // ========================================================================
  // Safe Bitmap/Image Resource Lifecycle & Sliding-Window Eviction
  // ========================================================================
  function releaseEntry(entry) {
    if (!entry) return;
    if (canCreateImageBitmap && typeof entry.close === "function") {
      try {
        entry.close();
      } catch (_err) {}
    } else if ("src" in entry) {
      try {
        entry.src = "";
      } catch (_err) {}
    }
  }

  function evictOutsideWindow(centerIndex, capOverride = TIER_CONFIG.maxBitmaps) {
    const cap = Math.max(2, capOverride);
    while (bitmapCache.size > cap) {
      let victimKey = -1;
      let farthestDist = -1;

      bitmapCache.forEach((_entry, key) => {
        if (key === 0 || key === lastDrawnIndex || key === activeDrawIndex) return;
        const dist = Math.abs(key - centerIndex);
        if (dist > farthestDist) {
          farthestDist = dist;
          victimKey = key;
        }
      });

      if (victimKey === -1) break;
      const victim = bitmapCache.get(victimKey);
      bitmapCache.delete(victimKey);
      releaseEntry(victim);
    }
  }

  function trimBlobCache(centerIndex) {
    if (!TIER_CONFIG.cacheCompressedBlobs) return;
    while (blobCache.size > TIER_CONFIG.maxBlobs) {
      let victimKey = -1;
      let farthestDist = -1;

      blobCache.forEach((_blob, key) => {
        if (key === 0 || key === lastDrawnIndex || key === currentTargetIndex) return;
        const dist = Math.abs(key - centerIndex);
        if (dist > farthestDist) {
          farthestDist = dist;
          victimKey = key;
        }
      });

      if (victimKey === -1) break;
      blobCache.delete(victimKey);
    }
  }

  function abortAllFetches() {
    inFlightFetches.forEach((controller) => {
      try {
        controller.abort();
      } catch (_err) {}
    });
    inFlightFetches.clear();
  }

  function getWindowBounds(centerIndex) {
    const maxIdx = probeCompleted
      ? Math.max(0, totalFrames - 1)
      : Math.max(0, Math.min(SCROLL_MEDIA_CONFIG.maxFrameProbe - 1, Math.max(totalFrames - 1, TIER_CONFIG.aheadRadius)));
    const behind = scrollDirection >= 0 ? TIER_CONFIG.behindRadius : TIER_CONFIG.aheadRadius;
    const ahead = scrollDirection >= 0 ? TIER_CONFIG.aheadRadius : TIER_CONFIG.behindRadius;
    return {
      min: Math.max(0, centerIndex - behind),
      max: Math.min(maxIdx, centerIndex + ahead),
    };
  }

  function abortStaleFetches(winMin, winMax) {
    const killMin = winMin - STALE_ABORT_BUFFER;
    const killMax = winMax + STALE_ABORT_BUFFER;

    inFlightFetches.forEach((controller, idx) => {
      if (idx !== 0 && (idx < killMin || idx > killMax)) {
        try {
          controller.abort();
        } catch (_err) {}
        inFlightFetches.delete(idx);
      }
    });
  }

  // ========================================================================
  // Blob / Image Decoding (ImageBitmap with HTMLImageElement fallback)
  // ========================================================================
  function buildFrameUrl(oneBasedIndex) {
    const padded = String(oneBasedIndex).padStart(SCROLL_MEDIA_CONFIG.framePadLength || 4, "0");
    return SCROLL_MEDIA_CONFIG.framesPattern.replace("{index}", padded);
  }

  function loadImageFromObjectUrl(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  async function decodeBlobToEntry(blob) {
    if (canCreateImageBitmap) {
      try {
        return await window.createImageBitmap(blob);
      } catch (_err) {
        // Graceful fallback to HTMLImageElement
      }
    }
    const objUrl = URL.createObjectURL(blob);
    const img = await loadImageFromObjectUrl(objUrl);
    if (img) {
      URL.revokeObjectURL(objUrl);
      return img;
    }
    URL.revokeObjectURL(objUrl);
    return null;
  }

  function drawEntryAt(index) {
    const entry = index === 0 && pinnedBitmap ? pinnedBitmap : bitmapCache.get(index);
    if (!ctx || !entry || !drawW || !drawH) return false;
    activeDrawIndex = index;
    try {
      ctx.drawImage(entry, drawX, drawY, drawW, drawH);
      lastDrawnIndex = index;
      hidePoster();
      return true;
    } catch (_err) {
      // Defensive guard against unexpected detached entry
      if (index !== 0) {
        bitmapCache.delete(index);
      }
      return false;
    } finally {
      activeDrawIndex = -1;
    }
  }

  function drawNearestFrame(desiredIdx) {
    if (!frameSeqReady || activeTier !== "frames") return;

    // 1. Exact frame hit
    if (bitmapCache.has(desiredIdx)) {
      if (lastDrawnIndex !== desiredIdx) {
        drawEntryAt(desiredIdx);
      }
      return;
    }

    // 2. Search outward inside currently decoded window
    let bestKey = -1;
    let bestDist = Infinity;
    bitmapCache.forEach((_entry, key) => {
      const dist = Math.abs(key - desiredIdx);
      if (dist < bestDist) {
        bestDist = dist;
        bestKey = key;
      }
    });

    if (bestKey !== -1 && bestKey !== lastDrawnIndex) {
      drawEntryAt(bestKey);
      return;
    }

    // 3. Last-resort fallback to pinned Frame 0 (never blank the canvas)
    if (bestKey === -1 && pinnedBitmap && lastDrawnIndex !== 0) {
      drawEntryAt(0);
    }
  }

  function maybeAutoSharpen(loadedIdx) {
    if (!frameSeqReady || activeTier !== "frames") return;
    if (lastDrawnIndex === -1) {
      drawEntryAt(loadedIdx);
      return;
    }
    const isExactMissing = loadedIdx === currentTargetIndex && lastDrawnIndex !== loadedIdx;
    const isCloser =
      Math.abs(loadedIdx - currentTargetIndex) < Math.abs(lastDrawnIndex - currentTargetIndex);
    if (isExactMissing || isCloser) {
      drawEntryAt(loadedIdx);
    }
  }

  // ========================================================================
  // Direction-Aware Closest-First Scheduler (Decodes + Aborting Fetches)
  // ========================================================================
  function startDecodeJob(idx, blob) {
    if (decodePending.has(idx) || bitmapCache.has(idx)) return;
    decodePending.add(idx);
    activeDecodeCount += 1;

    decodeBlobToEntry(blob)
      .then((entry) => {
        if (!entry) return;

        if (!frameNaturalW) {
          const w = entry.width || entry.naturalWidth || 0;
          const h = entry.height || entry.naturalHeight || 0;
          if (w > 0 && h > 0) {
            frameNaturalW = w;
            frameNaturalH = h;
            computeCoverRect();
          }
        }

        const bounds = getWindowBounds(currentTargetIndex);
        const outOfBounds =
          idx !== 0 &&
          (isTabHidden ||
            idx < bounds.min - STALE_ABORT_BUFFER ||
            idx > bounds.max + STALE_ABORT_BUFFER);

        if (outOfBounds) {
          // Discard immediately if user already jumped away or hid the tab
          releaseEntry(entry);
          return;
        }

        bitmapCache.set(idx, entry);
        evictOutsideWindow(currentTargetIndex);
        maybeAutoSharpen(idx);
      })
      .finally(() => {
        decodePending.delete(idx);
        activeDecodeCount = Math.max(0, activeDecodeCount - 1);
        pumpQueue();
      });
  }

  function startFetchJob(idx) {
    if (inFlightFetches.has(idx) || failedFrames.has(idx)) return;

    const controller = new AbortController();
    inFlightFetches.set(idx, controller);
    activeFetchCount += 1;

    fetch(buildFrameUrl(idx + 1), { signal: controller.signal })
      .then((res) => {
        if (!res.ok) {
          failedFrames.add(idx);
          return null;
        }
        return res.blob();
      })
      .then((blob) => {
        if (!blob || controller.signal.aborted) return;

        if (TIER_CONFIG.cacheCompressedBlobs) {
          blobCache.set(idx, blob);
          trimBlobCache(currentTargetIndex);
        }

        const bounds = getWindowBounds(currentTargetIndex);
        const stillRelevant =
          idx === 0 ||
          (!isTabHidden &&
            idx >= bounds.min - STALE_ABORT_BUFFER &&
            idx <= bounds.max + STALE_ABORT_BUFFER);

        if (stillRelevant && !bitmapCache.has(idx) && !decodePending.has(idx)) {
          if (activeDecodeCount < TIER_CONFIG.maxConcurrentDecodes) {
            startDecodeJob(idx, blob);
          } else if (!TIER_CONFIG.cacheCompressedBlobs) {
            // In saveData mode without blobCache, decode directly even if slightly queued
            startDecodeJob(idx, blob);
          }
        }
      })
      .catch(() => {
        // Silent ignore for intentional AbortError or transient cancel
      })
      .finally(() => {
        if (inFlightFetches.get(idx) === controller) {
          inFlightFetches.delete(idx);
        }
        activeFetchCount = Math.max(0, activeFetchCount - 1);
        pumpQueue();
      });
  }

  function pumpQueue() {
    if (!frameSeqReady || activeTier !== "frames" || isTabHidden) return;

    const { min, max } = getWindowBounds(currentTargetIndex);
    abortStaleFetches(min, max);

    const decodeCandidates = [];
    const fetchCandidates = [];

    for (let i = min; i <= max; i += 1) {
      if (bitmapCache.has(i) || decodePending.has(i) || failedFrames.has(i)) continue;
      if (blobCache.has(i)) {
        decodeCandidates.push(i);
      } else if (!inFlightFetches.has(i)) {
        fetchCandidates.push(i);
      }
    }

    const byProximity = (a, b) => {
      const da = Math.abs(a - currentTargetIndex);
      const db = Math.abs(b - currentTargetIndex);
      if (da !== db) return da - db;
      // Tie-break toward active scroll direction
      return scrollDirection >= 0 ? b - a : a - b;
    };

    if (decodeCandidates.length > 0 && activeDecodeCount < TIER_CONFIG.maxConcurrentDecodes) {
      decodeCandidates.sort(byProximity);
      for (let i = 0; i < decodeCandidates.length && activeDecodeCount < TIER_CONFIG.maxConcurrentDecodes; i += 1) {
        const idx = decodeCandidates[i];
        const blob = blobCache.get(idx);
        if (blob) startDecodeJob(idx, blob);
      }
    }

    if (fetchCandidates.length > 0 && activeFetchCount < TIER_CONFIG.maxConcurrentFetches) {
      fetchCandidates.sort(byProximity);
      for (let i = 0; i < fetchCandidates.length && activeFetchCount < TIER_CONFIG.maxConcurrentFetches; i += 1) {
        startFetchJob(fetchCandidates[i]);
      }
    }
  }

  function updateFrameTargetForProgress(progress) {
    if (!frameSeqReady || activeTier !== "frames" || totalFrames < 1) return;
    const desired = mapProgressToFrame(progress, totalFrames);

    if (desired !== currentTargetIndex) {
      scrollDirection = desired > currentTargetIndex ? 1 : -1;
      currentTargetIndex = desired;

      if (lastEvictCenter === -1 || Math.abs(desired - lastEvictCenter) >= 2) {
        lastEvictCenter = desired;
        evictOutsideWindow(desired);
      }
      pumpQueue();
    }

    drawNearestFrame(desired);
  }

  // ========================================================================
  // Non-Blocking Binary-Search Frame Count Discovery (1..1000, GET + Blob Reuse)
  // ========================================================================
  async function probeFrameExists(oneBasedIndex) {
    const zIdx = oneBasedIndex - 1;
    if (blobCache.has(zIdx) || bitmapCache.has(zIdx)) return true;

    try {
      const res = await fetch(buildFrameUrl(oneBasedIndex));
      if (!res.ok) return false;
      const blob = await res.blob();
      if (blob && blob.size > 0) {
        if (TIER_CONFIG.cacheCompressedBlobs && !blobCache.has(zIdx)) {
          blobCache.set(zIdx, blob);
        }
        return true;
      }
      return false;
    } catch (_err) {
      return false;
    }
  }

  async function detectExactFrameCountInBackground() {
    const maxProbe = Math.max(2, SCROLL_MEDIA_CONFIG.maxFrameProbe || 1000);
    let low = 1;
    let high = maxProbe;

    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const exists = await probeFrameExists(mid);
      if (exists) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }

    totalFrames = low;
    probeCompleted = true;
    SCROLL_MEDIA_CONFIG.frameCount = totalFrames;

    // Purge any tentative out-of-range markers gathered before probe completed
    failedFrames.forEach((idx) => {
      if (idx >= totalFrames) failedFrames.delete(idx);
    });
    blobCache.forEach((_blob, idx) => {
      if (idx >= totalFrames) blobCache.delete(idx);
    });

    console.info(
      `[ScrollEngine] Active: CANVAS_WEBP | Tier: ${PERF_TIER} | Frames: ${totalFrames} | WindowCap: ${TIER_CONFIG.maxBitmaps} | DPR: ${activeDpr}`
    );

    // Snap target to user's actual scroll position now that exact totalFrames is known
    currentTargetIndex = mapProgressToFrame(smoothProgress, totalFrames);
    lastEvictCenter = currentTargetIndex;
    trimBlobCache(currentTargetIndex);
    evictOutsideWindow(currentTargetIndex);
    pumpQueue();
    drawNearestFrame(currentTargetIndex);
  }

  async function tryInitCanvasFrames() {
    if (!canvas || !ctx) return false;

    // Step 1: Fetch & decode Frame 0 FIRST before probe or neighbor prefetch
    let firstBlob = null;
    try {
      const res = await fetch(buildFrameUrl(1));
      if (!res.ok) return false;
      firstBlob = await res.blob();
    } catch (_err) {
      // Fallback for environments where fetch() isn't permitted (e.g., file://)
      return false;
    }

    if (!firstBlob || firstBlob.size === 0) return false;

    const firstEntry = await decodeBlobToEntry(firstBlob);
    if (!firstEntry) return false;

    detachVideo();
    setMediaTier("frames");

    frameNaturalW = firstEntry.width || firstEntry.naturalWidth || 0;
    frameNaturalH = firstEntry.height || firstEntry.naturalHeight || 0;
    initOrResizeCanvas();
    computeCoverRect();

    // Pin Frame 0 forever (never evicted) & store in cache
    pinnedBitmap = firstEntry;
    bitmapCache.set(0, firstEntry);
    if (TIER_CONFIG.cacheCompressedBlobs) {
      blobCache.set(0, firstBlob);
    }

    totalFrames = 1;
    frameSeqReady = true;
    // Poster hides inside drawEntryAt only after Frame 0 paints cleanly
    const painted = drawEntryAt(0);
    if (painted) {
      hidePoster();
    }

    // Step 2: Start prefetching initial forward window immediately while probing completes
    pumpQueue();
    detectExactFrameCountInBackground();
    return true;
  }

  // ========================================================================
  // Background Tab Memory Trim & Safe Teardown
  // ========================================================================
  document.addEventListener("visibilitychange", () => {
    isTabHidden = document.hidden;
    root.classList.toggle("is-tab-hidden", isTabHidden);
    if (activeTier !== "frames") return;

    if (document.hidden) {
      abortAllFetches();
      // Trim bitmapCache down to Frame 0 + lastDrawnIndex + immediate ±3 neighbors
      const keep = new Set([0, lastDrawnIndex]);
      for (let d = -BACKGROUND_KEEP_RADIUS; d <= BACKGROUND_KEEP_RADIUS; d += 1) {
        const idx = lastDrawnIndex + d;
        if (idx >= 0) keep.add(idx);
      }

      bitmapCache.forEach((entry, key) => {
        if (!keep.has(key) && key !== activeDrawIndex) {
          bitmapCache.delete(key);
          releaseEntry(entry);
        }
      });
    } else {
      pumpQueue();
    }
  });

  function teardownAll(isBfcachePersist) {
    abortAllFetches();
    if (isBfcachePersist) {
      evictOutsideWindow(lastDrawnIndex >= 0 ? lastDrawnIndex : 0, 4);
      return;
    }
    bitmapCache.forEach((entry) => releaseEntry(entry));
    bitmapCache.clear();
    pinnedBitmap = null;
    blobCache.clear();
  }

  window.addEventListener("pagehide", (event) => {
    if (activeTier === "frames") {
      teardownAll(Boolean(event.persisted));
    }
  });

  window.addEventListener("pageshow", (event) => {
    if (event.persisted && activeTier === "frames") {
      isTabHidden = document.hidden;
      pumpQueue();
    }
  });

  window.addEventListener("beforeunload", () => {
    if (activeTier === "frames") {
      teardownAll(false);
    }
  });

  // ========================================================================
  // TIER 2: Scrubbed MP4 Video Fallback
  // ========================================================================
  function primeVideoForMobile() {
    if (videoPrimed || !video || !videoReady || activeTier !== "video") return;
    videoPrimed = true;
    try {
      const playPromise = video.play();
      if (playPromise && typeof playPromise.then === "function") {
        playPromise
          .then(() => {
            video.pause();
            syncVideoToProgress(smoothProgress, true);
          })
          .catch(() => {});
      } else {
        video.pause();
      }
    } catch (_err) {}
  }

  function syncVideoToProgress(progress, force = false) {
    if (!videoReady || !video || activeTier !== "video" || videoDuration <= 0) return;
    const targetTime = clamp(progress * videoDuration, 0, Math.max(0, videoDuration - 0.02));
    pendingSeekTime = targetTime;

    const now = performance.now();
    if (video.seeking) return;
    if (!force && now - lastSeekTime < SEEK_MIN_INTERVAL_MS) return;
    if (!force && Math.abs(video.currentTime - targetTime) <= SEEK_THRESHOLD_SEC) return;

    lastSeekTime = now;
    try {
      video.currentTime = targetTime;
    } catch (_err) {}
  }

  function tryInitVideo() {
    return new Promise((resolve) => {
      if (!video || !SCROLL_MEDIA_CONFIG.videoSrc) {
        resolve(false);
        return;
      }

      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        resolve(ok);
      };

      const timeoutId = window.setTimeout(() => {
        if (video.readyState < 1) finish(false);
      }, 4500);

      video.addEventListener(
        "loadedmetadata",
        () => {
          if (video.duration && Number.isFinite(video.duration) && video.duration > 0) {
            videoReady = true;
            videoDuration = video.duration;
            hidePoster();
            setMediaTier("video");
            syncVideoToProgress(smoothProgress, true);
            ["touchstart", "pointerdown"].forEach((evt) => {
              window.addEventListener(evt, primeVideoForMobile, { once: true, passive: true });
            });
            finish(true);
          } else {
            finish(false);
          }
        },
        { once: true }
      );

      video.addEventListener("error", () => finish(false), { once: true });

      video.addEventListener("seeked", () => {
        if (pendingSeekTime === null || activeTier !== "video") return;
        if (Math.abs(video.currentTime - pendingSeekTime) > SEEK_THRESHOLD_SEC) {
          syncVideoToProgress(smoothProgress, true);
        }
      });

      video.preload = "auto";
      video.src = SCROLL_MEDIA_CONFIG.videoSrc;
      video.load();
    });
  }

  // ========================================================================
  // TIER 3: Keyframe & Twilight Fallback
  // ========================================================================
  function loadOptionalKeyframes() {
    SCROLL_MEDIA_CONFIG.keyframes.forEach((src, index) => {
      const targetImg = keyframeImgs[index];
      if (!targetImg || !src) return;
      const probe = new Image();
      probe.decoding = "async";
      probe.onload = () => {
        if (probe.naturalWidth > 0) {
          targetImg.src = src;
          targetImg.classList.add("is-loaded");
        }
      };
      probe.onerror = () => {};
      probe.src = src;
    });
  }

  function updateKeyframeTransforms(p) {
    if (keyframeLayers.length < 6) return;

    const c1 = CHAPTER_TIMING[0];
    const c2 = CHAPTER_TIMING[1];
    const c3 = CHAPTER_TIMING[2];
    const c4 = CHAPTER_TIMING[3];
    const c5 = CHAPTER_TIMING[4];
    const c3Mid = c3.start + (c3.end - c3.start) * 0.5;
    const overlap = 0.03;

    const opacities = [
      1 - rangeProgress(p, c1.end - overlap, c1.end + overlap),
      Math.min(
        rangeProgress(p, c2.start - overlap, c2.start + overlap),
        1 - rangeProgress(p, c2.end - overlap, c2.end + overlap)
      ),
      Math.min(
        rangeProgress(p, c3.start - overlap, c3.start + overlap),
        1 - rangeProgress(p, c3Mid - 0.02, c3Mid + 0.02)
      ),
      Math.min(
        rangeProgress(p, c3Mid - 0.02, c3Mid + 0.02),
        1 - rangeProgress(p, c3.end - overlap, c3.end + overlap)
      ),
      Math.min(
        rangeProgress(p, c4.start - overlap, c4.start + overlap),
        1 - rangeProgress(p, c4.end - overlap, c4.end + overlap)
      ),
      rangeProgress(p, c5.start - overlap, c5.start + overlap),
    ];

    for (let i = 0; i < 6; i += 1) {
      const layer = keyframeLayers[i];
      const op = opacities[i];
      layer.style.opacity = op.toFixed(4);
      layer.style.visibility = op > 0.002 ? "visible" : "hidden";
    }

    const flagCh = getFlagChapter();
    if (!prefersReducedMotion && activeTier === "keyframes" && flagCh) {
      if (p >= flagCh.start && p <= flagCh.end) {
        const flagT = rangeProgress(p, flagCh.start, flagCh.end);
        const flagX = lerp(115, -120, flagT);
        const flagOp = Math.min(rangeProgress(flagT, 0, 0.14), 1 - rangeProgress(flagT, 0.86, 1.0));
        root.style.setProperty("--flag-x", `${flagX.toFixed(2)}%`);
        root.style.setProperty("--flag-opacity", flagOp.toFixed(3));
      } else {
        root.style.setProperty("--flag-opacity", "0");
      }
    } else {
      root.style.setProperty("--flag-opacity", "0");
    }
  }

  // ========================================================================
  // Chapter Choreography, Crossfades & Adaptive Scrim (Unchanged)
  // ========================================================================
  function updateNavHighlight(chapterIdx, force = false) {
    const belowFold = cachedPortalTop - window.scrollY <= cachedInnerHeight * 0.4;
    if (!force && belowFold === lastNavBelowFold && chapterIdx === lastNavChapter) return;
    lastNavBelowFold = belowFold;
    lastNavChapter = chapterIdx;

    navLinks.forEach((link) => {
      const targetAttr = link.getAttribute("data-chapter-target");
      const scrollAttr = link.getAttribute("data-scroll-target");
      let active = false;

      if (belowFold && scrollAttr === "#portal-overview") {
        active = true;
      } else if (!belowFold && targetAttr !== null) {
        const mapped = Number(targetAttr);
        if (mapped === 0 && chapterIdx === 0) active = true;
        if (mapped === 1 && (chapterIdx === 1 || chapterIdx === 2)) active = true;
        if (mapped === 3 && (chapterIdx === 3 || chapterIdx === 4)) active = true;
      }

      link.classList.toggle("is-active", active);
    });
  }

  function computeChapterOpacity(ch, index, p) {
    const lastIdx = CHAPTER_TIMING.length - 1;
    const span = Math.max(0.001, ch.end - ch.start);

    if (ch.flagBeat) {
      if (p < ch.start || p > ch.end) return 0;
      const flagT = clamp((p - ch.start) / span, 0, 1);
      return Math.min(rangeProgress(flagT, 0.15, 0.35), 1 - rangeProgress(flagT, 0.75, 0.95));
    }

    if (index === lastIdx) {
      if (p < ch.start) return 0;
      return rangeProgress(p, ch.start, Math.min(ch.end, ch.start + FADE_EDGE));
    }

    if (p < ch.start || p >= ch.end) return 0;
    const fadeIn = index === 0 ? 1 : rangeProgress(p, ch.start, Math.min(ch.end, ch.start + FADE_EDGE));
    const fadeOut = 1 - rangeProgress(p, Math.max(ch.start, ch.end - FADE_EDGE), ch.end);
    return Math.min(fadeIn, fadeOut);
  }

  function updateFlagPeakMotion(p, flagCh) {
    if (!ch3Inner || !flagCh) return;
    if (prefersReducedMotion) {
      ch3Inner.style.transform = "";
      return;
    }

    const span = Math.max(0.001, flagCh.end - flagCh.start);
    const flagT = clamp((p - flagCh.start) / span, 0, 1);

    let yPx = 0;
    let scaleVal = 1;
    if (flagT < 0.35) {
      const et = rangeProgress(flagT, 0.15, 0.35);
      yPx = lerp(16, 0, et);
      scaleVal = lerp(0.95, 1.0, et);
    } else if (flagT > 0.75) {
      const xt = rangeProgress(flagT, 0.75, 0.95);
      yPx = lerp(0, -18, xt);
      scaleVal = lerp(1.0, 0.98, xt);
    }

    ch3Inner.style.transform = `translate3d(0, ${yPx.toFixed(2)}px, 0) scale(${scaleVal.toFixed(4)})`;
  }

  function updateAmbientFxState(index, p, force = false) {
    let nextFx = null;
    if (activeTier === "frames") {
      const ch = CHAPTER_TIMING[index];
      if (ch && ch.fxId && Array.isArray(ch.fxWindow)) {
        const [minS, maxS] = ch.fxWindow;
        if (p >= minS && p <= maxS) {
          nextFx = ch.fxId;
        }
      }
    }

    if (force || nextFx !== activeFx) {
      activeFx = nextFx;
      if (fxLayerCh2) fxLayerCh2.classList.toggle("is-fx-active", nextFx === "ch2");
      if (fxLayerCh4) fxLayerCh4.classList.toggle("is-fx-active", nextFx === "ch4");
    }
  }

  function updateActiveChapter(index, p, force = false) {
    const flagCh = getFlagChapter();
    const isFlagBeat = Boolean(flagCh && p >= flagCh.start && p <= flagCh.end);

    if (force || isFlagBeat !== lastFlagBeat) {
      lastFlagBeat = isFlagBeat;
      scrollStage.classList.toggle("is-flag-beat", isFlagBeat);
    }

    updateAmbientFxState(index, p, force);

    chapterEls.forEach((el, i) => {
      const ch = CHAPTER_TIMING[i];
      if (!ch) return;
      const op = computeChapterOpacity(ch, i, p);
      if (force || Math.abs(op - lastChapterOpacity[i]) > 0.002) {
        lastChapterOpacity[i] = op;
        el.style.opacity = op.toFixed(3);
      }
    });

    if (flagCh && p >= flagCh.start - 0.02 && p <= flagCh.end + 0.02) {
      updateFlagPeakMotion(p, flagCh);
    }

    if (force || index !== activeChapterIndex) {
      activeChapterIndex = index;

      chapterEls.forEach((el, i) => {
        const isCurrent = i === index;
        el.classList.toggle("is-active", isCurrent);
        el.setAttribute("aria-hidden", isCurrent ? "false" : "true");
        if ("inert" in el) {
          el.inert = !isCurrent;
        }
      });

      railDots.forEach((dot, i) => {
        const isCurrent = i === index;
        dot.classList.toggle("is-active", isCurrent);
        dot.setAttribute("aria-selected", isCurrent ? "true" : "false");
      });
    }

    updateNavHighlight(index, force);
  }

  function applyScrollState(p, force = false) {
    if (topProgressFill) {
      topProgressFill.style.transform = `scaleX(${p.toFixed(4)})`;
    }

    const cueHidden = p >= 0.04;
    if (force || cueHidden !== lastCueHidden) {
      lastCueHidden = cueHidden;
      if (scrollCue) scrollCue.classList.toggle("is-hidden", cueHidden);
    }

    const headerScrolled = cachedPortalTop - window.scrollY <= 84;
    if (force || headerScrolled !== lastHeaderScrolled) {
      lastHeaderScrolled = headerScrolled;
      if (header) header.classList.toggle("is-over-portal", headerScrolled);
    }

    updateActiveChapter(getChapterIndex(p), p, force);

    if (activeTier === "frames") {
      updateFrameTargetForProgress(p);
    } else if (activeTier === "video") {
      syncVideoToProgress(p, false);
    } else {
      updateKeyframeTransforms(p);
    }
  }

  // ========================================================================
  // Frame-Rate-Independent Exponential Damping + Idle Sleep (0% idle CPU)
  // ========================================================================
  function tick(now) {
    const dt = lastTickTime === 0 ? 1 / 60 : Math.min((now - lastTickTime) / 1000, MAX_DT_SEC);
    lastTickTime = now;

    if (prefersReducedMotion) {
      smoothProgress = targetProgress;
      applyScrollState(smoothProgress);
      rafId = null;
      lastTickTime = 0;
      return;
    }

    const smoothFactor = 1 - Math.exp(-DAMPING_LAMBDA * dt);
    smoothProgress += (targetProgress - smoothProgress) * smoothFactor;

    if (Math.abs(targetProgress - smoothProgress) < STOP_EPSILON) {
      smoothProgress = targetProgress;
      applyScrollState(smoothProgress);
      rafId = null;
      lastTickTime = 0;
      return;
    }

    applyScrollState(smoothProgress);
    rafId = window.requestAnimationFrame(tick);
  }

  function onScroll() {
    targetProgress = computeTargetProgress();
    if (rafId === null) {
      lastTickTime = 0;
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function handleLayoutChange() {
    cacheLayoutMetrics();
    initOrResizeCanvas();
    targetProgress = computeTargetProgress();
    if (rafId === null) {
      lastTickTime = 0;
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function onResizeDebounced() {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(handleLayoutChange, 100);
  }

  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onResizeDebounced, { passive: true });

  if ("ResizeObserver" in window) {
    const ro = new ResizeObserver(() => onResizeDebounced());
    ro.observe(scrollTrack);
  }

  // ========================================================================
  // Chapter Click-to-Scroll, Keyboard Rail Navigation & Smooth Anchors
  // ========================================================================
  document.addEventListener("click", (event) => {
    const chapterTrigger = event.target.closest("[data-chapter-target]");
    if (chapterTrigger) {
      const idx = Number(chapterTrigger.getAttribute("data-chapter-target"));
      if (CHAPTER_TIMING[idx]) {
        event.preventDefault();
        scrollToProgress(CHAPTER_TIMING[idx].jumpTo);
      }
      return;
    }

    const jumpTrigger = event.target.closest("[data-jump-progress]");
    if (jumpTrigger) {
      const dest = Number(jumpTrigger.getAttribute("data-jump-progress"));
      if (Number.isFinite(dest)) {
        event.preventDefault();
        scrollToProgress(dest);
      }
      return;
    }

    const scrollTarget = event.target.closest("[data-scroll-target]");
    if (scrollTarget) {
      const selector = scrollTarget.getAttribute("data-scroll-target");
      const targetEl = selector ? document.querySelector(selector) : null;
      if (targetEl) {
        event.preventDefault();
        targetEl.scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth" });
      }
    }
  });

  const railList = document.querySelector(".chapter-rail__list");
  if (railList) {
    railList.addEventListener("keydown", (event) => {
      const currentIdx = railDots.indexOf(document.activeElement);
      if (currentIdx === -1) return;

      let nextIdx = -1;
      if (event.key === "ArrowDown" || event.key === "ArrowRight") {
        nextIdx = Math.min(CHAPTER_TIMING.length - 1, currentIdx + 1);
      } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
        nextIdx = Math.max(0, currentIdx - 1);
      } else if (event.key === "Home") {
        nextIdx = 0;
      } else if (event.key === "End") {
        nextIdx = CHAPTER_TIMING.length - 1;
      }

      if (nextIdx !== -1 && nextIdx !== currentIdx) {
        event.preventDefault();
        railDots[nextIdx].focus();
        scrollToProgress(CHAPTER_TIMING[nextIdx].jumpTo);
      }
    });
  }

  // ========================================================================
  // Below-the-Fold Bento Mini-Interactions (GIS Pins & Analytics Bars)
  // ========================================================================
  const pinButtons = Array.from(document.querySelectorAll(".map-pin-btn"));
  const tooltipTitle = document.getElementById("mini-gis-tooltip-title");
  const tooltipDetail = document.getElementById("mini-gis-tooltip-detail");

  function selectMapPin(btn) {
    pinButtons.forEach((item) => item.classList.remove("is-selected"));
    btn.classList.add("is-selected");
    if (tooltipTitle) tooltipTitle.textContent = btn.getAttribute("data-pin-title") || "";
    if (tooltipDetail) tooltipDetail.textContent = btn.getAttribute("data-pin-detail") || "";
  }

  pinButtons.forEach((btn) => {
    btn.addEventListener("click", () => selectMapPin(btn));
    btn.addEventListener("mouseenter", () => selectMapPin(btn));
    btn.addEventListener("focus", () => selectMapPin(btn));
  });

  const analyticsCard = document.getElementById("analytics-bento-card");
  if (analyticsCard) {
    if ("IntersectionObserver" in window && !prefersReducedMotion) {
      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              analyticsCard.classList.add("is-visible");
              observer.unobserve(analyticsCard);
            }
          });
        },
        { threshold: 0.25 }
      );
      observer.observe(analyticsCard);
    } else {
      analyticsCard.classList.add("is-visible");
    }
  }

  // ========================================================================
  // Startup Tier Auto-Detection
  // ========================================================================
  async function initMediaEngine() {
    cacheLayoutMetrics();
    targetProgress = computeTargetProgress();
    smoothProgress = targetProgress;
    applyScrollState(smoothProgress, true);

    const mode = SCROLL_MEDIA_CONFIG.mode || "auto";

    if (mode === "keyframes") {
      hidePoster();
      setMediaTier("keyframes");
      loadOptionalKeyframes();
      console.info("[ScrollEngine] Active: KEYFRAME_FALLBACK");
      return;
    }

    if (mode === "auto" || mode === "frames") {
      const okFrames = await tryInitCanvasFrames();
      if (okFrames) return;
      if (mode === "frames") {
        hidePoster();
        setMediaTier("keyframes");
        loadOptionalKeyframes();
        console.info("[ScrollEngine] Active: KEYFRAME_FALLBACK");
        return;
      }
    }

    if (mode === "auto" || mode === "video") {
      const okVideo = await tryInitVideo();
      if (okVideo) {
        console.info("[ScrollEngine] Active: MP4_VIDEO");
        return;
      }
    }

    hidePoster();
    setMediaTier("keyframes");
    loadOptionalKeyframes();
    applyScrollState(smoothProgress, true);
    console.info("[ScrollEngine] Active: KEYFRAME_FALLBACK");
  }

  initMediaEngine();
})();
