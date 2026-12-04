(function () {
  'use strict';

  const STORAGE_KEYS = {
    SETTINGS: 'inv_scanner_settings_v1',
    HISTORY: 'inv_scanner_history_v1',
    VENDORS: 'inv_scanner_vendors_v1'
  };

  // 內建 Google Apps Script 連線端點（不含任何密碼或 Gemini API Key，存取受後端密碼保護）
  const DEFAULT_GAS_URL =
    'https://script.google.com/macros/s/AKfycbwuPiBsaYpPiE5tPsdNoHuUC41AFidWaz3jdGzK_XVVYK5z9n-f_CzVhXXj7Und5_Re/exec';

  const CATEGORIES = ['餐飲', '交通', '購物', '日用品', '辦公', '通訊水電', '醫療', '娛樂', '其他'];

  const DEFAULT_VENDORS = {
    '22555003': { name: '統一超商 7-ELEVEN', category: '餐飲' },
    '23060248': { name: '全家便利商店', category: '餐飲' },
    '22853565': { name: '萊爾富便利商店', category: '餐飲' },
    '22853501': { name: 'OK 便利商店', category: '餐飲' },
    '16740494': { name: '全聯福利中心', category: '日用品' },
    '03707901': { name: '台灣中油', category: '交通' },
    '22555215': { name: '屈臣氏', category: '日用品' },
    '23535435': { name: '寶雅生活館', category: '日用品' },
    '96972798': { name: '好市多 Costco', category: '購物' },
    '16097091': { name: '星巴克 Starbucks', category: '餐飲' },
    '12411160': { name: '麥當勞', category: '餐飲' },
    '84149961': { name: '家樂福 Carrefour', category: '日用品' },
    '23928945': { name: '康是美', category: '日用品' },
    '27947692': { name: '路易莎咖啡', category: '餐飲' },
    '53780697': { name: '台灣高鐵', category: '交通' },
    '03732401': { name: '中華電信', category: '通訊水電' }
  };

  // ===== State =====
  const state = {
    mode: 'auto', // 'auto' (QR + 實時 AI) | 'qr' (純 QR 極速)
    autoSubmit: true, // 預設開啟實時連掃！掃到即亮綠框並寫入
    facingMode: 'environment',
    torchOn: false,
    stream: null,
    scanningPaused: false,
    qrTimer: null,
    motionTimer: null,
    barcodeDetector: null,

    // QR 去重與雙碼合併狀態
    seenQrNumbers: new Set(),
    lastQrSeenAt: 0,
    cachedRightQr: null,
    awaitingRightQrFor: null,

    // 實時 AI 穩定度與場景去重狀態
    aiInFlight: false,
    lastAiCompletedAt: 0,
    prevSceneSig: null,
    lastEvaluatedScene: null,
    stableTicks: 0,

    // 綠框完成鎖定狀態（直到移開鏡頭才解鎖掃下一張）
    doneState: {
      active: false,
      lockedAt: 0,
      kind: '', // 'qr' | 'ai'
      sceneSig: null
    },

    currentDraft: null,
    settings: loadSettings(),
    vendors: loadVendors(),
    history: loadHistory(),
    hasGeminiKey: null
  };

  // ===== DOM Elements =====
  const $ = (id) => document.getElementById(id);
  const el = {
    video: $('video'),
    canvas: $('captureCanvas'),
    placeholder: $('cameraPlaceholder'),
    placeholderTitle: $('placeholderTitle'),
    placeholderDesc: $('placeholderDesc'),
    startCameraBtn: $('startCameraBtn'),
    fallbackUploadBtn: $('fallbackUploadBtn'),
    fallbackDemoBtn: $('fallbackDemoBtn'),

    openSettingsPill: $('openSettingsPill'),
    connDot: $('connDot'),
    connLabel: $('connLabel'),
    torchBtn: $('torchBtn'),
    switchCamBtn: $('switchCamBtn'),
    historyBtn: $('historyBtn'),
    pendingBadge: $('pendingBadge'),
    settingsBtn: $('settingsBtn'),

    reticleBox: $('reticleBox'),
    analyzingPill: $('analyzingPill'),
    doneCard: $('doneCard'),
    doneTitle: $('doneTitle'),
    doneDetail: $('doneDetail'),
    doneNext: $('doneNext'),
    scanHint: $('scanHint'),

    modeAutoBtn: $('modeAutoBtn'),
    modeQrBtn: $('modeQrBtn'),
    autoSubmitBtn: $('autoSubmitBtn'),
    autoSubmitLabel: $('autoSubmitLabel'),
    shutterBtn: $('shutterBtn'),
    uploadBtn: $('uploadBtn'),
    fileInput: $('fileInput'),

    toast: $('toast'),
    loadingOverlay: $('loadingOverlay'),
    loadingText: $('loadingText'),

    // Review Sheet
    reviewBackdrop: $('reviewBackdrop'),
    reviewSourceTag: $('reviewSourceTag'),
    closeReviewBtn: $('closeReviewBtn'),
    cancelReviewBtn: $('cancelReviewBtn'),
    submitReviewBtn: $('submitReviewBtn'),
    rightQrBanner: $('rightQrBanner'),
    scanRightQrBtn: $('scanRightQrBtn'),
    duplicateBanner: $('duplicateBanner'),
    duplicateMsg: $('duplicateMsg'),
    forceSaveBtn: $('forceSaveBtn'),
    fTotalAmount: $('fTotalAmount'),
    fDate: $('fDate'),
    fInvoiceNumber: $('fInvoiceNumber'),
    fSellerName: $('fSellerName'),
    fSellerTaxId: $('fSellerTaxId'),
    fBuyerTaxId: $('fBuyerTaxId'),
    fItemsText: $('fItemsText'),
    fSalesAmount: $('fSalesAmount'),
    fRandomCode: $('fRandomCode'),
    fNotes: $('fNotes'),
    categoryChips: $('categoryChips'),

    // History Sheet
    historyBackdrop: $('historyBackdrop'),
    closeHistoryBtn: $('closeHistoryBtn'),
    historyBody: $('historyBody'),
    retryPendingBtn: $('retryPendingBtn'),
    fetchRemoteBtn: $('fetchRemoteBtn'),

    // Settings Sheet
    settingsBackdrop: $('settingsBackdrop'),
    closeSettingsBtn: $('closeSettingsBtn'),
    sGasUrl: $('sGasUrl'),
    sToken: $('sToken'),
    sSound: $('sSound'),
    testConnBtn: $('testConnBtn'),
    demoInvoiceBtn: $('demoInvoiceBtn'),
    manualEntryBtn: $('manualEntryBtn'),
    connTestResult: $('connTestResult'),
    saveSettingsBtn: $('saveSettingsBtn'),

    // PIN Unlock Sheet
    pinBackdrop: $('pinBackdrop'),
    closePinBtn: $('closePinBtn'),
    pinForm: $('pinForm'),
    pinInput: $('pinInput'),
    pinErrorBox: $('pinErrorBox'),
    pinSubmitBtn: $('pinSubmitBtn')
  };

  // Offscreen tiny canvas for 48x48 real-time motion/scene fingerprinting
  const motionCanvas = document.createElement('canvas');
  motionCanvas.width = 48;
  motionCanvas.height = 48;
  const motionCtx = motionCanvas.getContext('2d', { willReadFrequently: true });

  // ===== Init =====
  function init() {
    applyHashConfig();
    renderCategoryChips();
    initBarcodeDetector();
    bindEvents();
    updateConnectionUI();
    updatePendingBadge();
    updateModeHint();
    registerServiceWorker();

    // 預載本機曾掃過的發票號碼防重
    state.history.forEach((h) => {
      if (h.data && h.data.invoiceNumber && h.status === 'synced') {
        state.seenQrNumbers.add(h.data.invoiceNumber);
      }
    });

    startCamera();

    if (state.settings.gasUrl && !state.settings.token) {
      openPinSheet();
    } else if (state.settings.gasUrl) {
      pingGas(true);
    }
  }

  function applyHashConfig() {
    try {
      const sources = [];
      if (location.search && location.search.length > 1) {
        sources.push(new URLSearchParams(location.search.slice(1)));
      }
      if (location.hash && location.hash.length > 1) {
        sources.push(new URLSearchParams(location.hash.slice(1)));
      }

      for (const params of sources) {
        const deployId = (params.get('id') || '').trim();
        let gas = (params.get('gas') || '').trim();
        if (!gas && deployId && /^[A-Za-z0-9_-]{20,}$/.test(deployId)) {
          gas = `https://script.google.com/macros/s/${deployId}/exec`;
        }
        const token = (params.get('t') || params.get('token') || '').trim();

        if (gas && gas.startsWith('https://script.google.com/')) {
          state.settings.gasUrl = gas;
          if (token) state.settings.token = token;
          saveSettingsToStorage();
          if (history && typeof history.replaceState === 'function') {
            history.replaceState(null, '', location.pathname);
          }
          setTimeout(() => showToast('已自動完成 Google Sheet 綁定！', 'success'), 500);
          return;
        }
      }
    } catch (_) {}
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  function initBarcodeDetector() {
    if ('BarcodeDetector' in window) {
      try {
        state.barcodeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch (_) {
        state.barcodeDetector = null;
      }
    }
  }

  // ===== Storage Helpers =====
  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      const saved = raw ? JSON.parse(raw) : {};
      return {
        gasUrl: (saved.gasUrl || DEFAULT_GAS_URL).trim(),
        token: (saved.token || '').trim(),
        sound: saved.sound !== undefined ? Boolean(saved.sound) : true
      };
    } catch (_) {
      return { gasUrl: DEFAULT_GAS_URL, token: '', sound: true };
    }
  }

  function saveSettingsToStorage() {
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(state.settings));
  }

  function loadVendors() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.VENDORS);
      return Object.assign({}, DEFAULT_VENDORS, raw ? JSON.parse(raw) : {});
    } catch (_) {
      return Object.assign({}, DEFAULT_VENDORS);
    }
  }

  function saveVendors() {
    localStorage.setItem(STORAGE_KEYS.VENDORS, JSON.stringify(state.vendors));
  }

  function loadHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.HISTORY);
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  }

  function saveHistory() {
    if (state.history.length > 100) {
      state.history = state.history.slice(0, 100);
    }
    localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(state.history));
    updatePendingBadge();
  }

  // ===== Audio & Haptics =====
  let audioCtx = null;
  function playFeedback(type) {
    if (navigator.vibrate) {
      navigator.vibrate(type === 'error' ? [50, 40, 50] : [35, 30, 55]);
    }
    if (!state.settings.sound) return;

    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!audioCtx) audioCtx = new AudioContextClass();
      if (audioCtx.state === 'suspended') audioCtx.resume();

      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      if (type === 'error') {
        osc.frequency.setValueAtTime(320, now);
      } else {
        // 清脆雙音提示「好了！」
        osc.frequency.setValueAtTime(880, now);
        osc.frequency.setValueAtTime(1318.5, now + 0.07);
      }
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.19);
    } catch (_) {}
  }

  // ===== Toast & Loading =====
  let toastTimer = null;
  function showToast(msg, variant) {
    el.toast.textContent = msg;
    el.toast.className = 'toast show' + (variant ? ' ' + variant : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.classList.remove('show');
    }, 2600);
  }

  function setLoading(visible, text) {
    el.loadingText.textContent = text || '處理中...';
    el.loadingOverlay.classList.toggle('hidden', !visible);
  }

  // ===== Green Frame Done Lock UI =====
  function lockGreenDone(title, detail, nextHint, kind) {
    const sig = computeSceneSignature();
    state.doneState = {
      active: true,
      lockedAt: Date.now(),
      kind: kind || 'ai',
      sceneSig: sig
    };
    state.stableTicks = 0;

    el.reticleBox.classList.remove('state-analyzing');
    el.analyzingPill.classList.add('hidden');

    el.doneTitle.textContent = title || '這張好了！';
    el.doneDetail.textContent = detail || '';
    el.doneNext.textContent = nextHint || '請移向下一張發票 →';
    el.doneCard.classList.remove('hidden');
    el.reticleBox.classList.add('state-done');
  }

  function updateGreenDoneText(detail, nextHint) {
    if (!state.doneState.active) return;
    if (detail !== undefined) el.doneDetail.textContent = detail;
    if (nextHint !== undefined) el.doneNext.textContent = nextHint;
  }

  function clearGreenDone() {
    if (!state.doneState.active) return;
    state.doneState.active = false;
    el.reticleBox.classList.remove('state-done');
    el.doneCard.classList.add('hidden');
    updateModeHint();
  }

  function setAnalyzingUI(active) {
    if (state.doneState.active && active) return;
    el.reticleBox.classList.toggle('state-analyzing', Boolean(active));
    el.analyzingPill.classList.toggle('hidden', !active);
  }

  // ===== Camera Control (Full HD 1080p + Continuous Autofocus) =====
  async function startCamera() {
    stopCamera();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showCameraError(
        '無法啟動瀏覽器相機',
        location.protocol !== 'https:' && location.hostname !== 'localhost'
          ? '手機瀏覽器規定必須透過 HTTPS 網址才能開啟相機。'
          : '目前瀏覽器不支援即時相機串流，您仍可使用「選照片」進行 AI 辨識。'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: state.facingMode },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        },
        audio: false
      });

      state.stream = stream;
      state.torchOn = false;
      el.torchBtn.classList.remove('active');
      el.video.srcObject = stream;
      await el.video.play();

      // 嘗試啟用硬體連續自動對焦（讓近拍發票更清晰）
      try {
        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities();
          if (caps.focusMode && caps.focusMode.includes('continuous')) {
            await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
          }
        }
      } catch (_) {}

      el.placeholder.classList.add('hidden');
      startQrScanLoop();
      startMotionAndRealtimeAiLoop();
    } catch (err) {
      const msg =
        err && err.name === 'NotAllowedError'
          ? '相機權限已被拒絕，請在瀏覽器網址列設定中允許相機存取，再重新嘗試。'
          : '找不到可用相機或相機正被其他程式使用。您也可以直接從相簿選擇發票照片。';
      showCameraError('無法開啟相機', msg);
    }
  }

  function stopCamera() {
    if (state.qrTimer) {
      clearTimeout(state.qrTimer);
      state.qrTimer = null;
    }
    if (state.motionTimer) {
      clearTimeout(state.motionTimer);
      state.motionTimer = null;
    }
    if (state.stream) {
      state.stream.getTracks().forEach((t) => t.stop());
      state.stream = null;
    }
  }

  function showCameraError(title, desc) {
    el.placeholderTitle.textContent = title;
    el.placeholderDesc.textContent = desc;
    el.placeholder.classList.remove('hidden');
  }

  async function toggleTorch() {
    if (!state.stream) return showToast('相機尚未開啟', 'warn');
    const track = state.stream.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function') {
      return showToast('此裝置不支援網頁控制手電筒', 'warn');
    }
    const caps = track.getCapabilities();
    if (!caps.torch) {
      return showToast('目前鏡頭不支援手電筒', 'warn');
    }
    try {
      state.torchOn = !state.torchOn;
      await track.applyConstraints({ advanced: [{ torch: state.torchOn }] });
      el.torchBtn.classList.toggle('active', state.torchOn);
    } catch (_) {
      state.torchOn = false;
      el.torchBtn.classList.remove('active');
      showToast('切換手電筒失敗', 'warn');
    }
  }

  // ===== Scene Fingerprint & Motion Stability Engine =====
  function computeSceneSignature() {
    const vw = el.video.videoWidth;
    const vh = el.video.videoHeight;
    if (!vw || !vh || el.video.readyState < 2) return null;

    // 擷取畫面中央 70% 區域計算 48x48 灰階指紋
    const sx = Math.round(vw * 0.15);
    const sy = Math.round(vh * 0.15);
    const sw = Math.round(vw * 0.7);
    const sh = Math.round(vh * 0.7);

    motionCtx.drawImage(el.video, sx, sy, sw, sh, 0, 0, 48, 48);
    const data = motionCtx.getImageData(0, 0, 48, 48).data;
    const gray = new Uint8Array(48 * 48);
    let sum = 0;

    for (let i = 0, j = 0; i < data.length; i += 4, j++) {
      const g = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      gray[j] = g;
      sum += g;
    }

    const mean = sum / gray.length;
    let varSum = 0;
    for (let j = 0; j < gray.length; j++) {
      const d = gray[j] - mean;
      varSum += d * d;
    }
    const stdDev = Math.sqrt(varSum / gray.length);
    return { gray, stdDev };
  }

  function sceneDiff(sigA, sigB) {
    if (!sigA || !sigB) return 999;
    const a = sigA.gray;
    const b = sigB.gray;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      diff += Math.abs(a[i] - b[i]);
    }
    return diff / a.length;
  }

  // ===== Loop 1: High-Speed QR Scanner (~8 fps) =====
  function startQrScanLoop() {
    if (state.qrTimer) clearTimeout(state.qrTimer);
    const scanCanvas = document.createElement('canvas');
    const ctx = scanCanvas.getContext('2d', { willReadFrequently: true });

    async function tick() {
      if (!state.stream) return;

      if (!state.scanningPaused && el.video.readyState >= 2) {
        try {
          const detectedTexts = await detectQrFromVideo(el.video, scanCanvas, ctx);
          if (detectedTexts.length > 0) {
            handleDetectedQrCodes(detectedTexts);
          }
        } catch (_) {}
      }

      state.qrTimer = setTimeout(tick, 125);
    }

    state.qrTimer = setTimeout(tick, 180);
  }

  async function detectQrFromVideo(video, canvas, ctx) {
    if (state.barcodeDetector) {
      const codes = await state.barcodeDetector.detect(video);
      if (codes && codes.length > 0) {
        return codes.map((c) => c.rawValue).filter(Boolean);
      }
      return [];
    }

    if (typeof window.jsQR !== 'function') return [];
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return [];

    const maxDim = 800;
    const scale = Math.min(1, maxDim / Math.max(vw, vh));
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);

    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    ctx.drawImage(video, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const result = window.jsQR(imgData.data, w, h, { inversionAttempts: 'dontInvert' });
    return result && result.data ? [result.data] : [];
  }

  function handleDetectedQrCodes(texts) {
    const parser = window.EInvoiceParser;
    let leftRaw = null;
    let rightRaw = null;

    for (const raw of texts) {
      const kind = parser.classifyQr(raw);
      if (kind === 'left') leftRaw = raw;
      if (kind === 'right') rightRaw = raw;
    }

    if (leftRaw || rightRaw) {
      state.lastQrSeenAt = Date.now();
    }

    // 補掃右碼流程
    if (state.awaitingRightQrFor && rightRaw) {
      const merged = parser.mergeRightQr(state.awaitingRightQrFor, rightRaw);
      state.awaitingRightQrFor = null;
      playFeedback('ok');
      showToast('已合併右側 QR 品項明細！', 'success');
      openReviewSheet(merged);
      return;
    }

    if (rightRaw && !leftRaw) {
      state.cachedRightQr = { raw: rightRaw, at: Date.now() };
      if (!state.doneState.active) {
        el.scanHint.textContent = '已讀到右碼品項，請稍微往左對準「左側 QR Code」';
      }
      return;
    }

    if (!leftRaw) return;

    const invoice = parser.parseLeftQr(leftRaw);
    if (!invoice) return;

    const now = Date.now();
    let finalInvoice = invoice;
    if (rightRaw) {
      finalInvoice = parser.mergeRightQr(invoice, rightRaw);
    } else if (state.cachedRightQr && now - state.cachedRightQr.at < 10000) {
      finalInvoice = parser.mergeRightQr(invoice, state.cachedRightQr.raw);
      state.cachedRightQr = null;
    }
    enrichWithVendorCache(finalInvoice);

    // 實時連掃模式：綠框顯示「這張好了！」並背景寫入
    if (state.autoSubmit) {
      if (state.seenQrNumbers.has(finalInvoice.invoiceNumber)) {
        // 鏡頭還停在同一張已掃過的電子發票上 -> 維持綠框提示即可，不重複送出
        if (!state.doneState.active) {
          const label = `${finalInvoice.sellerName || finalInvoice.invoiceNumber} · $${finalInvoice.totalAmount}`;
          lockGreenDone('這張好了！', label, '已完成紀錄 · 請移向下一張發票 →', 'qr');
        } else {
          state.doneState.lockedAt = now;
        }
        return;
      }

      state.seenQrNumbers.add(finalInvoice.invoiceNumber);
      state.lastEvaluatedScene = computeSceneSignature();
      playFeedback('ok');

      const label = `${finalInvoice.sellerName || finalInvoice.invoiceNumber} · $${finalInvoice.totalAmount}`;
      lockGreenDone('這張好了！', label, '正在同步至 Google Sheet...', 'qr');
      quickSubmitInvoice(finalInvoice);
    } else {
      playFeedback('ok');
      openReviewSheet(finalInvoice);
    }
  }

  // ===== Loop 2: Real-Time AI Stability Auto-Scanner (every 260ms) =====
  function startMotionAndRealtimeAiLoop() {
    if (state.motionTimer) clearTimeout(state.motionTimer);

    async function tick() {
      if (!state.stream) return;

      const now = Date.now();
      const sig = computeSceneSignature();

      if (sig && !state.scanningPaused) {
        // 1. 檢查綠框鎖定是否該自動解鎖（鏡頭已移開到下一張發票）
        if (state.doneState.active) {
          const elapsed = now - state.doneState.lockedAt;
          const movedDelta = sceneDiff(sig, state.doneState.sceneSig);
          const qrGone = now - state.lastQrSeenAt > 700;

          if (elapsed > 1100 && qrGone && movedDelta >= 13.5) {
            clearGreenDone();
            state.stableTicks = 0;
          }
        } else if (
          state.mode === 'auto' &&
          !state.aiInFlight &&
          state.settings.gasUrl &&
          state.settings.token &&
          now - state.lastQrSeenAt > 750 &&
          now - state.lastAiCompletedAt > 1500
        ) {
          // 2. 計算鏡頭是否停穩對準發票/收據（低晃動 + 有文字對比度 + 與上一張場景不同）
          const motion = state.prevSceneSig ? sceneDiff(sig, state.prevSceneSig) : 99;
          const diffFromLastEval = sceneDiff(sig, state.lastEvaluatedScene);

          if (motion < 9.5 && sig.stdDev >= 13.5 && diffFromLastEval >= 14.5) {
            state.stableTicks++;
          } else {
            state.stableTicks = 0;
          }

          // 停穩約 0.8 秒（3 個 tick）且無 QR Code -> 自動觸發實時 AI 辨識！
          if (state.stableTicks >= 3) {
            state.stableTicks = 0;
            triggerRealtimeAiOcr(sig);
          }
        }

        state.prevSceneSig = sig;
      }

      state.motionTimer = setTimeout(tick, 260);
    }

    state.motionTimer = setTimeout(tick, 400);
  }

  async function triggerRealtimeAiOcr(triggerSig) {
    if (state.aiInFlight || state.scanningPaused || state.doneState.active) return;
    state.aiInFlight = true;
    setAnalyzingUI(true);

    try {
      const imageBase64 = resizeVideoToJpegBase64(el.video, 1120, 0.8);
      const res = await postToGas({
        action: 'ocr',
        imageBase64,
        mimeType: 'image/jpeg',
        autoSave: Boolean(state.autoSubmit)
      });

      state.lastAiCompletedAt = Date.now();
      // 記住目前已評估的場景指紋（避免停在同一畫面重複呼叫 AI）
      state.lastEvaluatedScene = computeSceneSignature() || triggerSig;
      setAnalyzingUI(false);

      // 在等待 AI 的期間若 QR 已經先掃出來了，直接略過
      if (state.doneState.active || state.scanningPaused) {
        return;
      }

      if (res.status === 'not_invoice') {
        el.scanHint.textContent = '對準發票或收據停穩約 1 秒即自動辨識';
        return;
      }

      if (state.autoSubmit) {
        if (res.status === 'ok' && res.data) {
          const inv = res.data;
          enrichWithVendorCache(inv);
          if (inv.invoiceNumber) state.seenQrNumbers.add(inv.invoiceNumber);
          const rec = buildRecordPayload(inv);
          pushHistory(rec, 'synced', res.row);
          playFeedback('ok');

          const titleText = inv.sellerName || inv.invoiceNumber || '收據';
          const detailText = `${titleText} · $${inv.totalAmount}`;
          const rowText = res.row
            ? `已寫入第 ${res.row} 列 · 請移向下一張發票 →`
            : '已完成寫入 · 請移向下一張發票 →';
          lockGreenDone('這張好了！', detailText, rowText, 'ai');
        } else if (res.status === 'duplicate') {
          const inv = res.data || {};
          if (inv.invoiceNumber) state.seenQrNumbers.add(inv.invoiceNumber);
          playFeedback('ok');
          const detailText = inv.totalAmount ? `$${inv.totalAmount}（第 ${res.row} 列）` : `已存在於第 ${res.row} 列`;
          lockGreenDone('這張掃過囉！', detailText, '不重複寫入 · 請移向下一張發票 →', 'ai');
        }
      } else if (res.status === 'ok' && res.data) {
        const inv = res.data;
        enrichWithVendorCache(inv);
        playFeedback('ok');
        openReviewSheet(inv);
      }
    } catch (_) {
      setAnalyzingUI(false);
    } finally {
      state.aiInFlight = false;
    }
  }

  function enrichWithVendorCache(inv) {
    if (inv.sellerTaxId && state.vendors[inv.sellerTaxId]) {
      const v = state.vendors[inv.sellerTaxId];
      if (!inv.sellerName) inv.sellerName = v.name;
      if (!inv.category || inv.category === '其他') inv.category = v.category;
    }
    if (!inv.category) inv.category = '其他';
  }

  // ===== Manual Shutter & File Upload OCR =====
  async function captureFrameForOcr() {
    if (!state.stream || el.video.readyState < 2) {
      el.fileInput.click();
      return;
    }
    const base64 = resizeVideoToJpegBase64(el.video, 1280, 0.82);
    await runManualOcrRequest(base64, 'image/jpeg');
  }

  function resizeVideoToJpegBase64(video, maxDim, quality) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = Math.min(1, maxDim / Math.max(vw, vh));
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);

    el.canvas.width = w;
    el.canvas.height = h;
    const ctx = el.canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, w, h);
    return el.canvas.toDataURL('image/jpeg', quality);
  }

  function handleFileSelected(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = async () => {
        const maxDim = 1280;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        el.canvas.width = w;
        el.canvas.height = h;
        const ctx = el.canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);

        if (typeof window.jsQR === 'function') {
          const imgData = ctx.getImageData(0, 0, w, h);
          const qr = window.jsQR(imgData.data, w, h);
          if (qr && qr.data && window.EInvoiceParser.classifyQr(qr.data) === 'left') {
            const parsed = window.EInvoiceParser.parseLeftQr(qr.data);
            if (parsed) {
              enrichWithVendorCache(parsed);
              playFeedback('ok');
              openReviewSheet(parsed);
              return;
            }
          }
        }

        const base64 = el.canvas.toDataURL('image/jpeg', 0.82);
        await runManualOcrRequest(base64, 'image/jpeg');
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  async function runManualOcrRequest(imageBase64, mimeType) {
    if (!state.settings.token) {
      openPinSheet('請先輸入 4 碼連線密碼');
      return;
    }

    state.scanningPaused = true;
    setLoading(true, 'AI 正在辨識發票內容...');

    try {
      const res = await postToGas({
        action: 'ocr',
        imageBase64,
        mimeType,
        autoSave: false
      });

      setLoading(false);

      if (res.status === 'ok' && res.data) {
        playFeedback('ok');
        const inv = Object.assign(
          {
            source: 'AI 拍照辨識',
            date: todayIso(),
            invoiceNumber: '',
            sellerName: '',
            sellerTaxId: '',
            buyerTaxId: '',
            category: '其他',
            salesAmount: null,
            totalAmount: 0,
            randomCode: '',
            items: [],
            notes: ''
          },
          res.data
        );
        enrichWithVendorCache(inv);
        openReviewSheet(inv);
      } else if (res.status === 'unauthorized') {
        state.scanningPaused = false;
        openPinSheet('密碼錯誤，請重新輸入');
      } else {
        playFeedback('error');
        showToast(res.message || 'AI 辨識失敗，請重拍', 'error');
        state.scanningPaused = false;
      }
    } catch (err) {
      setLoading(false);
      playFeedback('error');
      showToast('連線失敗：' + err.message, 'error');
      state.scanningPaused = false;
    }
  }

  // ===== Google Apps Script API =====
  async function postToGas(payload) {
    if (!state.settings.gasUrl) {
      throw new Error('尚未設定 Google Apps Script 網址');
    }

    const body = Object.assign({}, payload, {
      token: state.settings.token || ''
    });

    const response = await fetch(state.settings.gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      throw new Error('HTTP ' + response.status);
    }

    const text = await response.text();
    try {
      return JSON.parse(text);
    } catch (_) {
      throw new Error('後端回傳格式異常');
    }
  }

  async function pingGas(silent) {
    if (!silent) setLoading(true, '測試 Google Sheet 連線中...');
    try {
      const res = await postToGas({ action: 'ping' });
      if (!silent) setLoading(false);

      if (res.status === 'ok') {
        state.hasGeminiKey = Boolean(res.hasGeminiKey);
        if (res.vendors && typeof res.vendors === 'object') {
          state.vendors = Object.assign({}, DEFAULT_VENDORS, res.vendors);
          saveVendors();
        }
        updateConnectionUI(true, res.spreadsheetName);
        if (!silent) {
          el.connTestResult.className = 'alert-box info';
          el.connTestResult.textContent =
            `連線成功！試算表：「${res.spreadsheetName || 'Google Sheet'}」` +
            ` ｜ AI 實時辨識：${res.hasGeminiKey ? '已啟用' : '未設定'}`;
        }
        return true;
      } else {
        updateConnectionUI(false);
        if (!silent) {
          el.connTestResult.className = 'alert-box warn';
          el.connTestResult.textContent = '連線失敗：' + (res.message || '未知錯誤');
        }
        if (silent && res.status === 'unauthorized') {
          state.settings.token = '';
          saveSettingsToStorage();
          updateConnectionUI(false);
          openPinSheet('請輸入 4 碼連線密碼');
        }
        return false;
      }
    } catch (err) {
      if (!silent) setLoading(false);
      updateConnectionUI(false);
      if (!silent) {
        el.connTestResult.className = 'alert-box warn';
        el.connTestResult.textContent = '無法連線：' + err.message;
      }
      return false;
    }
  }

  async function quickSubmitInvoice(inv) {
    const recordData = buildRecordPayload(inv);

    if (!state.settings.gasUrl || !state.settings.token) {
      pushHistory(recordData, 'pending');
      updateGreenDoneText(`${inv.sellerName || inv.invoiceNumber} · $${recordData.totalAmount}`, '尚未解鎖密碼，已暫存待同步');
      openPinSheet('請輸入 4 碼密碼以同步剛剛掃描的發票');
      return;
    }

    try {
      const res = await postToGas({ action: 'append', data: recordData, force: false });
      if (res.status === 'ok') {
        pushHistory(recordData, 'synced', res.row);
        updateGreenDoneText(
          `${inv.sellerName || recordData.invoiceNumber} · $${recordData.totalAmount}`,
          `已寫入第 ${res.row} 列 · 請移向下一張發票 →`
        );
      } else if (res.status === 'duplicate') {
        pushHistory(recordData, 'duplicate', res.existingRow);
        updateGreenDoneText(
          `${recordData.invoiceNumber} 已存在`,
          `位於第 ${res.existingRow} 列 · 請移向下一張發票 →`
        );
      } else if (res.status === 'unauthorized') {
        pushHistory(recordData, 'pending');
        clearGreenDone();
        openPinSheet('密碼驗證失效，請重新輸入 4 碼密碼');
      } else {
        pushHistory(recordData, 'pending');
        showToast(res.message || '寫入失敗，已暫存待同步', 'error');
      }
    } catch (_) {
      pushHistory(recordData, 'pending');
      updateGreenDoneText(
        `${recordData.invoiceNumber} · $${recordData.totalAmount}`,
        '網路異常已暫存本機 · 請移向下一張 →'
      );
    }
  }

  async function submitReviewForm(force) {
    const data = readFormPayload();
    if (!data.totalAmount && data.totalAmount !== 0) {
      showToast('請輸入總金額', 'warn');
      el.fTotalAmount.focus();
      return;
    }

    if (data.sellerTaxId && data.sellerName) {
      state.vendors[data.sellerTaxId] = {
        name: data.sellerName,
        category: data.category || '其他'
      };
      saveVendors();
    }

    if (!state.settings.gasUrl || !state.settings.token) {
      pushHistory(data, 'pending');
      closeReviewSheet();
      openPinSheet('已暫存發票！請輸入 4 碼密碼解鎖後同步');
      return;
    }

    el.submitReviewBtn.disabled = true;
    setLoading(true, '正在寫入 Google Sheet...');

    try {
      const res = await postToGas({ action: 'append', data, force: Boolean(force) });
      setLoading(false);
      el.submitReviewBtn.disabled = false;

      if (res.status === 'ok') {
        if (data.invoiceNumber) state.seenQrNumbers.add(data.invoiceNumber);
        playFeedback('ok');
        pushHistory(data, 'synced', res.row);
        closeReviewSheet();
        lockGreenDone(
          '這張好了！',
          `${data.sellerName || data.invoiceNumber || '發票'} · $${data.totalAmount}`,
          `已寫入第 ${res.row} 列 · 請移向下一張發票 →`,
          'ai'
        );
      } else if (res.status === 'duplicate') {
        playFeedback('error');
        el.duplicateMsg.textContent = res.message || '此發票號碼已存在於試算表中';
        el.duplicateBanner.classList.remove('hidden');
      } else {
        playFeedback('error');
        showToast(res.message || '寫入失敗', 'error');
      }
    } catch (_) {
      setLoading(false);
      el.submitReviewBtn.disabled = false;
      pushHistory(data, 'pending');
      closeReviewSheet();
      showToast('離線暫存：待連線後可一鍵同步', 'warn');
    }
  }

  // ===== Review Sheet UI =====
  function renderCategoryChips() {
    el.categoryChips.innerHTML = '';
    CATEGORIES.forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.textContent = cat;
      btn.dataset.category = cat;
      btn.addEventListener('click', () => selectCategoryChip(cat));
      el.categoryChips.appendChild(btn);
    });
  }

  function selectCategoryChip(cat) {
    const target = CATEGORIES.includes(cat) ? cat : '其他';
    el.categoryChips.querySelectorAll('.chip').forEach((c) => {
      c.classList.toggle('selected', c.dataset.category === target);
    });
  }

  function getSelectedCategory() {
    const active = el.categoryChips.querySelector('.chip.selected');
    return active ? active.dataset.category : '其他';
  }

  function openReviewSheet(inv) {
    clearGreenDone();
    setAnalyzingUI(false);
    state.scanningPaused = true;
    state.currentDraft = inv;

    el.reviewSourceTag.textContent = inv.source || '電子發票 QR';
    el.fTotalAmount.value = inv.totalAmount !== null && inv.totalAmount !== undefined ? inv.totalAmount : '';
    el.fDate.value = inv.date || todayIso();
    el.fInvoiceNumber.value = inv.invoiceNumber || '';
    el.fSellerName.value = inv.sellerName || '';
    el.fSellerTaxId.value = inv.sellerTaxId || '';
    el.fBuyerTaxId.value = inv.buyerTaxId || '';
    el.fSalesAmount.value = inv.salesAmount !== null && inv.salesAmount !== undefined ? inv.salesAmount : '';
    el.fRandomCode.value = inv.randomCode || '';
    el.fNotes.value = inv.notes || '';
    el.fItemsText.value = inv.itemsText || window.EInvoiceParser.formatItems(inv.items);

    selectCategoryChip(inv.category || '其他');

    el.rightQrBanner.classList.toggle('hidden', !inv.hasMoreItemsOnRight);
    el.duplicateBanner.classList.add('hidden');
    el.reviewBackdrop.classList.remove('hidden');
  }

  function closeReviewSheet() {
    el.reviewBackdrop.classList.add('hidden');
    state.currentDraft = null;
    state.scanningPaused = false;
    state.lastEvaluatedScene = computeSceneSignature();
    updateModeHint();
  }

  function buildRecordPayload(inv) {
    return {
      date: inv.date || todayIso(),
      invoiceNumber: inv.invoiceNumber || '',
      source: inv.source || '電子發票 QR',
      sellerName: inv.sellerName || '',
      sellerTaxId: inv.sellerTaxId || '',
      buyerTaxId: inv.buyerTaxId || '',
      category: inv.category || '其他',
      salesAmount: inv.salesAmount !== null && inv.salesAmount !== undefined ? inv.salesAmount : '',
      totalAmount: Number(inv.totalAmount) || 0,
      items: inv.items || [],
      itemsText: inv.itemsText || window.EInvoiceParser.formatItems(inv.items),
      randomCode: inv.randomCode || '',
      notes: inv.notes || ''
    };
  }

  function readFormPayload() {
    return {
      date: el.fDate.value || todayIso(),
      invoiceNumber: el.fInvoiceNumber.value.trim(),
      source: (state.currentDraft && state.currentDraft.source) || '手動輸入',
      sellerName: el.fSellerName.value.trim(),
      sellerTaxId: el.fSellerTaxId.value.trim(),
      buyerTaxId: el.fBuyerTaxId.value.trim(),
      category: getSelectedCategory(),
      salesAmount: el.fSalesAmount.value !== '' ? Number(el.fSalesAmount.value) : '',
      totalAmount: el.fTotalAmount.value !== '' ? Number(el.fTotalAmount.value) : 0,
      items: [],
      itemsText: el.fItemsText.value.trim(),
      randomCode: el.fRandomCode.value.trim(),
      notes: el.fNotes.value.trim()
    };
  }

  // ===== History Sheet =====
  function pushHistory(data, status, row) {
    state.history.unshift({
      id: Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      savedAt: new Date().toLocaleTimeString('zh-TW', { hour12: false }),
      status,
      row: row || null,
      data
    });
    saveHistory();
  }

  function updatePendingBadge() {
    const pendingCount = state.history.filter((h) => h.status === 'pending').length;
    el.pendingBadge.textContent = String(pendingCount);
    el.pendingBadge.classList.toggle('hidden', pendingCount === 0);
  }

  function openHistorySheet() {
    state.scanningPaused = true;
    renderHistoryList(state.history, false);
    el.historyBackdrop.classList.remove('hidden');
  }

  function renderHistoryList(items, isRemote) {
    if (!items || items.length === 0) {
      el.historyBody.innerHTML = '<div class="empty-state">目前還沒有掃描紀錄</div>';
      return;
    }

    el.historyBody.innerHTML = items
      .map((item) => {
        const d = isRemote ? item : item.data;
        const title = d.sellerName || d.invoiceNumber || '未命名收據';
        const subParts = [d.date, d.invoiceNumber, d.category].filter(Boolean);
        const amount = d.totalAmount !== '' && d.totalAmount !== undefined ? `$${d.totalAmount}` : '-';
        let statusHtml = '';
        if (isRemote) {
          statusHtml = `<span class="pill-status synced">第 ${item.row} 列</span>`;
        } else if (item.status === 'synced') {
          statusHtml = `<span class="pill-status synced">已寫入${item.row ? ' #' + item.row : ''}</span>`;
        } else if (item.status === 'pending') {
          statusHtml = `<span class="pill-status pending">待同步</span>`;
        } else {
          statusHtml = `<span class="pill-status duplicate">已存在</span>`;
        }

        return `
          <div class="history-item">
            <div class="history-meta">
              <div class="history-title">${escapeHtml(title)}</div>
              <div class="history-sub">${escapeHtml(subParts.join(' · '))}</div>
              ${d.itemsText ? `<div class="history-sub">${escapeHtml(d.itemsText.slice(0, 48))}</div>` : ''}
            </div>
            <div class="history-right">
              <div class="history-amount">${escapeHtml(amount)}</div>
              ${statusHtml}
            </div>
          </div>
        `;
      })
      .join('');
  }

  async function retryPendingItems() {
    const pendings = state.history.filter((h) => h.status === 'pending');
    if (pendings.length === 0) {
      return showToast('沒有待同步的項目', 'success');
    }
    if (!state.settings.gasUrl || !state.settings.token) {
      el.historyBackdrop.classList.add('hidden');
      return openPinSheet('請先輸入 4 碼密碼再同步');
    }

    setLoading(true, `正在同步 ${pendings.length} 筆待傳發票...`);
    let okCount = 0;

    for (const item of pendings) {
      try {
        const res = await postToGas({ action: 'append', data: item.data, force: false });
        if (res.status === 'ok') {
          item.status = 'synced';
          item.row = res.row;
          okCount++;
        } else if (res.status === 'duplicate') {
          item.status = 'duplicate';
        }
      } catch (_) {}
    }

    saveHistory();
    setLoading(false);
    renderHistoryList(state.history, false);
    showToast(`同步完成：成功寫入 ${okCount} 筆`, okCount > 0 ? 'success' : 'warn');
  }

  async function fetchRemoteHistory() {
    if (!state.settings.gasUrl || !state.settings.token) {
      el.historyBackdrop.classList.add('hidden');
      return openPinSheet('請先輸入 4 碼密碼');
    }
    setLoading(true, '讀取 Google Sheet 最新紀錄...');
    try {
      const res = await postToGas({ action: 'recent', limit: 25 });
      setLoading(false);
      if (res.status === 'ok') {
        renderHistoryList(res.records || [], true);
        showToast(`已載入雲端最新 ${(res.records || []).length} 筆紀錄`, 'success');
      } else {
        showToast(res.message || '讀取失敗', 'error');
      }
    } catch (err) {
      setLoading(false);
      showToast('讀取失敗：' + err.message, 'error');
    }
  }

  // ===== Settings & PIN Unlock Sheets =====
  function openSettingsSheet() {
    state.scanningPaused = true;
    el.sGasUrl.value = state.settings.gasUrl || '';
    el.sToken.value = state.settings.token || '';
    el.sSound.checked = Boolean(state.settings.sound);
    el.connTestResult.classList.add('hidden');
    el.settingsBackdrop.classList.remove('hidden');
  }

  function closeSettingsSheet() {
    el.settingsBackdrop.classList.add('hidden');
    state.scanningPaused = false;
  }

  function openPinSheet(errMsg) {
    state.scanningPaused = true;
    el.pinInput.value = '';
    if (errMsg) {
      el.pinErrorBox.textContent = errMsg;
      el.pinErrorBox.classList.remove('hidden');
    } else {
      el.pinErrorBox.classList.add('hidden');
    }
    el.pinBackdrop.classList.remove('hidden');
    setTimeout(() => el.pinInput.focus(), 120);
  }

  function closePinSheet() {
    el.pinBackdrop.classList.add('hidden');
    state.scanningPaused = false;
  }

  async function submitPinUnlock() {
    const pin = el.pinInput.value.trim();
    if (!pin) {
      el.pinErrorBox.textContent = '請輸入密碼';
      el.pinErrorBox.classList.remove('hidden');
      el.pinInput.focus();
      return;
    }

    el.pinErrorBox.classList.add('hidden');
    el.pinSubmitBtn.disabled = true;
    setLoading(true, '驗證密碼並連線 Google Sheet...');

    try {
      state.settings.gasUrl = state.settings.gasUrl || DEFAULT_GAS_URL;
      state.settings.token = pin;
      const res = await postToGas({ action: 'ping' });
      setLoading(false);
      el.pinSubmitBtn.disabled = false;

      if (res.status === 'ok') {
        saveSettingsToStorage();
        state.hasGeminiKey = Boolean(res.hasGeminiKey);
        if (res.vendors && typeof res.vendors === 'object') {
          state.vendors = Object.assign({}, DEFAULT_VENDORS, res.vendors);
          saveVendors();
        }
        updateConnectionUI(true, res.spreadsheetName);
        playFeedback('ok');
        closePinSheet();
        showToast(`已連線「${res.spreadsheetName || 'Google Sheet'}」！`, 'success');

        // 若先前有未同步的暫存發票，自動背景同步！
        const hasPending = state.history.some((h) => h.status === 'pending');
        if (hasPending) {
          retryPendingItems();
        }
      } else {
        state.settings.token = '';
        playFeedback('error');
        el.pinErrorBox.textContent =
          res.status === 'unauthorized' ? '密碼錯誤，請重新輸入' : res.message || '連線失敗';
        el.pinErrorBox.classList.remove('hidden');
        el.pinInput.select();
      }
    } catch (err) {
      setLoading(false);
      el.pinSubmitBtn.disabled = false;
      state.settings.token = '';
      playFeedback('error');
      el.pinErrorBox.textContent = '無法連線：' + err.message;
      el.pinErrorBox.classList.remove('hidden');
    }
  }

  function updateConnectionUI(connected, sheetName) {
    if (!state.settings.gasUrl) {
      el.connDot.classList.remove('connected');
      el.connLabel.textContent = '點擊設定 Google Sheet';
    } else if (!state.settings.token) {
      el.connDot.classList.remove('connected');
      el.connLabel.textContent = '點擊輸入 4 碼密碼解鎖';
    } else if (connected === true) {
      el.connDot.classList.add('connected');
      el.connLabel.textContent = sheetName ? `已連結：${sheetName.slice(0, 10)}` : 'Google Sheet 已連線';
    } else if (connected === false) {
      el.connDot.classList.remove('connected');
      el.connLabel.textContent = '連線異常（點此檢查）';
    } else {
      el.connDot.classList.add('connected');
      el.connLabel.textContent = 'Google Sheet 連線中...';
    }
  }

  // ===== Mode & Helpers =====
  function setMode(mode) {
    state.mode = mode;
    el.modeAutoBtn.classList.toggle('active', mode === 'auto');
    el.modeQrBtn.classList.toggle('active', mode === 'qr');
    el.reticleBox.classList.toggle('mode-qr', mode === 'qr');
    clearGreenDone();
    setAnalyzingUI(false);
    updateModeHint();
  }

  function updateModeHint() {
    if (state.awaitingRightQrFor) {
      el.scanHint.textContent = '請將鏡頭對準發票「右側 QR Code」補掃品項';
    } else if (state.mode === 'auto') {
      el.scanHint.textContent = state.autoSubmit
        ? '對準發票停穩即自動辨識（亮綠框＝完成，移開即可掃下一張）'
        : '對準發票停穩即自動辨識（確認後寫入表格）';
    } else {
      el.scanHint.textContent = state.autoSubmit
        ? '對準電子發票 QR Code 即秒掃寫入（亮綠框＝完成）'
        : '對準電子發票「左側 QR Code」掃描';
    }
  }

  function loadDemoInvoice() {
    closeSettingsSheet();
    const sampleLeft =
      'AB12345678115120588420000006e000000730000000022555003ABCDEFGHIJKLMNOPQRSTUVWX:**********:2:2:1:中杯拿鐵咖啡:1:55:御飯糰鮪魚:2:30';
    const parsed = window.EInvoiceParser.parseLeftQr(sampleLeft);
    enrichWithVendorCache(parsed);
    playFeedback('ok');
    openReviewSheet(parsed);
  }

  function openManualEntry() {
    closeSettingsSheet();
    openReviewSheet({
      source: '手動輸入',
      date: todayIso(),
      invoiceNumber: '',
      sellerName: '',
      sellerTaxId: '',
      buyerTaxId: '',
      category: '餐飲',
      salesAmount: '',
      totalAmount: '',
      randomCode: '',
      items: [],
      notes: ''
    });
  }

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ===== Event Bindings =====
  function bindEvents() {
    el.startCameraBtn.addEventListener('click', startCamera);
    el.fallbackUploadBtn.addEventListener('click', () => el.fileInput.click());
    el.fallbackDemoBtn.addEventListener('click', loadDemoInvoice);

    el.openSettingsPill.addEventListener('click', () => {
      if (state.settings.gasUrl && !state.settings.token) {
        openPinSheet();
      } else {
        openSettingsSheet();
      }
    });
    el.settingsBtn.addEventListener('click', openSettingsSheet);
    el.torchBtn.addEventListener('click', toggleTorch);

    el.switchCamBtn.addEventListener('click', () => {
      state.facingMode = state.facingMode === 'environment' ? 'user' : 'environment';
      startCamera();
    });

    el.modeAutoBtn.addEventListener('click', () => setMode('auto'));
    el.modeQrBtn.addEventListener('click', () => setMode('qr'));

    el.autoSubmitBtn.addEventListener('click', () => {
      state.autoSubmit = !state.autoSubmit;
      el.autoSubmitBtn.classList.toggle('active', state.autoSubmit);
      el.autoSubmitLabel.textContent = state.autoSubmit ? '連掃：開' : '連掃：關';
      clearGreenDone();
      updateModeHint();
      showToast(
        state.autoSubmit
          ? '⚡ 實時連掃已開啟：掃到亮綠框即自動寫入表格'
          : '已切換為手動確認：掃描後可先編輯再寫入'
      );
    });

    el.shutterBtn.addEventListener('click', captureFrameForOcr);
    el.uploadBtn.addEventListener('click', () => el.fileInput.click());
    el.fileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (file) handleFileSelected(file);
    });

    // Review Sheet
    el.closeReviewBtn.addEventListener('click', closeReviewSheet);
    el.cancelReviewBtn.addEventListener('click', closeReviewSheet);
    el.submitReviewBtn.addEventListener('click', () => submitReviewForm(false));
    el.forceSaveBtn.addEventListener('click', () => submitReviewForm(true));

    el.scanRightQrBtn.addEventListener('click', () => {
      state.awaitingRightQrFor = state.currentDraft;
      el.reviewBackdrop.classList.add('hidden');
      state.scanningPaused = false;
      updateModeHint();
      showToast('請將相機對準右側 QR Code 補掃品項');
    });

    el.fSellerTaxId.addEventListener('input', () => {
      const id = el.fSellerTaxId.value.trim();
      if (id.length === 8 && state.vendors[id] && !el.fSellerName.value.trim()) {
        el.fSellerName.value = state.vendors[id].name;
        selectCategoryChip(state.vendors[id].category);
      }
    });

    // History Sheet
    el.historyBtn.addEventListener('click', openHistorySheet);
    el.closeHistoryBtn.addEventListener('click', () => {
      el.historyBackdrop.classList.add('hidden');
      state.scanningPaused = false;
    });
    el.retryPendingBtn.addEventListener('click', retryPendingItems);
    el.fetchRemoteBtn.addEventListener('click', fetchRemoteHistory);

    // Settings Sheet
    el.closeSettingsBtn.addEventListener('click', closeSettingsSheet);
    el.saveSettingsBtn.addEventListener('click', async () => {
      state.settings.gasUrl = el.sGasUrl.value.trim() || DEFAULT_GAS_URL;
      state.settings.token = el.sToken.value.trim();
      state.settings.sound = el.sSound.checked;
      saveSettingsToStorage();
      updateConnectionUI();
      if (state.settings.gasUrl && state.settings.token) {
        const ok = await pingGas(false);
        if (ok) {
          showToast('設定已儲存並連線成功！', 'success');
          setTimeout(closeSettingsSheet, 600);
        }
      } else {
        showToast('設定已儲存');
        closeSettingsSheet();
      }
    });

    el.testConnBtn.addEventListener('click', () => {
      state.settings.gasUrl = el.sGasUrl.value.trim() || DEFAULT_GAS_URL;
      state.settings.token = el.sToken.value.trim();
      saveSettingsToStorage();
      pingGas(false);
    });
    el.demoInvoiceBtn.addEventListener('click', loadDemoInvoice);
    el.manualEntryBtn.addEventListener('click', openManualEntry);

    // PIN Unlock Sheet
    el.closePinBtn.addEventListener('click', closePinSheet);
    el.pinSubmitBtn.addEventListener('click', submitPinUnlock);
    el.pinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      submitPinUnlock();
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
