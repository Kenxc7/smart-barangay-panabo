/* ==========================================================================
   Smart Barangay System — Panabo City, Davao del Norte
   Interactive Modals: Auto-Capture ID Scan & Resident Login + Mobile Drawer
   Strict textContent-only dynamic UI · Inline Validation · Full A11y Focus Trap
   ========================================================================== */

(() => {
  "use strict";

  const SAMPLE_RESIDENT = {
    fullName: "Juan Carlos M. Dalisay",
    purok: "Purok 4 - Sampaguita · Pin #PNB-0418",
    birthdate: "1992-05-14 · Adult (34 yrs)",
    mobile: "0917 842 5319",
    idRef: "PHL-PNB-2026-88421",
  };

  const FOCUSABLE_SELECTOR = [
    "a[href]",
    "button:not([disabled])",
    "input:not([disabled]):not([type='hidden'])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    "[tabindex]:not([tabindex='-1'])",
  ].join(",");

  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  // Drawer DOM
  const menuToggle = document.getElementById("menu-toggle");
  const mobileDrawer = document.getElementById("mobile-drawer");

  // Modal Tracking
  let activeModal = null;
  let lastTriggerEl = null;

  // Scan Modal DOM
  const scannerBox = document.getElementById("scanner-box");
  const scanStatus = document.getElementById("scanner-status");
  const sampleIdCard = document.getElementById("sample-id-card");
  const scanUploadPreview = document.getElementById("scan-upload-preview");
  const previewCardName = document.getElementById("preview-card-name");
  const previewCardSub = document.getElementById("preview-card-sub");
  const previewCardRef = document.getElementById("preview-card-ref");
  const idFileInput = document.getElementById("id-file-input");
  const btnUseSampleId = document.getElementById("btn-use-sample-id");
  const scanFormView = document.getElementById("scan-form-view");
  const scanSuccessView = document.getElementById("scan-success-view");
  const scanRegisterForm = document.getElementById("scan-register-form");
  const btnGoLoginAfterScan = document.getElementById("btn-go-login-after-scan");
  const btnResetScanDemo = document.getElementById("btn-reset-scan-demo");

  const regInputs = {
    fullName: document.getElementById("reg-fullname"),
    purok: document.getElementById("reg-purok"),
    birthdate: document.getElementById("reg-birthdate"),
    mobile: document.getElementById("reg-mobile"),
    idRef: document.getElementById("reg-idref"),
  };

  const regErrors = {
    fullName: document.getElementById("err-reg-fullname"),
    purok: document.getElementById("err-reg-purok"),
    birthdate: document.getElementById("err-reg-birthdate"),
    mobile: document.getElementById("err-reg-mobile"),
    idRef: document.getElementById("err-reg-idref"),
  };

  const reqItems = Array.from(document.querySelectorAll(".req-item"));
  const summaryName = document.getElementById("summary-name");
  const summaryPurok = document.getElementById("summary-purok");
  const summaryIdRef = document.getElementById("summary-idref");

  // Login Modal DOM
  const loginForm = document.getElementById("login-form");
  const loginIdentifier = document.getElementById("login-identifier");
  const loginPassword = document.getElementById("login-password");
  const errLoginIdentifier = document.getElementById("err-login-identifier");
  const errLoginPassword = document.getElementById("err-login-password");
  const loginFeedback = document.getElementById("login-feedback");
  const togglePasswordBtn = document.getElementById("toggle-password");
  const btnSwitchToScan = document.getElementById("btn-switch-to-scan");

  // Timer & Object URL Cleanup
  let scanTimers = [];
  let activeUploadUrl = null;
  let lastVerifiedIdRef = "";

  function clearScanTimers() {
    scanTimers.forEach((id) => window.clearTimeout(id));
    scanTimers = [];
  }

  function revokeUploadUrl() {
    if (activeUploadUrl) {
      URL.revokeObjectURL(activeUploadUrl);
      activeUploadUrl = null;
    }
  }

  // ========================================================================
  // Mobile Drawer Controls
  // ========================================================================
  function openDrawer() {
    if (!mobileDrawer) return;
    lastTriggerEl = document.activeElement;
    mobileDrawer.hidden = false;
    document.body.classList.add("is-modal-open");
    if (menuToggle) menuToggle.setAttribute("aria-expanded", "true");
    const firstFocusable = mobileDrawer.querySelector(FOCUSABLE_SELECTOR);
    if (firstFocusable) firstFocusable.focus();
  }

  function closeDrawer() {
    if (!mobileDrawer || mobileDrawer.hidden) return;
    mobileDrawer.hidden = true;
    if (!activeModal) {
      document.body.classList.remove("is-modal-open");
    }
    if (menuToggle) menuToggle.setAttribute("aria-expanded", "false");
    if (lastTriggerEl && typeof lastTriggerEl.focus === "function" && !activeModal) {
      lastTriggerEl.focus();
      lastTriggerEl = null;
    }
  }

  if (menuToggle) {
    menuToggle.addEventListener("click", () => {
      if (mobileDrawer && mobileDrawer.hidden) {
        openDrawer();
      } else {
        closeDrawer();
      }
    });
  }

  // ========================================================================
  // Accessible Modal Open / Close & Focus Trap
  // ========================================================================
  function openModal(modalId, triggerEl = null) {
    const target = document.getElementById(modalId);
    if (!target) return;

    if (mobileDrawer && !mobileDrawer.hidden) {
      mobileDrawer.hidden = true;
      if (menuToggle) menuToggle.setAttribute("aria-expanded", "false");
    }

    if (activeModal && activeModal !== target) {
      activeModal.hidden = true;
    } else if (!activeModal) {
      lastTriggerEl = triggerEl || document.activeElement;
    }

    activeModal = target;
    target.hidden = false;
    document.body.classList.add("is-modal-open");

    const focusables = target.querySelectorAll(FOCUSABLE_SELECTOR);
    if (focusables.length > 0) {
      focusables[0].focus();
    }
  }

  function closeActiveModal(restoreFocus = true) {
    if (!activeModal) return;
    const closing = activeModal;
    activeModal = null;
    closing.hidden = true;
    document.body.classList.remove("is-modal-open");

    if (closing.id === "scan-modal") {
      clearScanTimers();
    }

    if (restoreFocus && lastTriggerEl && typeof lastTriggerEl.focus === "function") {
      lastTriggerEl.focus();
      lastTriggerEl = null;
    }
  }

  function handleFocusTrap(event) {
    const container = activeModal || (mobileDrawer && !mobileDrawer.hidden ? mobileDrawer : null);
    if (!container || event.key !== "Tab") return;

    const focusables = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
      (el) => el.offsetParent !== null
    );
    if (focusables.length === 0) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];

    if (event.shiftKey) {
      if (document.activeElement === first || !container.contains(document.activeElement)) {
        event.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last || !container.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    }
  }

  document.addEventListener("click", (event) => {
    const drawerClose = event.target.closest("[data-close-drawer]");
    if (drawerClose) {
      closeDrawer();
    }

    const modalTrigger = event.target.closest("[data-open-modal]");
    if (modalTrigger) {
      event.preventDefault();
      const modalId = modalTrigger.getAttribute("data-open-modal");
      openModal(modalId, modalTrigger);
      return;
    }

    const modalClose = event.target.closest("[data-close-modal]");
    if (modalClose) {
      event.preventDefault();
      closeActiveModal(true);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (activeModal) {
        event.preventDefault();
        closeActiveModal(true);
      } else if (mobileDrawer && !mobileDrawer.hidden) {
        event.preventDefault();
        closeDrawer();
      }
      return;
    }
    handleFocusTrap(event);
  });

  // ========================================================================
  // Validation Helpers
  // ========================================================================
  function setFieldError(inputEl, errorEl, message) {
    if (!inputEl || !errorEl) return;
    errorEl.textContent = message;
    inputEl.classList.toggle("is-invalid", Boolean(message));
    if (message) {
      inputEl.setAttribute("aria-invalid", "true");
    } else {
      inputEl.removeAttribute("aria-invalid");
    }
  }

  function clearAllRegErrors() {
    Object.keys(regInputs).forEach((key) => {
      setFieldError(regInputs[key], regErrors[key], "");
    });
  }

  function clearLoginMessages() {
    setFieldError(loginIdentifier, errLoginIdentifier, "");
    setFieldError(loginPassword, errLoginPassword, "");
    if (loginFeedback) {
      loginFeedback.hidden = true;
      loginFeedback.textContent = "";
      loginFeedback.className = "login-feedback";
    }
  }

  // Clear inline error as user types
  Object.keys(regInputs).forEach((key) => {
    const input = regInputs[key];
    if (!input) return;
    input.addEventListener("input", () => setFieldError(input, regErrors[key], ""));
  });

  if (loginIdentifier) {
    loginIdentifier.addEventListener("input", () => {
      setFieldError(loginIdentifier, errLoginIdentifier, "");
      if (loginFeedback) loginFeedback.hidden = true;
    });
  }

  if (loginPassword) {
    loginPassword.addEventListener("input", () => {
      setFieldError(loginPassword, errLoginPassword, "");
      if (loginFeedback) loginFeedback.hidden = true;
    });
  }

  // ========================================================================
  // MODAL A: Auto-Capture ID Scan & Sequential Auto-Fill Demo
  // ========================================================================
  function resetScanDemo() {
    clearScanTimers();
    revokeUploadUrl();

    if (scanUploadPreview) {
      scanUploadPreview.hidden = true;
      scanUploadPreview.removeAttribute("src");
    }
    if (sampleIdCard) sampleIdCard.hidden = false;
    if (previewCardName) previewCardName.textContent = "I-capture o pumili ng ID";
    if (previewCardSub) previewCardSub.textContent = "Valid Gov ID · Barangay ID · PhilSys";
    if (previewCardRef) previewCardRef.textContent = "Handa nang mag-scan...";

    if (scannerBox) scannerBox.setAttribute("data-scan-state", "idle");
    if (scanStatus) {
      scanStatus.textContent =
        "Mag-upload ng valid ID o gamitin ang sample Panabo ID sa ibaba.";
    }

    if (idFileInput) idFileInput.value = "";

    Object.keys(regInputs).forEach((key) => {
      const el = regInputs[key];
      if (el) {
        el.value = "";
        el.classList.remove("is-autofilled");
      }
    });

    reqItems.forEach((item) => item.classList.remove("is-checked"));
    clearAllRegErrors();

    if (scanFormView) scanFormView.hidden = false;
    if (scanSuccessView) scanSuccessView.hidden = true;
  }

  function runScanSequence(isUploadedImage) {
    clearScanTimers();
    clearAllRegErrors();

    if (scanFormView) scanFormView.hidden = false;
    if (scanSuccessView) scanSuccessView.hidden = true;

    reqItems.forEach((item) => item.classList.remove("is-checked"));
    Object.keys(regInputs).forEach((key) => {
      const el = regInputs[key];
      if (el) {
        el.value = "";
        el.classList.remove("is-autofilled");
      }
    });

    if (scannerBox) scannerBox.setAttribute("data-scan-state", "scanning");
    if (scanStatus) {
      scanStatus.textContent = "Sinusuri ang ID at nire-ready ang auto-fill...";
    }

    const scanDuration = reducedMotionQuery.matches ? 140 : 1400;
    const stepGap = reducedMotionQuery.matches ? 30 : 145;

    const fillOrder = [
      { key: "fullName", value: SAMPLE_RESIDENT.fullName, reqIdx: 0 },
      { key: "purok", value: SAMPLE_RESIDENT.purok, reqIdx: 1 },
      { key: "birthdate", value: SAMPLE_RESIDENT.birthdate, reqIdx: -1 },
      { key: "mobile", value: SAMPLE_RESIDENT.mobile, reqIdx: -1 },
      { key: "idRef", value: SAMPLE_RESIDENT.idRef, reqIdx: 2 },
    ];

    const startFillTimer = window.setTimeout(() => {
      if (!isUploadedImage) {
        if (previewCardName) previewCardName.textContent = SAMPLE_RESIDENT.fullName;
        if (previewCardSub) previewCardSub.textContent = SAMPLE_RESIDENT.purok;
        if (previewCardRef) previewCardRef.textContent = SAMPLE_RESIDENT.idRef;
      }

      fillOrder.forEach((entry, idx) => {
        const stepTimer = window.setTimeout(() => {
          const field = regInputs[entry.key];
          if (field) {
            field.value = entry.value;
            field.classList.remove("is-autofilled");
            // Restart highlight pulse animation cleanly
            void field.offsetWidth;
            field.classList.add("is-autofilled");
          }

          if (entry.reqIdx >= 0 && reqItems[entry.reqIdx]) {
            reqItems[entry.reqIdx].classList.add("is-checked");
          }

          if (idx === fillOrder.length - 1) {
            if (scannerBox) scannerBox.setAttribute("data-scan-state", "done");
            if (scanStatus) {
              scanStatus.textContent = isUploadedImage
                ? "ID captured! Demo auto-fill ready (live OCR connects to backend)."
                : "Auto-fill kumpleto! I-review ang detalye at i-confirm ang registration.";
            }
          }
        }, idx * stepGap);

        scanTimers.push(stepTimer);
      });
    }, scanDuration);

    scanTimers.push(startFillTimer);
  }

  if (btnUseSampleId) {
    btnUseSampleId.addEventListener("click", () => {
      revokeUploadUrl();
      if (scanUploadPreview) {
        scanUploadPreview.hidden = true;
        scanUploadPreview.removeAttribute("src");
      }
      if (sampleIdCard) sampleIdCard.hidden = false;
      runScanSequence(false);
    });
  }

  if (idFileInput) {
    idFileInput.addEventListener("change", (event) => {
      const file = event.target.files && event.target.files[0];
      if (!file) return;

      if (!file.type.startsWith("image/")) {
        if (scanStatus) {
          scanStatus.textContent = "Pumili ng valid na larawan (JPG, PNG, o WebP) ng iyong ID.";
        }
        return;
      }

      revokeUploadUrl();
      activeUploadUrl = URL.createObjectURL(file);

      if (sampleIdCard) sampleIdCard.hidden = true;
      if (scanUploadPreview) {
        scanUploadPreview.src = activeUploadUrl;
        scanUploadPreview.hidden = false;
      }

      runScanSequence(true);
    });
  }

  if (scanRegisterForm) {
    scanRegisterForm.addEventListener("submit", (event) => {
      event.preventDefault();
      clearAllRegErrors();

      let firstInvalid = null;

      const checks = [
        { key: "fullName", msg: "Ilagay ang iyong buong pangalan." },
        { key: "purok", msg: "Ilagay ang iyong purok at assigned house pin." },
        { key: "birthdate", msg: "Ilagay ang iyong petsa ng kapanganakan." },
        { key: "mobile", msg: "Ilagay ang valid na mobile number (hal., 0917 842 5319)." },
        { key: "idRef", msg: "Ilagay ang iyong verified ID reference number." },
      ];

      checks.forEach(({ key, msg }) => {
        const input = regInputs[key];
        const value = input ? input.value.trim() : "";

        if (!value) {
          setFieldError(input, regErrors[key], msg);
          if (!firstInvalid) firstInvalid = input;
          return;
        }

        if (key === "mobile") {
          const digits = value.replace(/\D/g, "");
          if (digits.length < 10 || digits.length > 13) {
            setFieldError(input, regErrors[key], "Kailangan ng valid na 10–13 digit na mobile number.");
            if (!firstInvalid) firstInvalid = input;
          }
        }
      });

      if (firstInvalid) {
        firstInvalid.focus();
        return;
      }

      // Mark requirements checked upon manual complete submission too
      reqItems.forEach((item) => item.classList.add("is-checked"));

      lastVerifiedIdRef = regInputs.idRef.value.trim();

      if (summaryName) summaryName.textContent = regInputs.fullName.value.trim();
      if (summaryPurok) summaryPurok.textContent = regInputs.purok.value.trim();
      if (summaryIdRef) summaryIdRef.textContent = lastVerifiedIdRef;

      if (scanFormView) scanFormView.hidden = true;
      if (scanSuccessView) scanSuccessView.hidden = false;

      if (btnGoLoginAfterScan) btnGoLoginAfterScan.focus();
    });
  }

  if (btnResetScanDemo) {
    btnResetScanDemo.addEventListener("click", () => {
      resetScanDemo();
      if (btnUseSampleId) btnUseSampleId.focus();
    });
  }

  if (btnGoLoginAfterScan) {
    btnGoLoginAfterScan.addEventListener("click", () => {
      clearLoginMessages();
      if (loginIdentifier && lastVerifiedIdRef) {
        loginIdentifier.value = lastVerifiedIdRef;
      }
      openModal("login-modal", null);
      if (loginPassword) loginPassword.focus();
    });
  }

  // ========================================================================
  // MODAL B: Resident Login & Show/Hide Password
  // ========================================================================
  if (togglePasswordBtn && loginPassword) {
    const eyeOpen = togglePasswordBtn.querySelector(".eye-open");
    const eyeOff = togglePasswordBtn.querySelector(".eye-off");

    togglePasswordBtn.addEventListener("click", () => {
      const showing = loginPassword.type === "text";
      loginPassword.type = showing ? "password" : "text";
      togglePasswordBtn.setAttribute("aria-pressed", showing ? "false" : "true");
      togglePasswordBtn.setAttribute(
        "aria-label",
        showing ? "Ipakita ang password" : "Itago ang password"
      );
      if (eyeOpen) eyeOpen.hidden = !showing;
      if (eyeOff) eyeOff.hidden = showing;
    });
  }

  if (loginForm) {
    loginForm.addEventListener("submit", (event) => {
      event.preventDefault();
      clearLoginMessages();

      const idVal = loginIdentifier ? loginIdentifier.value.trim() : "";
      const passVal = loginPassword ? loginPassword.value : "";
      let firstInvalid = null;

      if (!idVal) {
        setFieldError(
          loginIdentifier,
          errLoginIdentifier,
          "Ilagay ang iyong Resident ID o mobile number."
        );
        firstInvalid = loginIdentifier;
      }

      if (!passVal || passVal.length < 6) {
        setFieldError(
          loginPassword,
          errLoginPassword,
          "Ang password ay dapat may hindi bababa sa 6 na character."
        );
        if (!firstInvalid) firstInvalid = loginPassword;
      }

      if (firstInvalid) {
        firstInvalid.focus();
        return;
      }

      if (loginFeedback) {
        loginFeedback.textContent = `Welcome, ${idVal}! Demo login verified — handa na ang portal para sa live Barangay backend.`;
        loginFeedback.className = "login-feedback is-success";
        loginFeedback.hidden = false;
      }
    });
  }

  if (btnSwitchToScan) {
    btnSwitchToScan.addEventListener("click", () => {
      clearLoginMessages();
      openModal("scan-modal", null);
    });
  }

  window.addEventListener("beforeunload", revokeUploadUrl);
})();
