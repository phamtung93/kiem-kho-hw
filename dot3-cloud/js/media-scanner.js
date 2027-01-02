// Barcode/QR Scanner, OCR, Watermark Canvas & Photo Upload
function setupHardwareBarcodeScanner() {
  window.addEventListener('keydown', (e) => {
    const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
    if (activeTag === 'textarea' || (activeTag === 'input' && document.activeElement.id !== 'searchInput')) {
      return;
    }

    const now = Date.now();
    if (now - lastKeyTime > 120) {
      barcodeBuffer = '';
    }
    lastKeyTime = now;

    if (e.key === 'Enter') {
      if (barcodeBuffer.length >= 3) {
        e.preventDefault();
        handleScannedCode(barcodeBuffer.trim());
        barcodeBuffer = '';
      }
    } else if (e.key.length === 1) {
      barcodeBuffer += e.key;
    }
  });
}

function handleScannedCode(rawCode) {
  const code = rawCode.trim();
  console.log('Processing Scanned Code:', code);

  let matchedCases = RAW_CASES.filter(c => {
    if (c.box_name && c.box_name.toLowerCase() === code.toLowerCase()) return true;
    if (c.pack_number && c.pack_number.toLowerCase() === code.toLowerCase()) return true;
    if (c.case_no && c.case_no === code) return true;
    if (code.includes(c.box_name) && c.box_name.length > 5) return true;
    if (c.pack_number && code.includes(c.pack_number)) return true;
    for (let itm of c.items) {
      if (itm.part_no && itm.part_no.toLowerCase() === code.toLowerCase()) return true;
      if (itm.alt_part_no && itm.alt_part_no.toLowerCase().includes(code.toLowerCase())) return true;
      if (itm.sn && itm.sn.includes(code)) return true;
      if (itm.alt_sn && itm.alt_sn.includes(code)) return true;
    }
    return false;
  });

  if (matchedCases.length === 0) {
    document.getElementById('searchInput').value = code;
    renderCases();
    playBeep(false);
    showToast('Không tìm thấy', `Mã "${code}" không khớp với kiện nào`, false);
    return;
  }

  playBeep(true);
  const firstMeta = getBoxSummaryMeta(matchedCases[0]);
  showToast(`CASE #${matchedCases[0].case_no} — ${matchedCases[0].box_name}`, `${firstMeta.station} | ${firstMeta.sysLabel} (${firstMeta.dotLabel}) | ${firstMeta.labelCode}`, true);

  document.getElementById('searchInput').value = code;
  renderCases();

  const exactBox = matchedCases.find(c => c.box_name && c.box_name.toLowerCase() === code.toLowerCase());
  if (exactBox) {
    showModal(getCaseKey(exactBox));
  } else if (matchedCases.length === 1) {
    showModal(getCaseKey(matchedCases[0]));
  }

  setTimeout(() => {
    const firstCard = document.querySelector('#caseListContainer > div');
    if (firstCard) {
      firstCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
      firstCard.classList.add('ring-4', 'ring-indigo-500');
      setTimeout(() => firstCard.classList.remove('ring-4', 'ring-indigo-500'), 2000);
    }
  }, 100);
}

let isScannerRunning = false;
let isTorchOn = false;
let nativeBarcodeDetector = null;
let nativeScanInterval = null;
let isNativeDetecting = false;
let activeZoomRange = null;

// Hàm tìm kiếm nhanh từ các chips gợi ý
function quickSearch(val) {
  const input = document.getElementById('searchInput');
  if (input) {
    input.value = val;
    renderCases();
    showToast('Đang tìm nhanh', `Lọc theo: "${val}"`, true);
  }
}

// Bật/tắt đèn flash camera
function toggleTorch() {
  if (!isScannerRunning || !html5QrCodeScanner) {
    showToast('Camera chưa bật', 'Vui lòng mở camera trước khi bật đèn', false);
    return;
  }
  try {
    isTorchOn = !isTorchOn;
    html5QrCodeScanner.applyVideoConstraints({
      advanced: [{ torch: isTorchOn }]
    }).then(() => {
      const lbl = document.getElementById('torchLabel');
      if (lbl) lbl.innerText = isTorchOn ? 'Tắt Đèn Flash' : 'Bật Đèn Flash';
      const btn = document.getElementById('btnTorch');
      if (btn) {
        if (isTorchOn) btn.classList.add('bg-amber-500', 'text-slate-900');
        else btn.classList.remove('bg-amber-500', 'text-slate-900');
      }
    }).catch(err => {
      console.warn('Thiết bị không hỗ trợ torch:', err);
      showToast('Không hỗ trợ đèn flash', 'Trình duyệt hoặc camera này không cho phép bật flash', false);
      isTorchOn = false;
    });
  } catch (e) {
    console.error('Lỗi toggleTorch:', e);
  }
}

// Áp dụng mức zoom cho camera (giúp quét mã vạch từ xa rõ nét)
async function setScannerZoom(targetZoom) {
  if (!isScannerRunning || !html5QrCodeScanner) return;
  try {
    const videoEl = document.querySelector('#reader video');
    const track = videoEl?.srcObject?.getVideoTracks?.()[0];
    if (!track || !activeZoomRange) return;

    const clamped = Math.min(Math.max(targetZoom, activeZoomRange.min), activeZoomRange.max);
    await track.applyConstraints({ advanced: [{ zoom: clamped }] });

    document.querySelectorAll('#zoomControls .zoom-btn').forEach(btn => {
      const val = parseFloat(btn.getAttribute('data-zoom'));
      if (Math.abs(val - targetZoom) < 0.05) {
        btn.classList.add('bg-indigo-600', 'text-white');
        btn.classList.remove('text-slate-200');
      } else {
        btn.classList.remove('bg-indigo-600', 'text-white');
        btn.classList.add('text-slate-200');
      }
    });
  } catch (err) {
    console.warn('Không áp được zoom:', err);
  }
}

// Tự động cấu hình zoom & lấy nét liên tục trên video track sau khi camera chạy
async function configureCameraOptics() {
  activeZoomRange = null;
  const zoomBox = document.getElementById('zoomControls');
  if (zoomBox) {
    zoomBox.classList.add('hidden');
    zoomBox.classList.remove('flex');
  }

  try {
    const videoEl = document.querySelector('#reader video');
    const track = videoEl?.srcObject?.getVideoTracks?.()[0];
    if (!track || typeof track.getCapabilities !== 'function') return;

    const caps = track.getCapabilities();
    const adv = [];
    if (caps.focusMode && caps.focusMode.includes('continuous')) {
      adv.push({ focusMode: 'continuous' });
    }
    if (caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number' && caps.zoom.max > caps.zoom.min) {
      activeZoomRange = { min: caps.zoom.min, max: caps.zoom.max };
      if (zoomBox) {
        zoomBox.classList.remove('hidden');
        zoomBox.classList.add('flex');
      }
      // Mặc định zoom nhẹ 1.5x trên Android; giữ 1.0x trên iOS để tránh mờ nét cận cảnh
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const targetDef = isIOS ? Math.min(Math.max(1.0, caps.zoom.min), caps.zoom.max) : Math.min(Math.max(1.5, caps.zoom.min), caps.zoom.max);
      if (targetDef > 1.05) adv.push({ zoom: targetDef });
    }

    if (adv.length > 0) {
      await track.applyConstraints({ advanced: adv });
      if (activeZoomRange) {
        const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        const activeTarget = isIOS ? 1.0 : 1.5;
        document.querySelectorAll('#zoomControls .zoom-btn').forEach(btn => {
          const val = parseFloat(btn.getAttribute('data-zoom'));
          if (Math.abs(val - activeTarget) < 0.25) {
            btn.classList.add('bg-indigo-600', 'text-white');
            btn.classList.remove('text-slate-200');
          } else {
            btn.classList.remove('bg-indigo-600', 'text-white');
            btn.classList.add('text-slate-200');
          }
        });
      }
    }
  } catch (err) {
    console.warn('Optics setup skipped:', err);
  }
}

// Khởi động luồng quét tốc độ cao Native BarcodeDetector (nếu thiết bị hỗ trợ)
function startNativeBarcodeLoop() {
  if (!('BarcodeDetector' in window)) return;
  try {
    if (!nativeBarcodeDetector) {
      nativeBarcodeDetector = new window.BarcodeDetector({
        formats: ['code_128', 'code_39', 'qr_code', 'data_matrix', 'ean_13', 'itf']
      });
    }
    const badge = document.getElementById('barcodeEngineBadge');
    if (badge) badge.innerHTML = '<i class="fa-solid fa-bolt text-amber-300"></i> Engine: NPU/GPU Siêu Tốc (<50ms)';

    if (nativeScanInterval) clearInterval(nativeScanInterval);
    isNativeDetecting = false;
    nativeScanInterval = setInterval(async () => {
      if (!isScannerRunning || isNativeDetecting) return;
      const videoEl = document.querySelector('#reader video');
      if (videoEl && videoEl.readyState >= 2) {
        isNativeDetecting = true;
        try {
          const barcodes = await nativeBarcodeDetector.detect(videoEl);
          if (barcodes && barcodes.length > 0) {
            const detectedVal = barcodes[0].rawValue;
            if (detectedVal && detectedVal.trim().length >= 3) {
              clearInterval(nativeScanInterval);
              nativeScanInterval = null;
              closeScannerModal();
              handleScannedCode(detectedVal.trim());
            }
          }
        } catch(e) {}
        finally {
          isNativeDetecting = false;
        }
      }
    }, 50); // Quét liên tục mỗi 50ms không chồng chéo
  } catch (err) {
    console.warn('Native BarcodeDetector init fallback:', err);
  }
}

function isIOSDevice() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function forceIOSVideoPlaysInline() {
  const videoEl = document.querySelector('#reader video');
  if (!videoEl) return;
  videoEl.setAttribute('playsinline', 'true');
  videoEl.setAttribute('webkit-playsinline', 'true');
  videoEl.muted = true;
  videoEl.autoplay = true;
  if (videoEl.paused) {
    videoEl.play().catch(() => {});
  }
}

async function pickBestRearCameraId() {
  try {
    const cams = await Html5Qrcode.getCameras();
    if (!cams || cams.length === 0) return null;
    // Ưu tiên camera sau chính, tránh ultra-wide / telephoto / front trên iPhone nhiều ống kính
    const backCams = cams.filter(c => /back|rear|environment|sau/i.test(c.label || ''));
    if (backCams.length > 0) {
      const mainCam = backCams.find(c => !/ultra|wide\s*angle|0\.5x|tele|macro/i.test(c.label || ''));
      return (mainCam || backCams[0]).id;
    }
    return cams.length > 1 ? cams[cams.length - 1].id : cams[0].id;
  } catch (e) {
    return null;
  }
}

async function openScannerModal() {
  const modal = document.getElementById('scannerModal');
  modal.classList.remove('hidden');

  if (typeof Html5Qrcode === 'undefined') {
    alert('Đang tải mô-đun quét, vui lòng thử lại sau 2 giây.');
    return;
  }

  const supportedFormats = [
    Html5QrcodeSupportedFormats.CODE_128,
    Html5QrcodeSupportedFormats.CODE_39,
    Html5QrcodeSupportedFormats.QR_CODE,
    Html5QrcodeSupportedFormats.DATA_MATRIX,
    Html5QrcodeSupportedFormats.EAN_13,
    Html5QrcodeSupportedFormats.ITF
  ];

  if (!html5QrCodeScanner) {
    html5QrCodeScanner = new Html5Qrcode("reader", {
      formatsToSupport: supportedFormats,
      experimentalFeatures: { useBarCodeDetectorIfSupported: true }
    });
  }

  const iOS = isIOSDevice();
  const baseConfig = {
    fps: iOS ? 15 : 25,
    disableFlip: false,
    qrbox: (viewfinderWidth, viewfinderHeight) => {
      const width = Math.min(Math.max(Math.floor(viewfinderWidth * 0.85), 210), 340);
      const height = Math.min(Math.max(Math.floor(viewfinderHeight * 0.44), 100), 160);
      return { width, height };
    },
    formatsToSupport: supportedFormats
  };
  if (!iOS) {
    baseConfig.aspectRatio = 1.777778;
  }

  const onScanSuccess = (decodedText) => {
    const statusEl = document.getElementById('scannerStatus');
    if (statusEl) statusEl.innerHTML = `<span class="text-emerald-400 font-bold"><i class="fa-solid fa-check-circle mr-1"></i> Đã nhận mã: ${decodedText}</span>`;
    const cb = scannerTargetCallback;
    scannerTargetCallback = null;
    closeScannerModal();
    if (typeof cb === 'function') {
      playBeep(true);
      cb(decodedText);
    } else {
      handleScannedCode(decodedText);
    }
  };

  const statusEl = document.getElementById('scannerStatus');
  statusEl.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1 text-indigo-400"></i> Đang khởi động camera...';

  const tryStart = async (cameraSource, cfg) => {
    return html5QrCodeScanner.start(cameraSource, cfg, onScanSuccess, () => {});
  };

  try {
    // Thử cấu hình tối ưu (không ép min/focusMode trên iOS để tránh OverconstrainedError trên các đời iOS cũ)
    const cfg1 = {
      ...baseConfig,
      videoConstraints: iOS
        ? { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } }
        : { facingMode: "environment", width: { ideal: 1920, min: 1280 }, height: { ideal: 1080, min: 720 }, focusMode: "continuous" }
    };
    try {
      await tryStart({ facingMode: "environment" }, cfg1);
    } catch (err1) {
      console.warn('Primary camera start failed, retrying safe fallback:', err1);
      const camId = await pickBestRearCameraId();
      const cfgFallback = { ...baseConfig };
      if (camId) {
        await tryStart(camId, cfgFallback);
      } else {
        await tryStart({ facingMode: "environment" }, cfgFallback);
      }
    }

    isScannerRunning = true;
    isTorchOn = false;
    forceIOSVideoPlaysInline();
    statusEl.innerHTML = '<i class="fa-solid fa-video mr-1 text-emerald-400"></i> Camera sẵn sàng. Đưa mã vạch vào khung (cách 20–40cm)';
    configureCameraOptics();
    startNativeBarcodeLoop();
  } catch (err) {
    console.error('Camera start error:', err);
    statusEl.innerHTML = `<span class="text-amber-300"><i class="fa-solid fa-triangle-exclamation mr-1"></i> Trình duyệt chưa cấp quyền Live Camera. Bạn hãy dùng nút <b>"Chụp Ảnh Tem"</b> ở dưới (100% hoạt động).</span>`;
  }
}

function closeScannerModal() {
  scannerTargetCallback = null;
  const modal = document.getElementById('scannerModal');
  modal.classList.add('hidden');
  if (nativeScanInterval) {
    clearInterval(nativeScanInterval);
    nativeScanInterval = null;
  }
  isNativeDetecting = false;
  activeZoomRange = null;
  isTorchOn = false;
  const lbl = document.getElementById('torchLabel');
  if (lbl) lbl.innerText = 'Bật Đèn Flash';
  const btn = document.getElementById('btnTorch');
  if (btn) btn.classList.remove('bg-amber-500', 'text-slate-900');

  const cleanupStream = () => {
    isScannerRunning = false;
    try {
      const videoEl = document.querySelector('#reader video');
      const stream = videoEl && videoEl.srcObject;
      if (stream && stream.getTracks) {
        stream.getTracks().forEach(t => t.stop());
        videoEl.srcObject = null;
      }
    } catch (e) {}
  };

  if (html5QrCodeScanner && isScannerRunning) {
    html5QrCodeScanner.stop().then(cleanupStream).catch(e => {
      console.error(e);
      cleanupStream();
    });
  } else {
    cleanupStream();
  }
}

// Tạo ảnh canvas đã resize / xoay / tăng tương phản cho các đời iPhone (ảnh 12MP-48MP rất dễ trượt nếu không resize)
function renderProcessedImageFile(file, maxSide, rotateDeg, highContrast) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        const scale = Math.min(1, maxSide / Math.max(w, h));
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (rotateDeg === 90 || rotateDeg === 270) {
          canvas.width = h;
          canvas.height = w;
        } else {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.save();
        if (highContrast) {
          ctx.filter = 'grayscale(100%) contrast(175%) brightness(105%)';
        }
        if (rotateDeg === 90) {
          ctx.translate(canvas.width, 0);
          ctx.rotate(Math.PI / 2);
        }
        ctx.drawImage(img, 0, 0, w, h);
        ctx.restore();

        canvas.toBlob(blob => {
          URL.revokeObjectURL(url);
          if (!blob) return reject(new Error('Canvas blob failed'));
          resolve(new File([blob], 'scan.jpg', { type: 'image/jpeg' }));
        }, 'image/jpeg', 0.92);
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Image load failed'));
    };
    img.src = url;
  });
}

// CHỤP ẢNH TỪ IPHONE HOẶC CHỌN ẢNH TẢI LÊN (đa luồng resize/xoay/tăng tương phản)
async function scanImageFile(fileInput) {
  if (!fileInput.files || fileInput.files.length === 0) return;
  const file = fileInput.files[0];
  showToast('Đang nhận diện...', 'Xử lý hình ảnh tem thùng từ iPhone', true);

  if (!html5QrCodeScanner) {
    html5QrCodeScanner = new Html5Qrcode("reader", {
      formatsToSupport: [
        Html5QrcodeSupportedFormats.CODE_128,
        Html5QrcodeSupportedFormats.CODE_39,
        Html5QrcodeSupportedFormats.QR_CODE,
        Html5QrcodeSupportedFormats.DATA_MATRIX,
        Html5QrcodeSupportedFormats.EAN_13,
        Html5QrcodeSupportedFormats.ITF
      ],
      experimentalFeatures: { useBarCodeDetectorIfSupported: true }
    });
  }

  const attempts = [
    () => Promise.resolve(file),
    () => renderProcessedImageFile(file, 1400, 0, false),
    () => renderProcessedImageFile(file, 1400, 90, false),
    () => renderProcessedImageFile(file, 1100, 0, true),
    () => renderProcessedImageFile(file, 1100, 90, true)
  ];

  let decoded = null;
  for (const makeFile of attempts) {
    try {
      const targetFile = await makeFile();
      decoded = await html5QrCodeScanner.scanFile(targetFile, false);
      if (decoded) break;
    } catch (e) {}
  }

  fileInput.value = '';
  if (decoded) {
    handleScannedCode(decoded);
  } else {
    playBeep(false);
    showToast('Không đọc được mã', 'Ảnh hơi mờ hoặc chói sáng, hãy chụp lại gần mã vạch hơn', false);
  }
}


function openScannerForField(cb) {
  scannerTargetCallback = cb;
  openScannerModal();
}

async function ensureTesseractLoaded() {
  if (window.Tesseract) return;
  await new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    s.onload = resolve;
    s.onerror = () => reject(new Error('Không tải được thư viện OCR'));
    document.head.appendChild(s);
  });
}

function triggerOcrForField(onResult) {
  const inp = document.getElementById('ocrFileInput');
  if (!inp) return;
  inp.value = '';
  inp.onchange = async () => {
    const file = inp.files && inp.files[0];
    if (!file) return;
    showToast('Đang nhận diện chữ (OCR)...', 'Vui lòng chờ vài giây', true);
    try {
      await ensureTesseractLoaded();
      const res = await Tesseract.recognize(file, 'eng');
      const rawText = (res && res.data && res.data.text) ? res.data.text : '';
      const lines = rawText.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
      // Ưu tiên token dạng SN/Model (chữ+số liền nhau >= 6 ký tự) nếu có
      const snMatch = rawText.match(/\b[A-Z0-9][A-Z0-9\-_]{5,}\b/i);
      const best = snMatch ? snMatch[0].trim() : (lines[0] || '');
      if (best) {
        playBeep(true);
        onResult(best);
        showToast('OCR thành công', `Đã điền: ${best}`, true);
      } else {
        showToast('OCR không đọc được chữ', 'Hãy chụp rõ nét hơn hoặc nhập tay', false);
      }
    } catch (err) {
      showToast('Lỗi OCR', err.message || 'Không thể nhận diện ảnh', false);
    }
  };
  inp.click();
}


let currentPhotoScopeFilter = 'ALL';

function setPhotoScopeFilter(key, scope) {
  currentPhotoScopeFilter = scope || 'ALL';
  renderBoxPhotosGrid(key);
}

function getScopedPhotos(scope, refIndex) {
  return currentModalPhotos.filter(p => (p.scope || 'BOX') === scope && Number(p.refIndex ?? -1) === Number(refIndex));
}

function renderScopedPhotoStrip(key, scope, refIndex, refLabel, editable) {
  const list = getScopedPhotos(scope, refIndex);
  const canAddPhoto = canAddPhotoToBox(key);
  const isIssue = scope === 'ISSUE';
  const title = isIssue ? 'Ảnh Thiếu / Sai' : 'Ảnh Hàng dư / Ngoài PL';
  const borderCls = isIssue ? 'border-rose-200 bg-rose-50/50' : 'border-purple-200 bg-purple-50/50';
  const textCls = isIssue ? 'text-rose-800' : 'text-purple-900';
  const safeLbl = escapeHtml(refLabel || '');
  const safeLblJs = String(refLabel || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return `
    <div class="p-2 rounded-xl border ${borderCls} space-y-1.5">
      <div class="flex flex-wrap items-center justify-between gap-1.5">
        <span class="text-[11px] font-bold ${textCls}">
          <i class="fa-solid fa-camera mr-1"></i>${title} (${list.length}/5)
        </span>
        ${canAddPhoto ? `
          <div class="flex items-center gap-1">
            <button type="button" onclick="triggerBoxPhotoUpload('${key}', true, '${scope}', ${refIndex}, '${safeLblJs}')"
                    class="px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-bold">
              <i class="fa-solid fa-camera mr-0.5"></i>Chụp
            </button>
            <button type="button" onclick="triggerBoxPhotoUpload('${key}', false, '${scope}', ${refIndex}, '${safeLblJs}')"
                    class="px-2 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-[10px] font-bold">
              <i class="fa-solid fa-images mr-0.5"></i>Chọn
            </button>
          </div>
        ` : ''}
      </div>
      ${list.length > 0 ? `
        <div class="grid grid-cols-5 gap-1.5">
          ${list.map((p, idx) => {
            const canDeletePhoto = editable || (canAddPhoto && p && p.uploadedBy === currentUserEmail);
            return `
            <div class="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-100 aspect-square">
              <img src="${p.thumbDataUrl || p.dataUrl}" loading="lazy" decoding="async" onclick="openPhotoPreview('${p.id}')" class="w-full h-full object-cover cursor-pointer hover:opacity-90" alt="${safeLbl} ${idx + 1}">
              ${canDeletePhoto ? `
                <button type="button" onclick="deleteBoxPhoto('${key}', '${p.id}')" class="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-rose-600/90 text-white text-[9px] flex items-center justify-center shadow" title="Xóa ảnh">
                  <i class="fa-solid fa-xmark"></i>
                </button>
              ` : ''}
            </div>
          `;
          }).join('')}
        </div>
      ` : `<div class="text-[10px] text-slate-400 italic">Chưa có ảnh minh chứng (tối đa 5 ảnh)</div>`}
    </div>
  `;
}

async function loadBoxPhotos(key) {
  const grid = document.getElementById('boxPhotosGrid');
  const countEl = document.getElementById('boxPhotosCount');
  if (!fbDb || !grid) return;
  const expected = Math.min(Math.max(Number((checkState[key] && checkState[key].photoCount) || 0), 0), 8);
  if (expected > 0) {
    grid.innerHTML = Array.from({ length: expected }, () =>
      '<div class="rounded-lg border border-slate-200 bg-slate-200/80 animate-pulse aspect-square flex items-center justify-center"><i class="fa-regular fa-image text-slate-400 text-lg"></i></div>'
    ).join('');
  } else {
    grid.innerHTML = '<div class="col-span-full h-16 flex items-center justify-center gap-2 text-xs text-slate-400 bg-slate-100/80 rounded-lg border border-dashed border-slate-300"><i class="fa-solid fa-spinner fa-spin text-blue-500"></i><span>Đang kiểm tra ảnh...</span></div>';
  }
  try {
    const snap = await fbDb.collection(CHECKS_COL).doc(key).collection('photos').orderBy('uploadedAt', 'asc').get();
    currentModalPhotos = [];
    snap.forEach(doc => currentModalPhotos.push({ id: doc.id, ...doc.data() }));
    if (countEl) countEl.innerText = `${currentModalPhotos.length}/20`;
    renderBoxPhotosGrid(key);
    renderModalPartsAndExtras(key);
  } catch (e) {
    if (grid) {
      grid.innerHTML = `<div class="col-span-full p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-700 flex items-center justify-between gap-2"><span><i class="fa-solid fa-circle-exclamation mr-1"></i>Lỗi tải ảnh: ${escapeHtml(e.message || String(e))}</span><button type="button" onclick="loadBoxPhotos('${key}')" class="px-2 py-1 bg-rose-600 text-white rounded font-bold shrink-0">Thử lại</button></div>`;
    }
  }
}

function renderBoxPhotosGrid(key) {
  const grid = document.getElementById('boxPhotosGrid');
  const countEl = document.getElementById('boxPhotosCount');
  const filterEl = document.getElementById('boxPhotosFilterBar');
  if (!grid) return;
  if (countEl) countEl.innerText = `${currentModalPhotos.length}/20`;
  if (filterEl) {
    const cntAll = currentModalPhotos.length;
    const cntBox = currentModalPhotos.filter(p => (p.scope || 'BOX') === 'BOX').length;
    const cntIss = currentModalPhotos.filter(p => p.scope === 'ISSUE').length;
    const cntExt = currentModalPhotos.filter(p => p.scope === 'EXTRA').length;
    const mkTab = (sc, lbl, cnt) => `<button type="button" onclick="setPhotoScopeFilter('${key}', '${sc}')" class="px-2 py-0.5 rounded-full text-[10px] font-bold border transition ${currentPhotoScopeFilter === sc ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'}">${lbl} (${cnt})</button>`;
    filterEl.innerHTML = mkTab('ALL', 'Tất cả', cntAll) + mkTab('BOX', 'Tổng quan', cntBox) + mkTab('ISSUE', 'Thiếu/Sai', cntIss) + mkTab('EXTRA', 'Ngoài PL', cntExt);
  }
  const editable = isBoxEditableByMe(key);
  const canAddPhoto = canAddPhotoToBox(key);
  const list = currentPhotoScopeFilter === 'ALL'
    ? currentModalPhotos
    : currentModalPhotos.filter(p => (p.scope || 'BOX') === currentPhotoScopeFilter);
  if (list.length === 0) {
    grid.innerHTML = '<div class="col-span-full h-16 flex items-center justify-center text-[11px] text-slate-400 italic bg-white/70 rounded-lg border border-dashed border-slate-200">Chưa có ảnh ở mục này</div>';
    return;
  }
  grid.innerHTML = list.map((p, i) => {
    const sc = p.scope || 'BOX';
    const scBadge = sc === 'ISSUE'
      ? '<span class="absolute top-1 left-1 px-1 py-0.2 rounded bg-rose-600/90 text-white text-[8px] font-bold">Thiếu/Sai</span>'
      : (sc === 'EXTRA'
        ? '<span class="absolute top-1 left-1 px-1 py-0.2 rounded bg-purple-600/90 text-white text-[8px] font-bold">Ngoài PL</span>'
        : '<span class="absolute top-1 left-1 px-1 py-0.2 rounded bg-slate-800/80 text-white text-[8px] font-bold">Tổng quan</span>');
    const canDeletePhoto = editable || (canAddPhoto && p && p.uploadedBy === currentUserEmail);
    return `
      <div class="relative group rounded-lg overflow-hidden border border-slate-200 bg-slate-100 aspect-square">
        <img src="${p.thumbDataUrl || p.dataUrl}" loading="lazy" decoding="async" onclick="openPhotoPreview('${p.id}')" class="w-full h-full object-cover cursor-pointer hover:opacity-90" alt="Ảnh ${i + 1}">
        ${scBadge}
        ${canDeletePhoto ? `
          <button type="button" onclick="deleteBoxPhoto('${key}', '${p.id}')" class="absolute top-1 right-1 w-5 h-5 rounded-full bg-rose-600/90 text-white text-[10px] flex items-center justify-center shadow hover:bg-rose-700" title="Xóa ảnh">
            <i class="fa-solid fa-xmark"></i>
          </button>
        ` : ''}
        <div class="absolute bottom-0 inset-x-0 bg-black/55 text-white text-[9px] px-1 py-0.5 truncate">${escapeHtml(p.refLabel || p.uploadedBy || '')}</div>
      </div>
    `;
  }).join('');
}

async function openPhotoPreview(photoId) {
  const p = currentModalPhotos.find(x => x.id === photoId);
  if (!p) return;
  const imgEl = document.getElementById('photoPreviewImg');
  const modal = document.getElementById('photoPreviewModal');
  const loadEl = document.getElementById('photoPreviewLoading');
  if (!imgEl || !modal) return;
  // Hiện ngay thumbnail (hoặc ảnh gốc nếu ảnh cũ), sau đó lazy-load ảnh nét từ photo_full
  imgEl.src = p.dataUrl || p.thumbDataUrl || '';
  modal.classList.remove('hidden');
  modal.dataset.activePhotoId = photoId;
  if (loadEl) loadEl.classList.add('hidden');
  if (!p.dataUrl && p.hasFull && fbDb && currentOpenModalKey) {
    if (loadEl) loadEl.classList.remove('hidden');
    try {
      const fDoc = await fbDb.collection(CHECKS_COL).doc(currentOpenModalKey).collection('photo_full').doc(photoId).get();
      if (modal.dataset.activePhotoId === photoId && !modal.classList.contains('hidden')) {
        if (fDoc.exists && fDoc.data() && fDoc.data().dataUrl) {
          imgEl.src = fDoc.data().dataUrl;
        }
      }
    } catch (e) {
      showToast('Không tải được ảnh gốc', e.message || String(e), false);
    } finally {
      if (loadEl && modal.dataset.activePhotoId === photoId) loadEl.classList.add('hidden');
    }
  }
}

function triggerBoxPhotoUpload(key, fromCamera, scope = 'BOX', refIndex = -1, refLabel = '') {
  if (!canAddPhotoToBox(key)) {
    showToast('Không thể thêm ảnh', 'Box đang được người khác giữ lượt thao tác hoặc bạn chưa có quyền thêm ảnh', false);
    return;
  }
  if (currentModalPhotos.length >= 20) {
    showToast('Đã đạt giới hạn', 'Tối đa 20 ảnh cho mỗi Box', false);
    return;
  }
  if (scope === 'ISSUE' || scope === 'EXTRA') {
    const scopedCount = getScopedPhotos(scope, refIndex).length;
    if (scopedCount >= 5) {
      showToast('Đã đạt giới hạn mục này', 'Tối đa 5 ảnh cho mỗi mục Thiếu/Sai hoặc Hàng dư', false);
      return;
    }
  }
  const inp = document.getElementById(fromCamera ? 'boxPhotoInput' : 'boxGalleryInput');
  if (!inp) return;
  inp.value = '';
  inp.onchange = () => handleBoxPhotoFiles(key, inp.files, { scope, refIndex, refLabel });
  inp.click();
}

// ==========================================
// QUICK IN-APP CAMERA (1 chạm Chụp & Lưu nền)
// ==========================================
let _quickCamStream = null;
let _quickCamCtx = null; // { key, scope, refIndex, refLabel, count, torchOn }

async function openQuickCam(key, scopeInfo = { scope: 'BOX', refIndex: -1, refLabel: '' }) {
  const modal = document.getElementById('quickCamModal');
  const video = document.getElementById('quickCamVideo');
  const titleEl = document.getElementById('quickCamTitle');
  const statusEl = document.getElementById('quickCamStatus');
  const cntBadge = document.getElementById('quickCamCountBadge');
  const torchBtn = document.getElementById('quickCamTorchBtn');
  if (!modal || !video) return;

  const c = RAW_CASES.find(x => getCaseKey(x) === key);
  const label = c ? (c.label_code || c.station || '') : '';
  _quickCamCtx = {
    key,
    scope: scopeInfo.scope || 'BOX',
    refIndex: Number(scopeInfo.refIndex ?? -1),
    refLabel: scopeInfo.refLabel || '',
    boxName: c ? (c.box_name || '') : '',
    label,
    count: 0,
    torchOn: false
  };
  if (titleEl) titleEl.textContent = c ? `BOX ${c.box_name} · ${label}` : 'Chụp ảnh trực tiếp';
  if (cntBadge) cntBadge.textContent = 'Đã chụp: 0';
  if (statusEl) statusEl.textContent = 'Đang mở camera...';
  if (torchBtn) torchBtn.classList.remove('bg-amber-400', 'text-slate-900');

  modal.classList.remove('hidden');

  try {
    if (_quickCamStream) {
      _quickCamStream.getTracks().forEach(t => t.stop());
      _quickCamStream = null;
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 960 }
      },
      audio: false
    });
    _quickCamStream = stream;
    video.srcObject = stream;
    video.setAttribute('playsinline', 'true');
    video.setAttribute('webkit-playsinline', 'true');
    await video.play().catch(() => {});
    if (statusEl) statusEl.textContent = 'Sẵn sàng — nhấn nút tròn để Chụp & Lưu ngay';
  } catch (e) {
    closeQuickCam();
    showToast('Dùng camera mặc định', 'Không mở được khung camera trên web', false);
    const inp = document.getElementById('boxPhotoInput');
    if (inp) {
      inp.value = '';
      inp.onchange = () => handleBoxPhotoFiles(key, inp.files, scopeInfo);
      inp.click();
    }
  }
}

function toggleQuickCamTorch() {
  if (!_quickCamStream || !_quickCamCtx) return;
  const track = _quickCamStream.getVideoTracks()[0];
  if (!track || !track.applyConstraints) return;
  const next = !_quickCamCtx.torchOn;
  track.applyConstraints({ advanced: [{ torch: next }] }).then(() => {
    _quickCamCtx.torchOn = next;
    const btn = document.getElementById('quickCamTorchBtn');
    if (btn) {
      btn.classList.toggle('bg-amber-400', next);
      btn.classList.toggle('text-slate-900', next);
      btn.classList.toggle('text-amber-300', !next);
    }
  }).catch(() => {
    showToast('Flash', 'Camera không hỗ trợ bật đèn Flash', false);
  });
}

function captureQuickCamShot() {
  const video = document.getElementById('quickCamVideo');
  const flash = document.getElementById('quickCamFlash');
  const statusEl = document.getElementById('quickCamStatus');
  const cntBadge = document.getElementById('quickCamCountBadge');
  if (!video || !video.videoWidth || !_quickCamCtx) return;
  if (currentModalPhotos.length + 1 > 20) {
    showToast('Đã đạt giới hạn', 'Tối đa 20 ảnh cho mỗi Box', false);
    return;
  }

  // Flash visual feedback + haptic/beep
  if (flash) {
    flash.style.opacity = '0.85';
    setTimeout(() => { flash.style.opacity = '0'; }, 120);
  }
  try { if (typeof playBeep === 'function') playBeep(true); } catch (e) {}

  // Render frame straight to canvas & stamp watermark
  const ctxInfo = { ..._quickCamCtx };
  const maxW = 960;
  const scale = Math.min(1, maxW / video.videoWidth);
  const w = Math.round(video.videoWidth * scale);
  const h = Math.round(video.videoHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, 0, 0, w, h);

  // Clean compact watermark bottom-left
  const ts = formatStampNow();
  const lines = [
    `BOX: ${ctxInfo.boxName} | ${ctxInfo.label}`,
    `${ts} · ${currentUserEmail}`
  ];
  const fontSize = Math.max(12, Math.round(w * 0.022));
  ctx.font = `bold ${fontSize}px monospace`;
  const pad = Math.round(fontSize * 0.55);
  const boxW = Math.max(...lines.map(l => ctx.measureText(l).width)) + pad * 2;
  const lineH = Math.round(fontSize * 1.32);
  const boxH = lines.length * lineH + pad * 1.4;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.fillRect(10, h - boxH - 10, boxW, boxH);
  ctx.fillStyle = '#fde047';
  ctx.fillText(lines[0], 10 + pad, h - boxH - 10 + pad + fontSize * 0.75);
  ctx.fillStyle = '#ffffff';
  ctx.font = `${Math.round(fontSize * 0.92)}px monospace`;
  ctx.fillText(lines[1], 10 + pad, h - boxH - 10 + pad + lineH + fontSize * 0.72);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
  _quickCamCtx.count += 1;
  const shotNo = _quickCamCtx.count;
  if (cntBadge) cntBadge.textContent = `Đã chụp: ${shotNo}`;
  if (statusEl) statusEl.textContent = `Đang lưu ảnh #${shotNo} lên Cloud...`;

  // Push straight to Firestore in background without blocking next shot!
  (async () => {
    try {
      if (!fbDb || !currentUserEmail) throw new Error('Mất kết nối Cloud');
      const thumbDataUrl = await makeThumbFromDataUrl(dataUrl, 240, 0.52);
      const photoMeta = {
        thumbDataUrl: thumbDataUrl || dataUrl,
        hasFull: Boolean(thumbDataUrl),
        ...(thumbDataUrl ? {} : { dataUrl }),
        note: '',
        stampedAt: ts,
        scope: ctxInfo.scope,
        refIndex: ctxInfo.refIndex,
        refLabel: ctxInfo.refLabel,
        uploadedBy: currentUserEmail,
        uploadedAt: firebase.firestore.FieldValue.serverTimestamp()
      };
      const docRef = await fbDb.collection(CHECKS_COL).doc(ctxInfo.key).collection('photos').add(photoMeta);
      if (thumbDataUrl) {
        await fbDb.collection(CHECKS_COL).doc(ctxInfo.key).collection('photo_full').doc(docRef.id).set({
          dataUrl,
          uploadedBy: currentUserEmail,
          uploadedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      }
      await fbDb.collection(CHECKS_COL).doc(ctxInfo.key).set({
        photoCount: firebase.firestore.FieldValue.increment(1)
      }, { merge: true });
      if (currentOpenModalKey === ctxInfo.key) {
        currentModalPhotos = currentModalPhotos.concat([{ ...photoMeta, id: docRef.id, uploadedAt: new Date() }]);
        renderBoxPhotosGrid(ctxInfo.key);
        renderModalPartsAndExtras(ctxInfo.key);
      }
      if (_quickCamCtx && statusEl) {
        statusEl.textContent = `✅ Đã lưu ảnh #${shotNo} — chụp tiếp hoặc bấm Xong`;
      }
    } catch (e) {
      if (statusEl) statusEl.textContent = `⚠️ Lỗi lưu ảnh #${shotNo}: ${e.message || e}`;
      showToast('Lỗi lưu ảnh', e.message || String(e), false);
    }
  })();
}

function closeQuickCam() {
  const modal = document.getElementById('quickCamModal');
  const video = document.getElementById('quickCamVideo');
  if (_quickCamStream) {
    _quickCamStream.getTracks().forEach(t => t.stop());
    _quickCamStream = null;
  }
  if (video) video.srcObject = null;
  if (modal) modal.classList.add('hidden');
  _quickCamCtx = null;
}

let pendingStampState = null;

function formatStampNow() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function handleBoxPhotoFiles(key, fileList, scopeInfo = { scope: 'BOX', refIndex: -1, refLabel: '' }) {
  if (!fileList || fileList.length === 0) return;
  const scope = scopeInfo.scope || 'BOX';
  const refIndex = Number(scopeInfo.refIndex ?? -1);
  const refLabel = scopeInfo.refLabel || '';
  let remaining = 20 - currentModalPhotos.length;
  if (scope === 'ISSUE' || scope === 'EXTRA') {
    remaining = Math.min(remaining, 5 - getScopedPhotos(scope, refIndex).length);
  }
  if (remaining <= 0) {
    showToast('Giới hạn ảnh', scope === 'BOX' ? 'Tối đa 20 ảnh cho mỗi Box' : 'Tối đa 5 ảnh cho mục này', false);
    return;
  }
  const files = Array.from(fileList).slice(0, remaining);
  const c = RAW_CASES.find(x => getCaseKey(x) === key) || {};
  const boxLabel = c.box_name || key;
  const siteLabel = (c.label_code || c.station || '').trim();
  const annexTag = '';
  const scopeTag = scope === 'ISSUE'
    ? `[THIẾU/SAI${refLabel ? ': ' + refLabel : ''}]`
    : (scope === 'EXTRA' ? `[DƯ${refLabel ? ': ' + refLabel : ''}]` : '');
  const tagText = scopeTag;
  const who = (currentUserEmail || 'user').split('@')[0];
  const ts = formatStampNow();

  pendingStampState = {
    key,
    files,
    scope,
    refIndex,
    refLabel,
    boxLabel,
    siteLabel,
    annexTag,
    tagText,
    who,
    ts,
    note: '',
    scale: 0.5,
    xRatio: null,
    yRatio: null
  };

  // Tự động đóng dấu góc dưới trái cỡ 0.5x và đẩy thẳng lên Cloud (không mở bảng xác nhận)
  confirmAndUploadStampedPhotos(false);
  return;

  const previewImg = document.getElementById('stampPreviewImg');
  if (previewImg.dataset.objUrl) {
    try { URL.revokeObjectURL(previewImg.dataset.objUrl); } catch (e) {}
  }
  const setPreviewSrc = (objUrl) => {
    previewImg.dataset.objUrl = objUrl;
    previewImg.onload = () => {
      try { URL.revokeObjectURL(objUrl); } catch (e) {}
    };
    previewImg.src = objUrl;
  };
  // Tạo thumbnail nhẹ <= 900px để preview không tốn RAM ảnh gốc 12-48MP
  loadBitmapForCanvas(files[0]).then((loaded) => {
    try {
      const maxPrev = 900;
      let pw = loaded.w, ph = loaded.h;
      if (pw > maxPrev || ph > maxPrev) {
        if (pw >= ph) { ph = Math.round(ph * maxPrev / pw); pw = maxPrev; }
        else { pw = Math.round(pw * maxPrev / ph); ph = maxPrev; }
      }
      const cnv = document.createElement('canvas');
      cnv.width = pw; cnv.height = ph;
      const cctx = cnv.getContext('2d');
      if (cctx && typeof cnv.toBlob === 'function') {
        cctx.drawImage(loaded.src, 0, 0, pw, ph);
        cnv.toBlob((blob) => {
          cnv.width = 0; cnv.height = 0;
          if (!pendingStampState) return;
          setPreviewSrc(blob ? URL.createObjectURL(blob) : URL.createObjectURL(files[0]));
        }, 'image/jpeg', 0.72);
        return;
      }
      cnv.width = 0; cnv.height = 0;
    } catch (e) {} finally {
      loaded.cleanup();
    }
    if (pendingStampState) setPreviewSrc(URL.createObjectURL(files[0]));
  }).catch(() => {
    if (pendingStampState) setPreviewSrc(URL.createObjectURL(files[0]));
  });
  document.getElementById('stampNoteInput').value = '';
  document.getElementById('stampSizeRange').value = '1.0';
  document.getElementById('stampSizeVal').innerText = '1.0x';
  document.getElementById('stampModalSub').innerText = files.length > 1
    ? `Áp dụng cho ${files.length} ảnh · Kéo khung chữ để đổi vị trí`
    : 'Kéo khung chữ để đổi vị trí · mặc định góc dưới trái';
  document.getElementById('stampConfirmBtn').innerHTML = files.length > 1
    ? `<i class="fa-solid fa-cloud-arrow-up"></i><span>Áp dụng &amp; Tải ${files.length} ảnh</span>`
    : '<i class="fa-solid fa-cloud-arrow-up"></i><span>Lưu &amp; Tải lên</span>';
  resetStampPosition();
  updateStampPreviewText();
  initStampDrag();
  document.getElementById('photoStampModal').classList.remove('hidden');
}

function closePhotoStampModal() {
  const previewImg = document.getElementById('stampPreviewImg');
  if (previewImg) {
    if (previewImg.dataset.objUrl) {
      try { URL.revokeObjectURL(previewImg.dataset.objUrl); } catch (e) {}
      delete previewImg.dataset.objUrl;
    }
    previewImg.removeAttribute('src');
  }
  document.getElementById('photoStampModal').classList.add('hidden');
  pendingStampState = null;
}

function resetStampPosition() {
  const ov = document.getElementById('stampOverlay');
  if (!ov) return;
  ov.style.top = '';
  ov.style.right = '';
  ov.style.left = '2%';
  ov.style.bottom = '2%';
  if (pendingStampState) {
    pendingStampState.xRatio = null;
    pendingStampState.yRatio = null;
  }
}

function updateStampSize(val) {
  const s = Number(val || 1.0);
  if (pendingStampState) pendingStampState.scale = s;
  const valEl = document.getElementById('stampSizeVal');
  if (valEl) valEl.innerText = s.toFixed(1) + 'x';
  const ov = document.getElementById('stampOverlay');
  if (ov) ov.style.fontSize = Math.round(10 * s) + 'px';
}

function updateStampPreviewText() {
  if (!pendingStampState) return;
  const lt = document.getElementById('stampTagLine');
  const l1 = document.getElementById('stampLine1');
  const l2 = document.getElementById('stampLine2');
  const l3 = document.getElementById('stampLine3');
  const note = (document.getElementById('stampNoteInput').value || '').trim();
  if (lt) {
    lt.innerText = pendingStampState.tagText || '';
    lt.classList.toggle('hidden', !pendingStampState.tagText);
    lt.className = 'font-bold whitespace-normal break-words ' + (
      pendingStampState.scope === 'ISSUE' ? 'text-rose-300'
      : (pendingStampState.annexTag === 'NGOÀI ANNEX' || pendingStampState.scope === 'EXTRA' ? 'text-purple-300'
      : (pendingStampState.annexTag === 'CÓ GIAO DƯ ANNEX' ? 'text-amber-200' : 'text-emerald-300'))
    );
  }
  if (l1) l1.innerText = `BOX: ${pendingStampState.boxLabel}${pendingStampState.siteLabel ? ' · ' + pendingStampState.siteLabel : ''}`;
  if (l2) l2.innerText = `${pendingStampState.ts} · ${pendingStampState.who}`;
  if (l3) {
    if (note) {
      l3.innerText = `Note: ${note}`;
      l3.classList.remove('hidden');
    } else {
      l3.classList.add('hidden');
    }
  }
}

let _stampDragBound = false;
function initStampDrag() {
  if (_stampDragBound) return;
  const stage = document.getElementById('stampStage');
  const ov = document.getElementById('stampOverlay');
  if (!stage || !ov) return;
  _stampDragBound = true;
  let dragging = false, startX = 0, startY = 0, origLeft = 0, origTop = 0;
  let cachedSRect = null, cachedORect = null, rafId = 0;

  ov.addEventListener('pointerdown', (e) => {
    dragging = true;
    ov.setPointerCapture(e.pointerId);
    cachedSRect = stage.getBoundingClientRect();
    cachedORect = ov.getBoundingClientRect();
    origLeft = cachedORect.left - cachedSRect.left;
    origTop = cachedORect.top - cachedSRect.top;
    startX = e.clientX;
    startY = e.clientY;
    ov.style.bottom = '';
    ov.style.left = origLeft + 'px';
    ov.style.top = origTop + 'px';
  });

  ov.addEventListener('pointermove', (e) => {
    if (!dragging || !cachedSRect || !cachedORect) return;
    const cx = e.clientX, cy = e.clientY;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      if (!dragging) return;
      const maxLeft = Math.max(0, cachedSRect.width - cachedORect.width);
      const maxTop = Math.max(0, cachedSRect.height - cachedORect.height);
      const nextLeft = Math.min(maxLeft, Math.max(0, origLeft + (cx - startX)));
      const nextTop = Math.min(maxTop, Math.max(0, origTop + (cy - startY)));
      ov.style.left = nextLeft + 'px';
      ov.style.top = nextTop + 'px';
      if (pendingStampState && cachedSRect.width > 0 && cachedSRect.height > 0) {
        pendingStampState.xRatio = nextLeft / cachedSRect.width;
        pendingStampState.yRatio = nextTop / cachedSRect.height;
      }
    });
  });

  const endDrag = () => {
    dragging = false;
    cachedSRect = null;
    cachedORect = null;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  };
  ov.addEventListener('pointerup', endDrag);
  ov.addEventListener('pointercancel', endDrag);
}

async function loadBitmapForCanvas(file) {
  try {
    return await new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          try { URL.revokeObjectURL(url); } catch (e) {}
          reject(new Error('[Giải mã] Ảnh có kích thước 0px'));
          return;
        }
        resolve({
          src: img,
          w,
          h,
          cleanup: () => {
            try { img.removeAttribute('src'); } catch (e) {}
            try { URL.revokeObjectURL(url); } catch (e) {}
          }
        });
      };
      img.onerror = () => {
        try { URL.revokeObjectURL(url); } catch (e) {}
        reject(new Error('IMG_ERR'));
      };
      img.src = url;
    });
  } catch (err) {
    if (typeof createImageBitmap === 'function') {
      try {
        const bmp = await createImageBitmap(file);
        if (bmp && bmp.width > 0 && bmp.height > 0) {
          return { src: bmp, w: bmp.width, h: bmp.height, cleanup: () => { try { bmp.close(); } catch (e) {} } };
        }
      } catch (e) {}
    }
    throw new Error('[Giải mã] Không đọc được định dạng ảnh (nếu mở bằng Zalo/in-app browser hãy mở bằng Safari)');
  }
}

function canvasToJpegDataUrlSafe(canvas, q) {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob === 'function') {
      try {
        canvas.toBlob((blob) => {
          if (blob && blob.size > 200) {
            const fr = new FileReader();
            fr.onload = () => resolve(typeof fr.result === 'string' ? fr.result : '');
            fr.onerror = () => {
              try { resolve(canvas.toDataURL('image/jpeg', q)); } catch (e) { resolve(''); }
            };
            fr.readAsDataURL(blob);
            return;
          }
          try { resolve(canvas.toDataURL('image/jpeg', q)); } catch (e) { resolve(''); }
        }, 'image/jpeg', q);
        return;
      } catch (e) {}
    }
    try { resolve(canvas.toDataURL('image/jpeg', q)); } catch (e) { resolve(''); }
  });
}

function drawStampOnCanvas(ctx, w, h, stampCfg) {
  const tagColor = stampCfg.scope === 'ISSUE'
    ? '#fda4af'
    : (stampCfg.annexTag === 'NGOÀI ANNEX' || stampCfg.scope === 'EXTRA'
      ? '#d8b4fe'
      : (stampCfg.annexTag === 'CÓ GIAO DƯ ANNEX' ? '#fde68a' : '#6ee7b7'));
  const rawLines = [];
  if (stampCfg.tagText) rawLines.push({ text: stampCfg.tagText, color: tagColor, bold: true });
  rawLines.push({ text: `BOX: ${stampCfg.boxLabel}${stampCfg.siteLabel ? ' · ' + stampCfg.siteLabel : ''}`, color: '#fcd34d', bold: true });
  rawLines.push({ text: `${stampCfg.ts} · ${stampCfg.who}`, color: '#ffffff', bold: false });
  if (stampCfg.note) rawLines.push({ text: `Note: ${stampCfg.note}`, color: '#bae6fd', bold: false });

  const fontSize = Math.max(12, Math.round((Math.min(w, h) / 48) * (stampCfg.scale || 1.0)));
  const lineH = Math.round(fontSize * 1.32);
  const padX = Math.round(fontSize * 0.65);
  const padY = Math.round(fontSize * 0.45);
  const maxBoxW = Math.round(w * 0.78);
  const maxInnerW = Math.max(120, maxBoxW - padX * 2);

  ctx.textBaseline = 'top';
  const wrappedLines = [];
  let maxMeasuredW = 0;

  rawLines.forEach(l => {
    ctx.font = `${l.bold ? 'bold ' : ''}${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    const words = String(l.text || '').split(/(\s+)/);
    let cur = '';
    for (const part of words) {
      const test = cur + part;
      if (cur && ctx.measureText(test).width > maxInnerW) {
        const trimmed = cur.trimEnd();
        if (trimmed) {
          wrappedLines.push({ text: trimmed, color: l.color, bold: l.bold });
          maxMeasuredW = Math.max(maxMeasuredW, ctx.measureText(trimmed).width);
        }
        cur = part.trimStart();
      } else {
        cur = test;
      }
    }
    const rem = cur.trimEnd();
    if (rem) {
      if (ctx.measureText(rem).width > maxInnerW) {
        let chunk = '';
        for (const ch of rem) {
          if (chunk && ctx.measureText(chunk + ch).width > maxInnerW) {
            wrappedLines.push({ text: chunk, color: l.color, bold: l.bold });
            maxMeasuredW = Math.max(maxMeasuredW, ctx.measureText(chunk).width);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        if (chunk) {
          wrappedLines.push({ text: chunk, color: l.color, bold: l.bold });
          maxMeasuredW = Math.max(maxMeasuredW, ctx.measureText(chunk).width);
        }
      } else {
        wrappedLines.push({ text: rem, color: l.color, bold: l.bold });
        maxMeasuredW = Math.max(maxMeasuredW, ctx.measureText(rem).width);
      }
    }
  });

  const boxW = Math.min(maxBoxW, Math.round(maxMeasuredW + padX * 2));
  const boxH = Math.round(wrappedLines.length * lineH + padY * 2);
  let bx = Math.round(w * 0.02);
  let by = Math.round(h - boxH - h * 0.02);
  if (stampCfg.xRatio !== null && stampCfg.yRatio !== null) {
    bx = Math.min(Math.max(4, Math.round(stampCfg.xRatio * w)), Math.max(4, w - boxW - 4));
    by = Math.min(Math.max(4, Math.round(stampCfg.yRatio * h)), Math.max(4, h - boxH - 4));
  }

  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(bx, by, boxW, boxH, Math.round(fontSize * 0.45));
  else ctx.rect(bx, by, boxW, boxH);
  ctx.fill();

  wrappedLines.forEach((l, i) => {
    ctx.font = `${l.bold ? 'bold ' : ''}${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillStyle = l.color;
    ctx.fillText(l.text, bx + padX, by + padY + i * lineH);
  });
}

async function bakeWatermarkToJpegDataUrl(file, stampCfg, maxDim = 1024, quality = 0.76) {
  const loaded = await loadBitmapForCanvas(file);
  let baseCanvas = null;
  let baseW = loaded.w, baseH = loaded.h;
  try {
    if (baseW > maxDim || baseH > maxDim) {
      if (baseW >= baseH) { baseH = Math.round(baseH * maxDim / baseW); baseW = maxDim; }
      else { baseW = Math.round(baseW * maxDim / baseH); baseH = maxDim; }
    }
    baseCanvas = document.createElement('canvas');
    baseCanvas.width = baseW;
    baseCanvas.height = baseH;
    const bctx = baseCanvas.getContext('2d');
    if (!bctx) throw new Error('[Canvas] Không khởi tạo được context 2D');
    bctx.drawImage(loaded.src, 0, 0, baseW, baseH);
  } finally {
    // Giải phóng bitmap gốc 12-48MP ngay sau khi đã downscale về <=1024px
    loaded.cleanup();
  }

  try {
    let targetMax = Math.max(baseW, baseH);
    let lastErr = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      let w = baseW, h = baseH;
      if (w > targetMax || h > targetMax) {
        if (w >= h) { h = Math.round(h * targetMax / w); w = targetMax; }
        else { w = Math.round(w * targetMax / h); h = targetMax; }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        lastErr = '[Canvas] Không khởi tạo được context 2D';
        targetMax = Math.round(targetMax * 0.7);
        continue;
      }
      ctx.drawImage(baseCanvas, 0, 0, w, h);
      drawStampOnCanvas(ctx, w, h, stampCfg);

      let q = quality;
      let dataUrl = '';
      try {
        dataUrl = await canvasToJpegDataUrlSafe(canvas, q);
        while (dataUrl && dataUrl.startsWith('data:image/jpeg') && dataUrl.length > 560000 && q > 0.35) {
          q = Math.round((q - 0.15) * 100) / 100;
          dataUrl = await canvasToJpegDataUrlSafe(canvas, q);
        }
      } catch (e) {
        lastErr = '[Nén Canvas] ' + (e.message || String(e));
      }
      canvas.width = 0;
      canvas.height = 0;
      if (dataUrl && dataUrl.startsWith('data:image/jpeg') && dataUrl.length > 500 && dataUrl.length <= 650000) {
        return dataUrl;
      }
      if (!dataUrl || !dataUrl.startsWith('data:image/jpeg') || dataUrl.length <= 500) {
        lastErr = lastErr || `[Nén Canvas] Ảnh rỗng ở ${w}x${h} (head=${String(dataUrl).slice(0, 20)})`;
      } else {
        lastErr = `[Nén Canvas] Ảnh vẫn nặng (${Math.round(dataUrl.length / 1024)}KB ở ${w}x${h})`;
      }
      targetMax = Math.round(targetMax * 0.72);
    }
    throw new Error(lastErr || '[Nén Canvas] Không thể nén ảnh xuống dưới giới hạn');
  } finally {
    if (baseCanvas) { baseCanvas.width = 0; baseCanvas.height = 0; }
  }
}

async function makeThumbFromDataUrl(dataUrl, maxDim = 240, quality = 0.52) {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return '';
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (!w || !h) { resolve(''); return; }
        if (w > maxDim || h > maxDim) {
          if (w >= h) { h = Math.round(h * maxDim / w); w = maxDim; }
          else { w = Math.round(w * maxDim / h); h = maxDim; }
        }
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        if (!ctx) { resolve(''); return; }
        ctx.drawImage(img, 0, 0, w, h);
        const out = c.toDataURL('image/jpeg', quality);
        c.width = 0; c.height = 0;
        resolve(out && out.startsWith('data:image/jpeg') ? out : '');
      } catch (e) {
        resolve('');
      }
    };
    img.onerror = () => resolve('');
    img.src = dataUrl;
  });
}

async function confirmAndUploadStampedPhotos(captureMore = false) {
  if (!pendingStampState) return;
  const st = { ...pendingStampState, note: (document.getElementById('stampNoteInput').value || '').trim() };
  closePhotoStampModal();
  const { key, files } = st;

  // Nếu bấm "Lưu & Chụp thêm": mở lại camera ngay để không phải chờ upload xong!
  if (captureMore) {
    setTimeout(() => {
      try { triggerBoxPhotoUpload(key, true, st.scope || 'BOX', Number(st.refIndex ?? -1), st.refLabel || ''); } catch (e) {}
    }, 120);
  }

  // Upload nền song song: nén ảnh gốc 960px (lưu photo_full) + tạo thumbnail 240px (lưu photos) để mở box siêu nhẹ!
  showToast('Đang tải ảnh nền...', `Đang lưu ${files.length} ảnh lên Cloud`, true);
  try {
    if (!fbDb || !currentUserEmail) {
      throw new Error('Mất kết nối Cloud hoặc hết phiên đăng nhập, vui lòng tải lại trang');
    }
    const boxRef = fbDb.collection(CHECKS_COL).doc(key);
    const photosCol = boxRef.collection('photos');
    const fullCol = boxRef.collection('photo_full');
    const uploadedItems = await Promise.all(files.map(async (f) => {
      const dataUrl = await bakeWatermarkToJpegDataUrl(f, st, 960, 0.72);
      const thumbDataUrl = await makeThumbFromDataUrl(dataUrl, 240, 0.52);
      const photoMeta = {
        thumbDataUrl: thumbDataUrl || dataUrl,
        hasFull: Boolean(thumbDataUrl),
        ...(thumbDataUrl ? {} : { dataUrl }),
        note: st.note || '',
        stampedAt: st.ts,
        scope: st.scope || 'BOX',
        refIndex: Number(st.refIndex ?? -1),
        refLabel: st.refLabel || '',
        uploadedBy: currentUserEmail,
        uploadedAt: firebase.firestore.FieldValue.serverTimestamp()
      };
      const docRef = await photosCol.add(photoMeta);
      if (thumbDataUrl) {
        await fullCol.doc(docRef.id).set({
          dataUrl,
          uploadedBy: currentUserEmail,
          uploadedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      }
      return { ...photoMeta, id: docRef.id, uploadedAt: new Date() };
    }));
    const metaPatch = {
      photoCount: firebase.firestore.FieldValue.increment(uploadedItems.length)
    };
    if (currentOpenModalKey === key && isBoxEditableByMe(key)) {
      metaPatch.editingBy = currentUserEmail;
      metaPatch.editingAt = firebase.firestore.FieldValue.serverTimestamp();
    }
    await boxRef.set(metaPatch, { merge: true });
    showToast('Đã lưu ảnh lên Cloud', `${files.length} ảnh đã đồng bộ`, true);
    if (currentOpenModalKey === key) {
      currentModalPhotos = currentModalPhotos.concat(uploadedItems);
      renderBoxPhotosGrid(key);
      renderModalPartsAndExtras(key);
    }
    if (checkState[key] && checkState[key].status !== 'MISSING') {
      syncBoxToGoogleSheet(key, false, null);
    }
  } catch (e) {
    const errMsg = (e && (e.code || e.message)) ? `${e.code ? '[' + e.code + '] ' : ''}${e.message || e}` : String(e);
    showToast('Lỗi lưu ảnh', errMsg, false);
  }
}

async function deleteBoxPhoto(key, photoId) {
  const targetPhoto = currentModalPhotos.find(x => x.id === photoId);
  const canDelete = isBoxEditableByMe(key) || (canAddPhotoToBox(key) && targetPhoto && targetPhoto.uploadedBy === currentUserEmail);
  if (!canDelete) return;
  try {
    const boxRef = fbDb.collection(CHECKS_COL).doc(key);
    await boxRef.collection('photos').doc(photoId).delete();
    try { await boxRef.collection('photo_full').doc(photoId).delete(); } catch (e) {}
    currentModalPhotos = currentModalPhotos.filter(x => x.id !== photoId);
    await boxRef.set({
      photoCount: firebase.firestore.FieldValue.increment(-1)
    }, { merge: true });
    renderBoxPhotosGrid(key);
    renderModalPartsAndExtras(key);
    showToast('Đã xóa ảnh', key, true);
  } catch (e) {
    showToast('Lỗi xóa ảnh', e.message, false);
  }
}

