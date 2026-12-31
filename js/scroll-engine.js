/* ==========================================================================
   Smart Barangay System — Panabo City, Davao del Norte
   Zero-Lag 60fps 3-Tier Scroll-Scrubbing Engine & Chapter Controller
   Pure Vanilla ES6+ · Zero Dependencies
   ========================================================================== */

// Single Source of Truth: drives chapter visibility, boundary fades, nav/rail jumps & Flag beat.
const CHAPTER_TIMING = [
  { id: "chapter-1", label: "Panabo",              start: 0.00, end: 0.22, jumpTo: 0.04, flagBeat: false },
  { id: "chapter-2", label: "01 Auto-Scan",        start: 0.22, end: 0.44, jumpTo: 0.30, flagBeat: false },
  { id: "chapter-3", label: "02 Tatak Pilipino",   start: 0.44, end: 0.56, jumpTo: 0.50, flagBeat: true  },
  { id: "chapter-4", label: "03 Matalinong Datos", start: 0.56, end: 0.78, jumpTo: 0.66, flagBeat: false },
  { id: "chapter-5", label: "04 Portal",           start: 0.78, end: 1.00, jumpTo: 0.90, flagBeat: false },
];

const SCROLL_MEDIA_CONFIG = {
  mode: "auto", // "auto" | "frames" | "video" | "keyframes"
  framesPattern: "assets/frames/frame_{index}.webp",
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
window.SCROLL_MEDIA_CONFIG = SCROLL_MEDIA_CONFIG;

(() => {
  "use strict";

  const FADE_EDGE = 0.015;

  const isTouchDevice =
    "ontouchstart" in window ||
    navigator.maxTouchPoints > 0 ||
    window.matchMedia("(pointer: coarse)").matches;

  const DAMPING_LAMBDA = isTouchDevice ? 14 : 9.5;
  const STOP_EPSILON = 0.0002;
  const MAX_DT_SEC = 0.05;
  const PRELOAD_CONCURRENCY = 12;
  const PRIORITY_STRIDE = 6;
  const MAX_CANVAS_DPR = 1.5;
  const SEEK_THRESHOLD_SEC = 0.03;
  const SEEK_MIN_INTERVAL_MS = 16;

  // DOM References
  const root = document.documentElement;
  const header = document.getElementById("site-header");
  const topProgressFill = document.getElementById("top-progress-fill");
  const scrollTrack = document.getElementById("showcase");
  const scrollStage = document.getElementById("scroll-stage");
  const canvas = document.getElementById("scroll-canvas");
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

  // Cached Layout Geometry (zero getBoundingClientRect calls inside scroll/rAF)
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

  // UI Diff Guards
  let activeChapterIndex = -1;
  let lastHeaderScrolled = false;
  let lastCueHidden = false;
  let lastFlagBeat = false;
  let lastNavBelowFold = false;
  let lastNavChapter = -1;
  const lastChapterOpacity = new Array(chapterEls.length).fill(-1);

  // Tier 1: Canvas WebP Frame Sequence State
  let totalFrames = 0;
  let frameCache = [];
  let frameLoaded = [];
  let frameLoading = [];
  let frameSeqReady = false;
  let lastDrawnFrameIndex = -1;
  let frameNaturalW = 0;
  let frameNaturalH = 0;
  let drawX = 0;
  let drawY = 0;
  let drawW = 0;
  let drawH = 0;
  const canCreateImageBitmap = typeof window.createImageBitmap === "function";

  // Tier 2: MP4 Video State
  let videoReady = false;
  let videoDuration = 0;
  let videoPrimed = false;
  let lastSeekTime = 0;
  let pendingSeekTime = null;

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
    if (tier !== "keyframes") {
      root.style.setProperty("--flag-opacity", "0");
    }
  }

  // ========================================================================
  // TIER 1: 1-Indexed Canvas WebP Sequence + Pre-Decoded ImageBitmap Cache
  // ========================================================================
  function buildFrameUrl(oneBasedIndex) {
    const padded = String(oneBasedIndex).padStart(SCROLL_MEDIA_CONFIG.framePadLength || 4, "0");
    return SCROLL_MEDIA_CONFIG.framesPattern.replace("{index}", padded);
  }

  function computeCoverRect() {
    if (!canvas || !frameNaturalW || !frameNaturalH) return;
    const cw = canvas.width;
    const ch = canvas.height;
    const scale = Math.max(cw / frameNaturalW, ch / frameNaturalH);
    drawW = frameNaturalW * scale;
    drawH = frameNaturalH * scale;
    drawX = (cw - drawW) * 0.5;
    drawY = (ch - drawH) * 0.5;
  }

  function resizeCanvas() {
    if (!canvas || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_CANVAS_DPR);
    const width = Math.max(1, scrollStage.clientWidth);
    const height = Math.max(1, scrollStage.clientHeight);
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      computeCoverRect();
      lastDrawnFrameIndex = -1;
      if (frameSeqReady) {
        drawFrameForProgress(smoothProgress);
      }
    }
  }

  function decodeToBitmap(img) {
    if (!canCreateImageBitmap) return Promise.resolve(img);
    return window.createImageBitmap(img).catch(() => img);
  }

  function probeRawImage(oneBasedIndex) {
    return new Promise((resolve) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
      img.onerror = () => resolve(null);
      img.src = buildFrameUrl(oneBasedIndex);
    });
  }

  function storeFrameBitmap(zeroIdx, imgOrBitmap, natW, natH) {
    if (!frameNaturalW && natW > 0 && natH > 0) {
      frameNaturalW = natW;
      frameNaturalH = natH;
      computeCoverRect();
    }
    frameCache[zeroIdx] = imgOrBitmap;
    frameLoaded[zeroIdx] = true;
    frameLoading[zeroIdx] = false;
  }

  function drawBitmapAt(index) {
    const bmp = frameCache[index];
    if (!ctx || !bmp || !drawW || !drawH) return;
    ctx.drawImage(bmp, drawX, drawY, drawW, drawH);
    lastDrawnFrameIndex = index;
  }

  function findNearestLoadedFrame(targetIndex) {
    if (frameLoaded[targetIndex]) return targetIndex;
    const maxOffset = Math.max(targetIndex, totalFrames - 1 - targetIndex);
    for (let offset = 1; offset <= maxOffset; offset += 1) {
      const left = targetIndex - offset;
      const right = targetIndex + offset;
      if (left >= 0 && frameLoaded[left]) return left;
      if (right < totalFrames && frameLoaded[right]) return right;
    }
    return -1;
  }

  function drawFrameForProgress(progress) {
    if (!frameSeqReady || activeTier !== "frames" || totalFrames < 1) return;
    const desired = clamp(Math.round(progress * (totalFrames - 1)), 0, totalFrames - 1);
    const chosen = findNearestLoadedFrame(desired);
    if (chosen === -1 || chosen === lastDrawnFrameIndex) return;
    drawBitmapAt(chosen);
  }

  function maybeUpdateCanvasForLoadedFrame(zeroIdx) {
    if (!frameSeqReady || activeTier !== "frames" || totalFrames < 1) return;
    if (lastDrawnFrameIndex === -1) {
      drawBitmapAt(zeroIdx);
      return;
    }
    const desired = clamp(Math.round(smoothProgress * (totalFrames - 1)), 0, totalFrames - 1);
    if (Math.abs(zeroIdx - desired) < Math.abs(lastDrawnFrameIndex - desired)) {
      drawBitmapAt(zeroIdx);
    }
  }

  async function detectExactFrameCount(firstProbeImg) {
    const probedImages = new Map();
    probedImages.set(1, firstProbeImg);

    const maxProbe = Math.max(2, SCROLL_MEDIA_CONFIG.maxFrameProbe || 1000);
    let low = 1;
    let high = maxProbe;

    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const img = await probeRawImage(mid);
      if (img) {
        probedImages.set(mid, img);
        low = mid;
      } else {
        high = mid - 1;
      }
    }

    return { count: low, probedImages };
  }

  async function loadAndDecodeFrame(zeroIdx) {
    if (frameLoaded[zeroIdx] || frameLoading[zeroIdx]) return frameLoaded[zeroIdx];
    frameLoading[zeroIdx] = true;

    const img = await probeRawImage(zeroIdx + 1);
    if (!img) {
      frameLoading[zeroIdx] = false;
      return false;
    }

    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    const bmp = await decodeToBitmap(img);
    storeFrameBitmap(zeroIdx, bmp, natW, natH);
    maybeUpdateCanvasForLoadedFrame(zeroIdx);
    return true;
  }

  async function progressivePreloadFrames(count) {
    const queue = [];
    const seen = new Set();

    for (let i = 0; i < count; i += PRIORITY_STRIDE) {
      if (!frameLoaded[i] && !seen.has(i)) {
        queue.push(i);
        seen.add(i);
      }
    }
    if (count > 1 && !frameLoaded[count - 1] && !seen.has(count - 1)) {
      queue.push(count - 1);
      seen.add(count - 1);
    }
    for (let i = 0; i < count; i += 1) {
      if (!frameLoaded[i] && !seen.has(i)) {
        queue.push(i);
        seen.add(i);
      }
    }

    let cursor = 0;
    async function worker() {
      while (cursor < queue.length) {
        const idx = queue[cursor];
        cursor += 1;
        await loadAndDecodeFrame(idx);
      }
    }

    const workers = [];
    const workerCount = Math.min(PRELOAD_CONCURRENCY, queue.length);
    for (let w = 0; w < workerCount; w += 1) {
      workers.push(worker());
    }
    await Promise.all(workers);
  }

  async function tryInitCanvasFrames() {
    if (!canvas || !ctx) return false;

    const firstImg = await probeRawImage(1);
    if (!firstImg) return false;

    detachVideo();
    setMediaTier("frames");

    frameNaturalW = firstImg.naturalWidth;
    frameNaturalH = firstImg.naturalHeight;
    resizeCanvas();

    const firstBitmap = await decodeToBitmap(firstImg);
    frameCache = [firstBitmap];
    frameLoaded = [true];
    frameLoading = [false];
    totalFrames = 1;
    frameSeqReady = true;
    drawBitmapAt(0);

    const { count, probedImages } = await detectExactFrameCount(firstImg);
    totalFrames = count;
    SCROLL_MEDIA_CONFIG.frameCount = count;

    const nextCache = new Array(count);
    const nextLoaded = new Array(count).fill(false);
    const nextLoading = new Array(count).fill(false);
    nextCache[0] = firstBitmap;
    nextLoaded[0] = true;
    frameCache = nextCache;
    frameLoaded = nextLoaded;
    frameLoading = nextLoading;

    const reuseTasks = [];
    probedImages.forEach((img, oneBased) => {
      if (oneBased > 1 && oneBased <= count) {
        const zIdx = oneBased - 1;
        nextLoading[zIdx] = true;
        reuseTasks.push(
          decodeToBitmap(img).then((bmp) => {
            storeFrameBitmap(zIdx, bmp, img.naturalWidth, img.naturalHeight);
          })
        );
      }
    });
    if (reuseTasks.length > 0) {
      await Promise.all(reuseTasks);
    }

    console.info(`[ScrollEngine] Active: CANVAS_WEBP | Frames detected: ${totalFrames}`);

    lastDrawnFrameIndex = -1;
    drawFrameForProgress(smoothProgress);

    progressivePreloadFrames(count);
    return true;
  }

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
  // TIER 3: Keyframe & Minimalist Daylight Fallback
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
  // Chapter Choreography, Clean Crossfades & Adaptive White-Mist Flag Scrim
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

  function updateActiveChapter(index, p, force = false) {
    const flagCh = getFlagChapter();
    const isFlagBeat = Boolean(flagCh && p >= flagCh.start && p <= flagCh.end);

    if (force || isFlagBeat !== lastFlagBeat) {
      lastFlagBeat = isFlagBeat;
      scrollStage.classList.toggle("is-flag-beat", isFlagBeat);
    }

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
      drawFrameForProgress(p);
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
    resizeCanvas();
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
      setMediaTier("keyframes");
      loadOptionalKeyframes();
      console.info("[ScrollEngine] Active: KEYFRAME_FALLBACK");
      return;
    }

    if (mode === "auto" || mode === "frames") {
      const okFrames = await tryInitCanvasFrames();
      if (okFrames) return;
      if (mode === "frames") {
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

    setMediaTier("keyframes");
    loadOptionalKeyframes();
    applyScrollState(smoothProgress, true);
    console.info("[ScrollEngine] Active: KEYFRAME_FALLBACK");
  }

  initMediaEngine();
})();
