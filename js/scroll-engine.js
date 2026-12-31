/* ==========================================================================
   Smart Barangay System — Panabo City, Davao del Norte
   6-Scene Dual-Video Cinema Engine (Forward Omni Transitions + Idle Loops)
   Pure Vanilla ES6+ · Volumetric Cloud/Flag Fallbacks · Relative Paths Only
   ========================================================================== */

const ENGINE_CONFIG = {
  scene1AutoIdle: true,         // true = plays locked-off idle-1.mp4 while waiting for scroll; false = stays static on scene-1.jpeg
  transitionPlaybackRate: 1.65, // 3.0s Omni clip @ 1.65x = ~1.84s snappy scroll transition (range 1.0 - 2.0)
  handoffLeadSec: 0.12,         // start crossfading into landing idle loop 120ms before transition video ends
  transReadyGraceMs: 450,       // max wait before gracefully falling back to CSS Cloud/Flag wipe
  fallbackWipeDurationMs: 1100, // duration for CSS Cloud-Wipe / Flag-Wipe
  handoffFadeMs: 140,           // crossfade duration from transition video -> idle loop
  watchdogMs: 4500,             // safety unlock watchdog so slow networks never lock navigation
  wheelMinDelta: 24,
  swipeMinDelta: 42,
};

const SCENES = [
  { id: "gis-map",   hash: "#gis-map",   label: "GIS Map",     align: "left",          img: "assets/images/scene-1.jpeg", idleVideo: "assets/idle/idle-1.mp4", nextTrans: "assets/transitions/trans-1-2.mp4", wipeMood: "cloud-morning"  },
  { id: "profiling", hash: "#profiling", label: "Profiling",   align: "right",         img: "assets/images/scene-2.jpeg", idleVideo: "assets/idle/idle-2.mp4", nextTrans: "assets/transitions/trans-2-3.mp4", wipeMood: "cloud-mist"     },
  { id: "auto-scan", hash: "#auto-scan", label: "Auto-Scan",   align: "top-left",      img: "assets/images/scene-3.jpeg", idleVideo: "assets/idle/idle-3.mp4", nextTrans: "assets/transitions/trans-3-4.mp4", wipeMood: "flag-wipe"      },
  { id: "bayanihan", hash: "#bayanihan", label: "Bayanihan",   align: "center",        img: "assets/images/scene-4.jpeg", idleVideo: "assets/idle/idle-4.mp4", nextTrans: "assets/transitions/trans-4-5.mp4", wipeMood: "flag-peel"      },
  { id: "ai-alerts", hash: "#ai-alerts", label: "AI & Alerts", align: "bottom-left",   img: "assets/images/scene-5.jpeg", idleVideo: "assets/idle/idle-5.mp4", nextTrans: "assets/transitions/trans-5-6.mp4", wipeMood: "cloud-twilight" },
  { id: "portal",    hash: "#portal",    label: "Portal",      align: "bottom-center", img: "assets/images/scene-6.jpeg", idleVideo: "assets/idle/idle-6.mp4", nextTrans: null,                                wipeMood: "none"           },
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
  const flagWipe = document.getElementById("flag-wipe-layer");
  const flagWipeImg = document.getElementById("flag-wipe-img");

  const sceneEls = Array.from(document.querySelectorAll(".scene[data-scene]"));
  const chapterEls = Array.from(document.querySelectorAll(".chapter[data-chapter]"));
  const navLinks = Array.from(document.querySelectorAll(".nav-link[data-scene-target]"));
  const railDots = Array.from(document.querySelectorAll(".rail-dot[data-scene-target]"));

  if (!viewport || sceneEls.length === 0) return;

  const imgEls = sceneEls.map((el) => el.querySelector(".scene__img"));
  const idleVideos = sceneEls.map((el) => el.querySelector(".scene__idle-video"));

  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let prefersReducedMotion = reducedMotionQuery.matches;

  // Runtime state
  let activeScene = 0;
  let isTransitioning = false;
  let transToken = 0;
  let watchdogTimer = null;
  let graceTimer = null;
  let coverTimer = null;
  let fadeTimer = null;
  let wipeSwapTimer = null;
  let wipeEnterTimer = null;
  let wipeEndTimer = null;
  let rvfcHandle = null;
  let rafWatcherId = null;
  let touchStartY = null;
  let touchStartX = null;
  let touchIgnored = false;
  let transPrewarmedSrc = null;

  const idleFailed = SCENES.map(() => false);
  const videosLoaded = SCENES.map(() => ({ imgLoaded: false, idleReady: false, idleSrcSet: false }));
  videosLoaded[0].imgLoaded = true;

  // ========================================================================
  // Console Diagnostic Helper (Zero UI Clutter)
  // ========================================================================
  window.__StageDebug = () => ({
    activeScene,
    sceneId: SCENES[activeScene] ? SCENES[activeScene].id : null,
    isTransitioning,
    playbackRate: ENGINE_CONFIG.transitionPlaybackRate,
    scene1AutoIdle: ENGINE_CONFIG.scene1AutoIdle,
    reducedMotion: prefersReducedMotion,
    playingVideos: [
      ...idleVideos
        .map((v, i) => (v && !v.paused ? `idle-${i + 1}` : null))
        .filter(Boolean),
      ...(transVideo && !transVideo.paused ? ["transition-video"] : []),
    ],
    videosLoaded: SCENES.map((s, i) => ({
      scene: i,
      id: s.id,
      imgLoaded: videosLoaded[i].imgLoaded,
      idleSrcSet: videosLoaded[i].idleSrcSet,
      idleReady: videosLoaded[i].idleReady,
      idleFailed: idleFailed[i],
    })),
  });

  // ========================================================================
  // Lazy Hydration Helpers (Scene 1 Eager; Scenes 2-6 On Demand)
  // ========================================================================
  function hydrateSceneImage(idx) {
    const img = imgEls[idx];
    if (!img) return;
    const dataSrc = img.getAttribute("data-src");
    if (dataSrc && !img.getAttribute("src")) {
      img.addEventListener(
        "load",
        () => {
          videosLoaded[idx].imgLoaded = true;
        },
        { once: true }
      );
      img.setAttribute("src", dataSrc);
    }
  }

  function hydrateFlagWipeImage() {
    if (!flagWipeImg || !flagWipe) return;
    const dataSrc = flagWipeImg.getAttribute("data-src");
    if (dataSrc && !flagWipeImg.getAttribute("src")) {
      flagWipeImg.addEventListener(
        "error",
        () => {
          flagWipe.classList.add("is-svg-fallback");
        },
        { once: true }
      );
      flagWipeImg.setAttribute("src", dataSrc);
    }
  }

  function hydrateIdleVideo(idx, preloadMode = "metadata") {
    if (prefersReducedMotion || idleFailed[idx]) return;
    const video = idleVideos[idx];
    const cfg = SCENES[idx];
    if (!video || !cfg || !cfg.idleVideo) return;

    if (!videosLoaded[idx].idleSrcSet) {
      videosLoaded[idx].idleSrcSet = true;
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      video.preload = preloadMode;

      video.addEventListener("canplay", () => {
        videosLoaded[idx].idleReady = true;
        if (idx === activeScene && !document.hidden && !prefersReducedMotion) {
          playIdle(idx);
        }
      });

      video.addEventListener("playing", () => {
        videosLoaded[idx].idleReady = true;
        sceneEls[idx].classList.add("is-idle-ready");
      });

      video.addEventListener("error", () => {
        idleFailed[idx] = true;
        sceneEls[idx].classList.remove("is-idle-ready");
      });

      video.src = cfg.idleVideo;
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

  function playIdle(idx) {
    if (prefersReducedMotion || document.hidden || idleFailed[idx]) return;
    const video = idleVideos[idx];
    if (!video || !videosLoaded[idx].idleSrcSet) return;
    if (!video.paused) {
      sceneEls[idx].classList.add("is-idle-ready");
      return;
    }
    const p = video.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {});
    }
  }

  function pauseIdle(idx) {
    const video = idleVideos[idx];
    if (!video) return;
    try {
      video.pause();
    } catch (_err) {}
  }

  function pauseAllIdleExcept(keepIdx) {
    idleVideos.forEach((_v, idx) => {
      if (idx !== keepIdx) pauseIdle(idx);
    });
  }

  function prewarmNextTransition(fromIdx) {
    if (prefersReducedMotion || !transVideo || isTransitioning) return;
    const cfg = SCENES[fromIdx];
    if (!cfg || !cfg.nextTrans) return;
    if (transPrewarmedSrc === cfg.nextTrans) return;
    transPrewarmedSrc = cfg.nextTrans;
    try {
      transVideo.preload = "metadata";
      transVideo.src = cfg.nextTrans;
      transVideo.load();
    } catch (_err) {}
  }

  // ========================================================================
  // Watcher & Timer Cleanup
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
    [watchdogTimer, graceTimer, coverTimer, fadeTimer, wipeSwapTimer, wipeEnterTimer, wipeEndTimer].forEach((t) => {
      if (t !== null) window.clearTimeout(t);
    });
    watchdogTimer = graceTimer = coverTimer = fadeTimer = wipeSwapTimer = wipeEnterTimer = wipeEndTimer = null;
  }

  function resetWipeLayers() {
    if (cloudWipe) {
      cloudWipe.className = "cloud-wipe-layer";
    }
    if (flagWipe) {
      flagWipe.className = flagWipe.classList.contains("is-svg-fallback")
        ? "flag-wipe-layer is-svg-fallback"
        : "flag-wipe-layer";
    }
  }

  function resetTransVideo() {
    if (!transVideo) return;
    transVideo.classList.remove("is-playing");
    try {
      transVideo.pause();
    } catch (_err) {}
  }

  // ========================================================================
  // UI Chrome Synchronization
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

    navLinks.forEach((link) => {
      const mapped = Number(link.getAttribute("data-scene-target"));
      let active = false;
      if (mapped === 0 && index === 0) active = true;
      if (mapped === 1 && index === 1) active = true;
      if (mapped === 2 && (index === 2 || index === 3)) active = true;
      if (mapped === 4 && (index === 4 || index === 5)) active = true;
      link.classList.toggle("is-active", active);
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

  function setChapterVisibility(activeIdx, entered) {
    chapterEls.forEach((el, i) => {
      const isCurrent = i === activeIdx;
      el.classList.toggle("is-active", isCurrent);
      el.classList.toggle("is-entered", isCurrent && entered);
      el.setAttribute("aria-hidden", isCurrent ? "false" : "true");
      if ("inert" in el) el.inert = !isCurrent;
    });
  }

  function swapSceneBackground(nextIdx, startIdle = true) {
    activeScene = nextIdx;
    sceneEls.forEach((el, i) => {
      el.classList.toggle("is-active", i === nextIdx);
    });
    hydrateSceneImage(nextIdx);
    if (startIdle && !prefersReducedMotion) {
      hydrateIdleVideo(nextIdx, "auto");
      playIdle(nextIdx);
    }
  }

  // ========================================================================
  // Wipe Mood Resolver (Cloud-Wipes & Flying Philippine Flag Wipe)
  // ========================================================================
  function resolveWipeMood(fromIdx, toIdx) {
    if ((fromIdx === 3 && toIdx === 4) || (fromIdx === 4 && toIdx === 3)) return "flag-peel";
    if (toIdx === 3) return "flag-wipe";
    if (toIdx > fromIdx) {
      return SCENES[fromIdx].wipeMood || "cloud-morning";
    }
    return SCENES[toIdx].wipeMood || "cloud-morning";
  }

  function runWipeTransition(fromIdx, toIdx, token) {
    const isReverse = toIdx < fromIdx;
    const mood = resolveWipeMood(fromIdx, toIdx);
    const isFlag = mood === "flag-wipe" || mood === "flag-peel";
    const layer = isFlag ? flagWipe : cloudWipe;

    hydrateSceneImage(toIdx);
    if (!prefersReducedMotion) {
      hydrateIdleVideo(toIdx, "auto");
    }
    if (isFlag) {
      hydrateFlagWipeImage();
    }

    // Fade outgoing text out smoothly
    setChapterVisibility(fromIdx, false);
    resetWipeLayers();

    if (!layer || mood === "none" || prefersReducedMotion) {
      pauseAllIdleExcept(toIdx);
      swapSceneBackground(toIdx, !prefersReducedMotion);
      setChapterVisibility(toIdx, true);
      updateChrome(toIdx);
      isTransitioning = false;
      window.clearTimeout(watchdogTimer);
      watchdogTimer = null;
      return;
    }

    // Force reflow so rapid repeated wipes restart cleanly
    void layer.offsetWidth;
    layer.classList.add(`mood-${mood}`);
    if (isReverse) layer.classList.add("is-reverse");
    layer.classList.add("is-active");

    const dur = ENGINE_CONFIG.fallbackWipeDurationMs;

    // Swap scene behind peak 100% cloud/flag coverage (~44%)
    wipeSwapTimer = window.setTimeout(() => {
      if (token !== transToken) return;
      pauseAllIdleExcept(toIdx);
      swapSceneBackground(toIdx, true);
      updateChrome(toIdx);
    }, Math.round(dur * 0.44));

    // Fire target text entrance as clouds/flag clear (~58%)
    wipeEnterTimer = window.setTimeout(() => {
      if (token !== transToken) return;
      setChapterVisibility(toIdx, true);
    }, Math.round(dur * 0.58));

    // Clean up wipe layer & unlock
    wipeEndTimer = window.setTimeout(() => {
      if (token !== transToken) return;
      resetWipeLayers();
      window.clearTimeout(watchdogTimer);
      watchdogTimer = null;
      isTransitioning = false;
      prewarmNextTransition(toIdx);
    }, dur + 40);
  }

  // ========================================================================
  // Forward Dual-Video Transition -> Seamless Idle Loop Hand-Off
  // ========================================================================
  function finishForwardHandoff(toIdx, token) {
    if (token !== transToken) return;
    cancelTransWatcher();

    // 1. Ensure destination background & idle loop are active underneath
    swapSceneBackground(toIdx, true);
    pauseAllIdleExcept(toIdx);

    // 2. Crossfade #transition-video 1 -> 0 (140ms ease-out)
    if (transVideo) {
      transVideo.classList.remove("is-playing");
    }

    fadeTimer = window.setTimeout(() => {
      if (token !== transToken) return;
      resetTransVideo();
      setChapterVisibility(toIdx, true);
      updateChrome(toIdx);
      window.clearTimeout(watchdogTimer);
      watchdogTimer = null;
      isTransitioning = false;
      prewarmNextTransition(toIdx);
    }, ENGINE_CONFIG.handoffFadeMs);
  }

  function runForwardVideoTransition(fromIdx, toIdx, token) {
    const transUrl = SCENES[fromIdx].nextTrans;
    if (!transVideo || !transUrl) {
      runWipeTransition(fromIdx, toIdx, token);
      return;
    }

    let started = false;
    let handoffStarted = false;

    const triggerFallback = () => {
      if (token !== transToken || started) return;
      started = true;
      clearAllTimers();
      resetTransVideo();
      watchdogTimer = window.setTimeout(() => {
        if (token !== transToken) return;
        resetWipeLayers();
        resetTransVideo();
        isTransitioning = false;
      }, ENGINE_CONFIG.watchdogMs);
      runWipeTransition(fromIdx, toIdx, token);
    };

    const startHandoffWatcher = () => {
      const check = () => {
        if (token !== transToken || handoffStarted || document.hidden) {
          cancelTransWatcher();
          return;
        }
        if (
          transVideo.duration > 0 &&
          transVideo.currentTime >= transVideo.duration - ENGINE_CONFIG.handoffLeadSec
        ) {
          handoffStarted = true;
          finishForwardHandoff(toIdx, token);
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
      if (token !== transToken || started) return;
      started = true;
      if (graceTimer !== null) {
        window.clearTimeout(graceTimer);
        graceTimer = null;
      }

      try {
        transVideo.playbackRate = ENGINE_CONFIG.transitionPlaybackRate;
      } catch (_err) {}

      transVideo.classList.add("is-playing");

      // Once transition video covers the stage (~150ms), pause previous idle & pre-play target idle underneath
      coverTimer = window.setTimeout(() => {
        if (token !== transToken || handoffStarted) return;
        pauseIdle(fromIdx);
        hydrateSceneImage(toIdx);
        hydrateIdleVideo(toIdx, "auto");
        sceneEls.forEach((el, i) => {
          el.classList.toggle("is-active", i === toIdx);
        });
        activeScene = toIdx;
        playIdle(toIdx);
      }, 150);

      startHandoffWatcher();
    };

    const onEnded = () => {
      if (token !== transToken || handoffStarted) return;
      handoffStarted = true;
      finishForwardHandoff(toIdx, token);
    };

    const onError = () => {
      triggerFallback();
    };

    transVideo.onended = onEnded;
    transVideo.onerror = onError;
    transVideo.onplaying = onStartedPlaying;

    // Fade outgoing text out smoothly (220ms) and pre-warm target assets immediately
    setChapterVisibility(fromIdx, false);
    hydrateSceneImage(toIdx);
    hydrateIdleVideo(toIdx, "auto");

    graceTimer = window.setTimeout(triggerFallback, ENGINE_CONFIG.transReadyGraceMs);

    const sameSrc = transPrewarmedSrc === transUrl && transVideo.getAttribute("src") === transUrl;
    if (!sameSrc) {
      transPrewarmedSrc = transUrl;
      transVideo.src = transUrl;
    }

    transVideo.loop = false;
    transVideo.muted = true;
    transVideo.playsInline = true;
    transVideo.preload = "auto";
    try {
      transVideo.currentTime = 0;
      transVideo.playbackRate = ENGINE_CONFIG.transitionPlaybackRate;
    } catch (_err) {}

    const p = transVideo.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        try {
          transVideo.playbackRate = ENGINE_CONFIG.transitionPlaybackRate;
        } catch (_err) {}
      }).catch(() => {
        triggerFallback();
      });
    }
  }

  // ========================================================================
  // Master Navigation Controller
  // ========================================================================
  function goToScene(targetIndex) {
    const toIdx = Math.max(0, Math.min(SCENES.length - 1, Number(targetIndex)));
    if (!Number.isFinite(toIdx) || isTransitioning || toIdx === activeScene) return;

    const fromIdx = activeScene;
    transToken += 1;
    const token = transToken;
    isTransitioning = true;
    clearAllTimers();

    // Safety watchdog prevents permanent lock on stalled network/video
    watchdogTimer = window.setTimeout(() => {
      if (token !== transToken) return;
      clearAllTimers();
      resetWipeLayers();
      resetTransVideo();
      pauseAllIdleExcept(toIdx);
      swapSceneBackground(toIdx, !prefersReducedMotion);
      setChapterVisibility(toIdx, true);
      updateChrome(toIdx);
      isTransitioning = false;
    }, ENGINE_CONFIG.watchdogMs);

    // Reduced Motion: instant clean static image crossfade
    if (prefersReducedMotion) {
      clearAllTimers();
      pauseAllIdleExcept(-1);
      swapSceneBackground(toIdx, false);
      setChapterVisibility(toIdx, true);
      updateChrome(toIdx);
      isTransitioning = false;
      return;
    }

    // Forward Adjacent (0->1, 1->2, 2->3, 3->4, 4->5) -> Play Transition MP4!
    if (toIdx === fromIdx + 1 && SCENES[fromIdx].nextTrans) {
      runForwardVideoTransition(fromIdx, toIdx, token);
      return;
    }

    // Backward or Non-Adjacent Jump -> Volumetric Cloud-Wipe / Flag-Wipe!
    runWipeTransition(fromIdx, toIdx, token);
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

  // Battery-friendly pause on tab hide; resume active idle loop on return
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      cancelTransWatcher();
      pauseAllIdleExcept(-1);
      if (transVideo) {
        try {
          transVideo.pause();
        } catch (_err) {}
      }
      return;
    }
    if (!isTransitioning && !prefersReducedMotion) {
      playIdle(activeScene);
    }
  });

  if (typeof reducedMotionQuery.addEventListener === "function") {
    reducedMotionQuery.addEventListener("change", (event) => {
      prefersReducedMotion = event.matches;
      if (prefersReducedMotion) {
        clearAllTimers();
        resetWipeLayers();
        resetTransVideo();
        pauseAllIdleExcept(-1);
        sceneEls.forEach((el) => el.classList.remove("is-idle-ready"));
      } else {
        hydrateIdleVideo(activeScene, "auto");
        playIdle(activeScene);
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
  hydrateSceneImage(activeScene);

  sceneEls.forEach((el, i) => {
    el.classList.toggle("is-active", i === activeScene);
    el.classList.remove("is-idle-ready");
  });
  setChapterVisibility(activeScene, true);
  updateChrome(activeScene);

  // Only load active scene's idle video upfront (Scenes 2-6 stay unloaded until approached!)
  if (!prefersReducedMotion && (activeScene > 0 || ENGINE_CONFIG.scene1AutoIdle)) {
    hydrateIdleVideo(activeScene, "auto");
  }

  // Quietly pre-warm ONLY the next adjacent transition metadata after initial paint
  window.setTimeout(() => {
    prewarmNextTransition(activeScene);
  }, 400);
})();
