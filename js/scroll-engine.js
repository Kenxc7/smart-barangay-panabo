/* ==========================================================================
   Smart Barangay System — Panabo City, Davao del Norte
   6-Scene Bidirectional Dual-Video Cinema Engine
   Pure Vanilla ES6+ · Smooth Crossfade Fallbacks · Relative Paths Only
   ========================================================================== */

const ENGINE_CONFIG = {
  scene1AutoLoop: true,          // true = plays cinemagraph loop-1.mp4 while parked on Scene 1; false = stays static on scene-1.jpeg
  transitionPlaybackRate: 1.85,  // 3.0s Omni clip @ 1.85x = ~1.62s snappy transition (range 1.0 - 2.0)
  handoffLeadSec: 0.14,          // begin 140ms zero-flash crossfade into landing loop before transition video ends
  readyTimeoutMs: 900,           // wait up to 900ms for real MP4 clips before falling back to smooth crossfade
  fallbackCrossfadeMs: 550,      // smooth crossfade duration when MP4 is missing or jumping non-adjacent scenes
  flagCrossfadeMs: 500,          // clean opacity crossfade when entering/exiting Scene 4 without MP4 (no duplicate flag!)
  handoffFadeMs: 140,            // crossfade duration from transition video -> active scene loop
  safetyUnlockMs: 3200,          // hard failsafe so scrolling can never stay locked
  wheelMinDelta: 24,
  swipeMinDelta: 42,
};

const SCENES = [
  { id: "gis-map",   hash: "#gis-map",   label: "GIS Map",     align: "left",          img: "assets/images/scene-1.jpeg", loopVideo: "assets/loops/loop-1.mp4", nextTrans: "assets/transitions/trans-1-2.mp4", prevTrans: null,                               wipeOut: "cloud-morning",  wipeIn: null             },
  { id: "profiling", hash: "#profiling", label: "Profiling",   align: "right",         img: "assets/images/scene-2.jpeg", loopVideo: "assets/loops/loop-2.mp4", nextTrans: "assets/transitions/trans-2-3.mp4", prevTrans: "assets/transitions/trans-2-1.mp4", wipeOut: "cloud-mist",     wipeIn: "cloud-morning"  },
  { id: "auto-scan", hash: "#auto-scan", label: "Auto-Scan",   align: "top-left",      img: "assets/images/scene-3.jpeg", loopVideo: "assets/loops/loop-3.mp4", nextTrans: "assets/transitions/trans-3-4.mp4", prevTrans: "assets/transitions/trans-3-2.mp4", wipeOut: "none",           wipeIn: "cloud-mist"     },
  { id: "bayanihan", hash: "#bayanihan", label: "Bayanihan",   align: "center",        img: "assets/images/scene-4.jpeg", loopVideo: "assets/loops/loop-4.mp4", nextTrans: "assets/transitions/trans-4-5.mp4", prevTrans: "assets/transitions/trans-4-3.mp4", wipeOut: "none",           wipeIn: "none"           },
  { id: "ai-alerts", hash: "#ai-alerts", label: "AI & Alerts", align: "bottom-left",   img: "assets/images/scene-5.jpeg", loopVideo: "assets/loops/loop-5.mp4", nextTrans: "assets/transitions/trans-5-6.mp4", prevTrans: "assets/transitions/trans-5-4.mp4", wipeOut: "cloud-twilight", wipeIn: "none"           },
  { id: "portal",    hash: "#portal",    label: "Portal",      align: "bottom-center", img: "assets/images/scene-6.jpeg", loopVideo: "assets/loops/loop-6.mp4", nextTrans: null,                               prevTrans: "assets/transitions/trans-6-5.mp4", wipeOut: null,             wipeIn: "cloud-twilight" },
];

window.ENGINE_CONFIG = ENGINE_CONFIG;
window.SCENES = SCENES;

(() => {
  "use strict";

  const viewport = document.getElementById("stage-viewport");
  const topProgressFill = document.getElementById("top-progress-fill");
  const scrollCue = document.getElementById("scroll-cue");
  const announcer = document.getElementById("scene-announcer");
  const transVideo = document.getElementById("transition-video");
  const cloudWipe = document.getElementById("cloud-wipe-layer");

  const sceneEls = Array.from(document.querySelectorAll(".scene[data-scene]"));
  const chapterEls = Array.from(document.querySelectorAll(".chapter[data-chapter]"));
  const navLinks = Array.from(document.querySelectorAll(".nav-link[data-scene-target]"));
  const railDots = Array.from(document.querySelectorAll(".rail-dot[data-scene-target]"));

  if (!viewport || sceneEls.length === 0) return;

  const posterEls = sceneEls.map((el) => el.querySelector(".scene__poster"));
  const loopVideos = sceneEls.map((el) => el.querySelector(".scene__loop-video"));

  // Enforce required looping attributes right at startup on every scene video
  loopVideos.forEach((video) => {
    if (!video) return;
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("muted", "");
    video.setAttribute("loop", "");
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
  });

  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let prefersReducedMotion = reducedMotionQuery.matches;

  // Runtime state
  let activeScene = 0;
  let lastDirection = null;
  let isTransitioning = false;
  let activeRunId = 0;

  let safetyTimer = null;
  let readyTimer = null;
  let coverTimer = null;
  let handoffFadeTimer = null;
  let handoffDeadlineTimer = null;
  let fallbackSwapTimer = null;
  let fallbackEndTimer = null;
  let rvfcHandle = null;
  let rafWatcherId = null;

  let touchStartY = null;
  let touchStartX = null;
  let touchIgnored = false;
  let currentTransSrc = null;

  const failedTransUrls = new Set();
  const loopFailed = SCENES.map(() => false);
  const loopState = SCENES.map(() => ({
    imgLoaded: false,
    srcSet: false,
    ready: false,
    bound: false,
  }));
  loopState[0].imgLoaded = true;

  // Two tiny paused metadata-only prewarm buffers so BOTH forward & reverse clips stay warm
  const prewarmBuffers = {
    next: createPrewarmVideo(),
    prev: createPrewarmVideo(),
  };

  function createPrewarmVideo() {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "metadata";
    v.setAttribute("muted", "");
    v.setAttribute("playsinline", "");
    return v;
  }

  // ========================================================================
  // Console Diagnostic Helper (Zero UI Clutter)
  // ========================================================================
  window.__StageDebug = () => {
    const activeVideo = loopVideos[activeScene];
    const cfg = SCENES[activeScene];
    return {
      activeScene,
      lastDirection,
      isTransitioning,
      playbackRate: ENGINE_CONFIG.transitionPlaybackRate,
      scene1AutoLoop: ENGINE_CONFIG.scene1AutoLoop,
      reducedMotion: prefersReducedMotion,
      activeLoop: {
        id: cfg ? cfg.id : null,
        src: activeVideo
          ? activeVideo.currentSrc || activeVideo.getAttribute("src") || activeVideo.getAttribute("data-src") || ""
          : "",
        paused: activeVideo ? activeVideo.paused : true,
        readyState: activeVideo ? activeVideo.readyState : 0,
        loop: activeVideo ? activeVideo.loop : false,
        currentTime: activeVideo ? Number(activeVideo.currentTime.toFixed(3)) : 0,
        failed: Boolean(loopFailed[activeScene]),
      },
      transAvailable: {
        next: Boolean(cfg && cfg.nextTrans && !failedTransUrls.has(cfg.nextTrans)),
        prev: Boolean(cfg && cfg.prevTrans && !failedTransUrls.has(cfg.prevTrans)),
      },
      loops: SCENES.map((s, i) => {
        const v = loopVideos[i];
        return {
          id: s.id,
          src: v ? v.currentSrc || v.getAttribute("src") || v.getAttribute("data-src") || "" : "",
          readyState: v ? v.readyState : 0,
          paused: v ? v.paused : true,
          loop: v ? v.loop : false,
          failed: Boolean(loopFailed[i]),
        };
      }),
    };
  };

  // ========================================================================
  // Lazy Hydration & Loop Playback Helpers (Relative Paths Only)
  // ========================================================================
  function hydrateScenePoster(idx) {
    const img = posterEls[idx];
    if (!img) return;
    const dataSrc = img.getAttribute("data-src");
    if (dataSrc && !img.getAttribute("src")) {
      img.addEventListener(
        "load",
        () => {
          loopState[idx].imgLoaded = true;
        },
        { once: true }
      );
      img.addEventListener(
        "error",
        () => {
          console.warn("[ScrollEngine] Scene poster failed to load:", dataSrc);
        },
        { once: true }
      );
      img.setAttribute("src", dataSrc);
    }
  }

  function markVideoReadyIfActive(idx) {
    const sceneEl = sceneEls[idx];
    if (!sceneEl || loopFailed[idx]) return;
    loopState[idx].ready = true;
    sceneEl.classList.add("is-video-ready");
  }

  function bindLoopEvents(idx, video, cfg) {
    if (loopState[idx].bound) return;
    loopState[idx].bound = true;

    const onReady = () => {
      markVideoReadyIfActive(idx);
      if (idx === activeScene && !document.hidden && !prefersReducedMotion) {
        playLoop(idx);
      }
    };

    video.addEventListener("loadeddata", onReady);
    video.addEventListener("canplay", onReady);
    video.addEventListener("playing", () => {
      markVideoReadyIfActive(idx);
    });

    // Some browsers occasionally pause looped MP4s; restart smoothly if still active
    video.addEventListener("ended", () => {
      if (idx === activeScene && video.loop && !document.hidden && !prefersReducedMotion && !loopFailed[idx]) {
        const p = video.play();
        if (p && typeof p.catch === "function") {
          p.catch(() => {});
        }
      }
    });

    video.addEventListener("error", () => {
      loopFailed[idx] = true;
      sceneEls[idx].classList.remove("is-video-ready");
      console.warn("[ScrollEngine] Loop video failed to load:", cfg.loopVideo);
    });
  }

  function hydrateLoopVideo(idx, preloadMode = "metadata") {
    if (prefersReducedMotion || loopFailed[idx]) return;
    const video = loopVideos[idx];
    const cfg = SCENES[idx];
    if (!video || !cfg || !cfg.loopVideo) return;

    bindLoopEvents(idx, video, cfg);

    if (!loopState[idx].srcSet) {
      loopState[idx].srcSet = true;
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      video.setAttribute("muted", "");
      video.setAttribute("loop", "");
      video.setAttribute("playsinline", "");
      video.setAttribute("webkit-playsinline", "");
      video.preload = preloadMode;
      const src = video.getAttribute("data-src") || cfg.loopVideo;
      video.src = src;
      video.load();
    } else if (preloadMode === "auto" && video.preload !== "auto") {
      video.preload = "auto";
      if (video.readyState < 2) {
        try {
          video.load();
        } catch (_err) {}
      }
    }
  }

  function playLoop(idx) {
    if (prefersReducedMotion || document.hidden || loopFailed[idx]) return;
    const video = loopVideos[idx];
    if (!video) return;

    if (!loopState[idx].srcSet) {
      hydrateLoopVideo(idx, "auto");
    }

    video.loop = true;
    video.muted = true;
    video.playsInline = true;

    if (video.readyState >= 2) {
      markVideoReadyIfActive(idx);
    }

    if (!video.paused) {
      markVideoReadyIfActive(idx);
      return;
    }

    const p = video.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        markVideoReadyIfActive(idx);
      }).catch(() => {});
    }
  }

  function pauseLoop(idx) {
    const video = loopVideos[idx];
    if (!video) return;
    try {
      video.pause();
    } catch (_err) {}
  }

  function pauseAllLoopsExcept(keepIdx) {
    loopVideos.forEach((_v, idx) => {
      if (idx !== keepIdx) pauseLoop(idx);
    });
  }

  function warmAdjacentLoops(centerIdx) {
    if (prefersReducedMotion) return;
    [centerIdx - 1, centerIdx + 1].forEach((idx) => {
      if (idx >= 0 && idx < SCENES.length) {
        hydrateScenePoster(idx);
        hydrateLoopVideo(idx, "metadata");
      }
    });
  }

  function prewarmSlot(slotKey, url) {
    if (prefersReducedMotion || !url || failedTransUrls.has(url)) return;
    const v = prewarmBuffers[slotKey];
    if (!v) return;
    if (v.getAttribute("data-warm-src") === url) return;
    v.setAttribute("data-warm-src", url);
    try {
      v.preload = "metadata";
      v.src = url;
      v.load();
    } catch (_err) {}
  }

  function prewarmAdjacentTransitions(index) {
    if (prefersReducedMotion) return;
    const cfg = SCENES[index];
    if (!cfg) return;
    prewarmSlot("next", cfg.nextTrans);
    prewarmSlot("prev", cfg.prevTrans);
  }

  // ========================================================================
  // Cleanup Helpers
  // ========================================================================
  function cancelTransWatcher() {
    if (rafWatcherId !== null) {
      window.cancelAnimationFrame(rafWatcherId);
      rafWatcherId = null;
    }
    if (rvfcHandle !== null && transVideo && typeof transVideo.cancelVideoFrameCallback === "function") {
      try {
        transVideo.cancelVideoFrameCallback(rvfcHandle);
      } catch (_err) {}
      rvfcHandle = null;
    }
  }

  function clearAllTimers() {
    cancelTransWatcher();
    [
      safetyTimer,
      readyTimer,
      coverTimer,
      handoffFadeTimer,
      handoffDeadlineTimer,
      fallbackSwapTimer,
      fallbackEndTimer,
    ].forEach((t) => {
      if (t !== null) window.clearTimeout(t);
    });
    safetyTimer =
      readyTimer =
      coverTimer =
      handoffFadeTimer =
      handoffDeadlineTimer =
      fallbackSwapTimer =
      fallbackEndTimer =
        null;
  }

  function resetMistLayer() {
    if (cloudWipe) {
      cloudWipe.className = "cloud-wipe-layer";
    }
  }

  function resetTransVideo() {
    if (!transVideo) return;
    transVideo.onplaying = null;
    transVideo.onended = null;
    transVideo.onerror = null;
    transVideo.classList.remove("is-playing");
    try {
      transVideo.pause();
    } catch (_err) {}
  }

  function clearSceneTransitionClasses() {
    sceneEls.forEach((el) => {
      el.classList.remove("is-leaving", "is-instant", "is-flag-fade");
    });
  }

  // ========================================================================
  // UI Chrome Synchronization (ALWAYS called immediately on goToScene start!)
  // ========================================================================
  function updateChrome(index) {
    const cfg = SCENES[index];
    viewport.setAttribute("data-active-scene", String(index));

    if (topProgressFill) {
      const pct = (index + 1) / SCENES.length;
      topProgressFill.style.transform = `scaleX(${pct.toFixed(4)})`;
    }

    if (scrollCue) {
      scrollCue.classList.toggle("is-hidden", index !== 0);
    }

    railDots.forEach((dot) => {
      const target = Number(dot.getAttribute("data-scene-target"));
      const isCurrent = target === index;
      dot.classList.toggle("is-active", isCurrent);
      dot.setAttribute("aria-selected", isCurrent ? "true" : "false");
    });

    // Exact 1:1 underline mapping (no wrong underline on Bayanihan or Portal!)
    navLinks.forEach((link) => {
      const mapped = Number(link.getAttribute("data-scene-target"));
      link.classList.toggle("is-active", mapped === index);
    });

    if (announcer && cfg) {
      announcer.textContent = `Scene ${index + 1} of ${SCENES.length}: ${cfg.label}`;
    }

    if (cfg && window.history && typeof window.history.replaceState === "function") {
      if (window.location.hash !== cfg.hash) {
        window.history.replaceState(null, "", cfg.hash);
      }
    }
  }

  function revealChapter(activeIdx) {
    chapterEls.forEach((el, i) => {
      if (i !== activeIdx) {
        el.classList.remove("is-active", "is-entered");
        el.setAttribute("aria-hidden", "true");
        if ("inert" in el) el.inert = true;
      }
    });

    const target = chapterEls[activeIdx];
    if (!target) return;

    // Force reflow before adding .is-entered so returning to any scene replays its entrance cleanly
    target.classList.remove("is-entered");
    target.classList.add("is-active");
    target.setAttribute("aria-hidden", "false");
    if ("inert" in target) target.inert = false;
    void target.offsetWidth;
    target.classList.add("is-entered");
  }

  function hideAllChapters() {
    chapterEls.forEach((el) => {
      el.classList.remove("is-entered");
      el.setAttribute("aria-hidden", "true");
      if ("inert" in el) el.inert = true;
    });
  }

  function activateSceneInstant(nextIdx, startLoop = true) {
    clearSceneTransitionClasses();
    sceneEls.forEach((el, i) => {
      el.classList.add("is-instant");
      el.classList.toggle("is-active", i === nextIdx);
    });
    void viewport.offsetWidth;
    sceneEls.forEach((el) => {
      el.classList.remove("is-instant");
    });

    activeScene = nextIdx;
    hydrateScenePoster(nextIdx);
    if (startLoop && !prefersReducedMotion) {
      hydrateLoopVideo(nextIdx, "auto");
      playLoop(nextIdx);
    }
  }

  // ========================================================================
  // Smooth Crossfade Fallback (ZERO blank solid walls · ZERO double PH flag)
  // ========================================================================
  function resolveMistMood(fromIdx, toIdx) {
    // NEVER overlay mist or duplicate flag when entering or leaving Scene 4 (Bayanihan)
    if (fromIdx === 3 || toIdx === 3) return "none";
    const candidate = toIdx > fromIdx ? SCENES[fromIdx].wipeOut : SCENES[fromIdx].wipeIn;
    if (candidate === "cloud-morning" || candidate === "cloud-mist" || candidate === "cloud-twilight") {
      return candidate;
    }
    return "none";
  }

  function runCrossfadeFallback(fromIdx, toIdx, runId) {
    const isReverse = toIdx < fromIdx;
    const involvesFlagScene = fromIdx === 3 || toIdx === 3;
    const durationMs = involvesFlagScene
      ? ENGINE_CONFIG.flagCrossfadeMs
      : ENGINE_CONFIG.fallbackCrossfadeMs;
    const mood = resolveMistMood(fromIdx, toIdx);

    hydrateScenePoster(toIdx);
    if (!prefersReducedMotion) {
      hydrateLoopVideo(toIdx, "auto");
    }

    resetMistLayer();
    clearSceneTransitionClasses();

    const fromEl = sceneEls[fromIdx];
    const toEl = sceneEls[toIdx];

    // Keep fromScene solid at z-index: 2 underneath while toScene smoothly fades in on top
    sceneEls.forEach((el, i) => {
      if (i !== fromIdx && i !== toIdx) {
        el.classList.remove("is-active", "is-leaving");
      }
    });

    if (fromEl) {
      fromEl.classList.remove("is-active");
      fromEl.classList.add("is-leaving");
    }

    if (toEl) {
      toEl.classList.toggle("is-flag-fade", involvesFlagScene);
      toEl.classList.remove("is-active");
      void toEl.offsetWidth;
      toEl.classList.add("is-active");
    }

    activeScene = toIdx;
    if (!prefersReducedMotion) {
      playLoop(toIdx);
    }

    // Subtle translucent mist behind headlines (max opacity <= 0.42; never used on Scene 4)
    if (cloudWipe && mood !== "none" && !prefersReducedMotion) {
      void cloudWipe.offsetWidth;
      cloudWipe.classList.add(`mood-${mood}`);
      if (isReverse) cloudWipe.classList.add("is-reverse");
      cloudWipe.classList.add("is-active");
    }

    // Reveal incoming headline crisply at ~45% of crossfade
    fallbackSwapTimer = window.setTimeout(() => {
      if (runId !== activeRunId) return;
      revealChapter(toIdx);
    }, Math.round(durationMs * 0.45));

    // Complete crossfade, pause outgoing loop, warm neighbors & unlock
    fallbackEndTimer = window.setTimeout(() => {
      if (runId !== activeRunId) return;
      if (fromEl) {
        fromEl.classList.remove("is-leaving");
      }
      if (toEl) {
        toEl.classList.remove("is-flag-fade");
      }
      pauseAllLoopsExcept(toIdx);
      resetMistLayer();
      if (safetyTimer !== null) {
        window.clearTimeout(safetyTimer);
        safetyTimer = null;
      }
      isTransitioning = false;
      warmAdjacentLoops(toIdx);
      prewarmAdjacentTransitions(toIdx);
    }, durationMs + 30);
  }

  // ========================================================================
  // Bidirectional Transition Video -> Zero-Flash 140ms Loop Hand-Off
  // ========================================================================
  function finishTransitionHandoff(toIdx, runId) {
    if (runId !== activeRunId) return;
    cancelTransWatcher();
    if (handoffDeadlineTimer !== null) {
      window.clearTimeout(handoffDeadlineTimer);
      handoffDeadlineTimer = null;
    }

    // 1. Lock destination scene & playing loop underneath (instant, no double fade)
    activateSceneInstant(toIdx, true);
    pauseAllLoopsExcept(toIdx);

    // 2. Reveal destination headline cleanly with forced reflow as crossfade starts
    revealChapter(toIdx);

    // 3. Crossfade #transition-video 1 -> 0 (140ms ease-out)
    if (transVideo) {
      transVideo.classList.remove("is-playing");
    }

    handoffFadeTimer = window.setTimeout(() => {
      if (runId !== activeRunId) return;
      resetTransVideo();
      if (safetyTimer !== null) {
        window.clearTimeout(safetyTimer);
        safetyTimer = null;
      }
      isTransitioning = false;
      warmAdjacentLoops(toIdx);
      prewarmAdjacentTransitions(toIdx);
    }, ENGINE_CONFIG.handoffFadeMs);
  }

  function runVideoTransition(fromIdx, toIdx, transUrl, runId) {
    if (!transVideo || !transUrl || failedTransUrls.has(transUrl)) {
      runCrossfadeFallback(fromIdx, toIdx, runId);
      return;
    }

    let started = false;
    let handoffStarted = false;

    const triggerFallback = (recordFailure = false) => {
      if (runId !== activeRunId || started) return;
      started = true;
      if (recordFailure) {
        failedTransUrls.add(transUrl);
        console.warn("[ScrollEngine] Transition video failed, using smooth crossfade:", transUrl);
      }
      if (readyTimer !== null) {
        window.clearTimeout(readyTimer);
        readyTimer = null;
      }
      cancelTransWatcher();
      resetTransVideo();
      runCrossfadeFallback(fromIdx, toIdx, runId);
    };

    const startHandoffWatcher = () => {
      const check = () => {
        if (runId !== activeRunId || handoffStarted || document.hidden) {
          cancelTransWatcher();
          return;
        }
        if (
          transVideo.duration > 0 &&
          transVideo.currentTime >= transVideo.duration - ENGINE_CONFIG.handoffLeadSec
        ) {
          handoffStarted = true;
          finishTransitionHandoff(toIdx, runId);
          return;
        }
        schedule();
      };

      const schedule = () => {
        if (typeof transVideo.requestVideoFrameCallback === "function") {
          rvfcHandle = transVideo.requestVideoFrameCallback(() => {
            rvfcHandle = null;
            check();
          });
        } else {
          rafWatcherId = window.requestAnimationFrame(() => {
            rafWatcherId = null;
            check();
          });
        }
      };

      schedule();
    };

    const onStartedPlaying = () => {
      if (runId !== activeRunId || started) return;
      started = true;
      if (readyTimer !== null) {
        window.clearTimeout(readyTimer);
        readyTimer = null;
      }

      try {
        transVideo.playbackRate = ENGINE_CONFIG.transitionPlaybackRate;
      } catch (_err) {}

      transVideo.classList.add("is-playing");

      // Schedule a hard duration-aware handoff backup in case rVFC skips in low-FPS tabs
      const estDurationMs =
        transVideo.duration > 0
          ? Math.max(
              300,
              ((transVideo.duration - ENGINE_CONFIG.handoffLeadSec) / ENGINE_CONFIG.transitionPlaybackRate) * 1000 + 240
            )
          : ENGINE_CONFIG.safetyUnlockMs - 400;

      handoffDeadlineTimer = window.setTimeout(() => {
        if (runId !== activeRunId || handoffStarted) return;
        handoffStarted = true;
        finishTransitionHandoff(toIdx, runId);
      }, Math.min(estDurationMs, ENGINE_CONFIG.safetyUnlockMs - 250));

      // Wait ~150ms for #transition-video to cover the viewport, then swap loop underneath
      coverTimer = window.setTimeout(() => {
        if (runId !== activeRunId || handoffStarted) return;
        pauseLoop(fromIdx);
        hydrateScenePoster(toIdx);
        hydrateLoopVideo(toIdx, "auto");
        // Keep Scene 4's loop strictly behind the opaque transition video until handoff
        activateSceneInstant(toIdx, true);
      }, 150);

      startHandoffWatcher();
    };

    const onEnded = () => {
      if (runId !== activeRunId || handoffStarted) return;
      handoffStarted = true;
      finishTransitionHandoff(toIdx, runId);
    };

    const onError = () => {
      triggerFallback(true);
    };

    resetTransVideo();
    transVideo.onplaying = onStartedPlaying;
    transVideo.onended = onEnded;
    transVideo.onerror = onError;

    // Fade outgoing headline out and start warming destination assets immediately
    hideAllChapters();
    hydrateScenePoster(toIdx);
    hydrateLoopVideo(toIdx, "auto");

    readyTimer = window.setTimeout(() => {
      triggerFallback(false);
    }, ENGINE_CONFIG.readyTimeoutMs);

    currentTransSrc = transUrl;
    transVideo.loop = false;
    transVideo.muted = true;
    transVideo.playsInline = true;
    transVideo.preload = "auto";
    transVideo.src = transUrl;
    transVideo.load();

    try {
      transVideo.playbackRate = ENGINE_CONFIG.transitionPlaybackRate;
    } catch (_err) {}

    const p = transVideo.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        try {
          transVideo.playbackRate = ENGINE_CONFIG.transitionPlaybackRate;
        } catch (_err) {}
      }).catch(() => {
        triggerFallback(false);
      });
    }
  }

  // ========================================================================
  // Master Bidirectional Navigation Controller
  // ========================================================================
  function goToScene(targetIndex) {
    const toIdx = Math.max(0, Math.min(SCENES.length - 1, Number(targetIndex)));
    if (!Number.isFinite(toIdx) || isTransitioning || toIdx === activeScene) return;

    const fromIdx = activeScene;
    lastDirection = toIdx > fromIdx ? "forward" : "backward";
    activeRunId += 1;
    const runId = activeRunId;
    isTransitioning = true;
    clearAllTimers();

    // Update navbar, right-rail ticks, top progress hairline & scroll cue IMMEDIATELY (zero lag!)
    updateChrome(toIdx);

    // Safety unlock failsafe so scrolling can never jam
    safetyTimer = window.setTimeout(() => {
      if (runId !== activeRunId) return;
      clearAllTimers();
      resetMistLayer();
      resetTransVideo();
      activateSceneInstant(toIdx, !prefersReducedMotion);
      pauseAllLoopsExcept(toIdx);
      revealChapter(toIdx);
      updateChrome(toIdx);
      isTransitioning = false;
      warmAdjacentLoops(toIdx);
      prewarmAdjacentTransitions(toIdx);
    }, ENGINE_CONFIG.safetyUnlockMs);

    // Reduced motion: calm 200ms opacity crossfade on static scene posters
    if (prefersReducedMotion) {
      clearAllTimers();
      pauseAllLoopsExcept(-1);
      clearSceneTransitionClasses();
      sceneEls.forEach((el, i) => {
        el.classList.toggle("is-active", i === toIdx);
      });
      activeScene = toIdx;
      hydrateScenePoster(toIdx);
      revealChapter(toIdx);
      isTransitioning = false;
      return;
    }

    // Adjacent forward OR backward transition clip?
    let clipUrl = null;
    if (toIdx === fromIdx + 1) clipUrl = SCENES[fromIdx].nextTrans;
    if (toIdx === fromIdx - 1) clipUrl = SCENES[fromIdx].prevTrans;

    if (clipUrl && !failedTransUrls.has(clipUrl)) {
      runVideoTransition(fromIdx, toIdx, clipUrl, runId);
      return;
    }

    // Non-adjacent jump or missing clip -> smooth crossfade fallback
    hideAllChapters();
    runCrossfadeFallback(fromIdx, toIdx, runId);
  }

  // ========================================================================
  // Input Handling (Wheel, Touch Swipe, Keyboard, Clicks — Disabled in Modals)
  // ========================================================================
  function isOverlayOpen() {
    return document.body.classList.contains("is-modal-open");
  }

  function isInsideOverlay(target) {
    return Boolean(target && target.closest && target.closest(".modal, .mobile-drawer"));
  }

  window.addEventListener(
    "wheel",
    (event) => {
      if (isOverlayOpen() || isInsideOverlay(event.target) || isTransitioning) return;
      if (Math.abs(event.deltaY) < ENGINE_CONFIG.wheelMinDelta) return;

      if (event.deltaY > 0 && activeScene < SCENES.length - 1) {
        goToScene(activeScene + 1);
      } else if (event.deltaY < 0 && activeScene > 0) {
        goToScene(activeScene - 1);
      }
    },
    { passive: true }
  );

  viewport.addEventListener(
    "touchstart",
    (event) => {
      if (isOverlayOpen() || isInsideOverlay(event.target) || event.touches.length !== 1) {
        touchIgnored = true;
        return;
      }
      touchIgnored = false;
      touchStartY = event.touches[0].clientY;
      touchStartX = event.touches[0].clientX;
    },
    { passive: true }
  );

  viewport.addEventListener(
    "touchend",
    (event) => {
      if (touchIgnored || touchStartY === null || touchStartX === null) return;
      if (isOverlayOpen() || isTransitioning || event.changedTouches.length === 0) return;

      const dy = touchStartY - event.changedTouches[0].clientY;
      const dx = touchStartX - event.changedTouches[0].clientX;
      touchStartY = null;
      touchStartX = null;

      if (Math.abs(dy) < ENGINE_CONFIG.swipeMinDelta) return;
      if (Math.abs(dy) <= Math.abs(dx) * 1.25) return;

      if (dy > 0 && activeScene < SCENES.length - 1) {
        goToScene(activeScene + 1);
      } else if (dy < 0 && activeScene > 0) {
        goToScene(activeScene - 1);
      }
    },
    { passive: true }
  );

  document.addEventListener("keydown", (event) => {
    if (isOverlayOpen()) return;
    const tag = event.target && event.target.tagName ? event.target.tagName.toLowerCase() : "";
    if (tag === "input" || tag === "textarea" || tag === "select" || (event.target && event.target.isContentEditable)) {
      return;
    }

    if (event.key === "ArrowDown" || event.key === "PageDown") {
      event.preventDefault();
      goToScene(activeScene + 1);
    } else if (event.key === "ArrowUp" || event.key === "PageUp") {
      event.preventDefault();
      goToScene(activeScene - 1);
    } else if (event.key === " ") {
      if (tag === "button" || tag === "a") return;
      event.preventDefault();
      goToScene(activeScene + 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      goToScene(0);
    } else if (event.key === "End") {
      event.preventDefault();
      goToScene(SCENES.length - 1);
    } else if (/^[1-6]$/.test(event.key)) {
      event.preventDefault();
      goToScene(Number(event.key) - 1);
    }
  });

  document.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-scene-target]");
    if (!trigger) return;
    const idx = Number(trigger.getAttribute("data-scene-target"));
    if (Number.isFinite(idx)) {
      event.preventDefault();
      goToScene(idx);
    }
  });

  // Pause all videos when tab is hidden; resume active loop cleanly on return
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      cancelTransWatcher();
      pauseAllLoopsExcept(-1);
      if (transVideo) {
        try {
          transVideo.pause();
        } catch (_err) {}
      }
      return;
    }
    if (!isTransitioning && !prefersReducedMotion) {
      playLoop(activeScene);
    }
  });

  if (typeof reducedMotionQuery.addEventListener === "function") {
    reducedMotionQuery.addEventListener("change", (event) => {
      prefersReducedMotion = event.matches;
      if (prefersReducedMotion) {
        clearAllTimers();
        resetMistLayer();
        resetTransVideo();
        pauseAllLoopsExcept(-1);
        sceneEls.forEach((el) => el.classList.remove("is-video-ready"));
      } else {
        hydrateLoopVideo(activeScene, "auto");
        playLoop(activeScene);
      }
    });
  }

  // ========================================================================
  // Initial Load: Scene 1 Waits Strictly for User's First Scroll!
  // ========================================================================
  function resolveInitialScene() {
    const hash = window.location.hash.trim().toLowerCase();
    if (!hash) return 0;
    const idx = SCENES.findIndex((s) => s.hash === hash);
    return idx >= 0 ? idx : 0;
  }

  activeScene = resolveInitialScene();
  hydrateScenePoster(activeScene);

  sceneEls.forEach((el, i) => {
    el.classList.toggle("is-active", i === activeScene);
    el.classList.remove("is-video-ready", "is-leaving", "is-flag-fade", "is-instant");
  });
  revealChapter(activeScene);
  updateChrome(activeScene);

  // Immediately hydrate & play ONLY the active scene's cinemagraph loop upfront
  if (!prefersReducedMotion && (activeScene > 0 || ENGINE_CONFIG.scene1AutoLoop)) {
    hydrateLoopVideo(activeScene, "auto");
    playLoop(activeScene);
  }

  // Quietly warm adjacent loops & transition clips after initial paint settles
  window.setTimeout(() => {
    warmAdjacentLoops(activeScene);
    prewarmAdjacentTransitions(activeScene);
  }, 450);

  // Suppress unused variable warnings if linted
  void currentTransSrc;
})();
