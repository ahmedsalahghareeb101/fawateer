/* Smart USB / Bluetooth HID QR Scanner Manager (100% offline)
 * - Detects rapid keystroke bursts sent by hardware QR/barcode scanners globally
 * - Auto-corrects Arabic keyboard layout characters back to Latin QR characters
 * - Synthesizes crisp Web Audio feedback beeps (no audio files needed!)
 */
(function () {
  const AR_TO_EN = {
    "ض": "q", "ص": "w", "ث": "e", "ق": "r", "ف": "t", "غ": "y", "ع": "u", "ه": "i", "خ": "o", "ح": "p",
    "ش": "a", "س": "s", "ي": "d", "ب": "f", "ل": "g", "ا": "h", "ت": "j", "ن": "k", "م": "l",
    "ئ": "z", "ء": "x", "ؤ": "c", "ر": "v", "لا": "b", "ى": "n", "ة": "m",
    "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
    "ـ": "-", "؟": "?",
  };

  function normalizeArabicScannerInput(text) {
    if (!text) return "";
    // If string contains common Arabic keyboard characters that look like a QR code/SKU, map them back
    if (/[\u0600-\u06FF]/.test(text) && !text.trim().startsWith("{")) {
      let out = "";
      for (let i = 0; i < text.length; i++) {
        const pair = text.slice(i, i + 2);
        if (pair === "لا") {
          out += "b";
          i++;
        } else {
          out += AR_TO_EN[text[i]] || text[i];
        }
      }
      return out.trim();
    }
    return text.trim();
  }

  let audioCtx = null;
  function playBeep(type = "ok") {
    if (!window.App || !window.App.soundEnabled) return;
    try {
      if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      if (type === "ok") {
        osc.type = "sine";
        osc.frequency.setValueAtTime(1046, audioCtx.currentTime);
        gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.11);
        osc.start();
        osc.stop(audioCtx.currentTime + 0.12);
      } else {
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(220, audioCtx.currentTime);
        gain.gain.setValueAtTime(0.07, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.24);
        osc.start();
        osc.stop(audioCtx.currentTime + 0.25);
      }
    } catch (_) {
      /* ignore audio block */
    }
  }

  let buffer = "";
  let bufferStart = 0;
  let lastKeyTime = 0;
  let onScanCallback = null;
  let onRawTestCallback = null;

  function handleKeyDown(e) {
    // Allow modal/input shortcuts to work normally
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : "";
    const isInputFocused =
      tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable;

    // Global function keys for speed cashiers
    if (e.key === "F2") {
      e.preventDefault();
      window.App?.navigate("pos");
      setTimeout(() => document.getElementById("pos-scan-input")?.focus(), 80);
      return;
    }
    if (e.key === "F9" && window.App?.currentView === "pos") {
      e.preventDefault();
      window.App?.submitInvoice();
      return;
    }

    // Ignore scanner burst capture when typing in normal inputs (dedicated scan inputs handle Enter themselves)
    if (isInputFocused) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;

    const now = performance.now();
    if (now - lastKeyTime > 85) {
      buffer = "";
      bufferStart = now;
    }
    lastKeyTime = now;

    if (e.key === "Enter") {
      const duration = Math.round(now - bufferStart);
      if (buffer.length >= 3) {
        const raw = buffer;
        const normalized = normalizeArabicScannerInput(raw);
        buffer = "";
        e.preventDefault();
        if (onRawTestCallback) {
          onRawTestCallback({ raw, normalized, duration, source: "HID Global" });
        } else if (onScanCallback) {
          onScanCallback(normalized, { raw, duration, source: "HID Global" });
        }
      }
      buffer = "";
      return;
    }

    if (e.key && e.key.length === 1) {
      if (!buffer) bufferStart = now;
      buffer += e.key;
    }
  }

  window.QRScanner = {
    init(cb) {
      onScanCallback = cb;
      window.addEventListener("keydown", handleKeyDown);
    },
    setTestListener(cb) {
      onRawTestCallback = cb;
    },
    normalize: normalizeArabicScannerInput,
    beep: playBeep,
  };
})();
