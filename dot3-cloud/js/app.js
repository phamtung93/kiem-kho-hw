// Core App State, Locks, Filtering, Case List & Detail Modal
function initStorage() {
  // 1. Thử đọc từ localStorage
  let loaded = false;
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      checkState = JSON.parse(saved);
      loaded = true;
    } catch (e) {
      console.error('Lỗi parse localStorage:', e);
    }
  }

  // 2. Dự phòng: Nếu localStorage bị iOS dọn dẹp, thử đọc từ sessionStorage
  if (!loaded || Object.keys(checkState).length === 0) {
    const sessionSaved = sessionStorage.getItem(SESSION_KEY);
    if (sessionSaved) {
      try {
        checkState = JSON.parse(sessionSaved);
        localStorage.setItem(STORAGE_KEY, sessionSaved);
        loaded = true;
      } catch(e) {}
    }
  }

  // 3. Dự phòng 2: Backup key
  if (!loaded || Object.keys(checkState).length === 0) {
    const backupSaved = localStorage.getItem(STORAGE_BACKUP_KEY);
    if (backupSaved) {
      try {
        checkState = JSON.parse(backupSaved);
        localStorage.setItem(STORAGE_KEY, backupSaved);
      } catch(e) {}
    }
  }

  updateUndoRedoButtons();
}

function saveState(actionDescription = '') {
  try {
    const serialized = JSON.stringify(checkState);
    // Lưu đồng thời 3 vị trí để tuyệt đối không mất dữ liệu trên Safari iOS
    localStorage.setItem(STORAGE_KEY, serialized);
    sessionStorage.setItem(SESSION_KEY, serialized);
    if (Object.keys(checkState).length > 0) {
      localStorage.setItem(STORAGE_BACKUP_KEY, serialized);
    } else {
      localStorage.removeItem(STORAGE_BACKUP_KEY);
    }
  } catch (e) {
    console.error('Lỗi saveState:', e);
  }
  updateStats();

  if (actionDescription && !isApplyingHistory) {
    showFloatingUndo(actionDescription);
  }
}

function pushHistory(key, prevState, nextState, actionDesc = '') {
  if (isApplyingHistory) return;
  undoStack.push({
    key: key,
    prev: prevState ? JSON.parse(JSON.stringify(prevState)) : null,
    next: nextState ? JSON.parse(JSON.stringify(nextState)) : null,
    desc: actionDesc
  });
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack = []; // Clear redo stack on new action
  updateUndoRedoButtons();
}

function undo() {
  if (undoStack.length === 0) return;
  const action = undoStack.pop();
  redoStack.push(action);

  isApplyingHistory = true;
  if (action.prev) {
    checkState[action.key] = JSON.parse(JSON.stringify(action.prev));
  } else {
    delete checkState[action.key];
  }
  saveState();
  renderCases();
  isApplyingHistory = false;

  updateUndoRedoButtons();
  playBeep(true);
  showToast('Đã Hoàn Tác (Undo)', action.desc || 'Đã trở về trạng thái trước đó', true);
  hideFloatingUndo();
}

function redo() {
  if (redoStack.length === 0) return;
  const action = redoStack.pop();
  undoStack.push(action);

  isApplyingHistory = true;
  if (action.next) {
    checkState[action.key] = JSON.parse(JSON.stringify(action.next));
  } else {
    delete checkState[action.key];
  }
  saveState();
  renderCases();
  isApplyingHistory = false;

  updateUndoRedoButtons();
  playBeep(true);
  showToast('Đã Làm Lại (Redo)', action.desc || 'Đã khôi phục thao tác', true);
}

function updateUndoRedoButtons() {
  const btnUndo = document.getElementById('btnUndo');
  const btnRedo = document.getElementById('btnRedo');
  if (btnUndo) {
    btnUndo.disabled = undoStack.length === 0;
  }
  if (btnRedo) {
    btnRedo.disabled = redoStack.length === 0;
  }
}

function showFloatingUndo(text) {
  const bar = document.getElementById('floatingUndoBar');
  const textEl = document.getElementById('floatingActionText');
  if (!bar || !textEl) return;

  textEl.innerText = text;
  bar.classList.remove('translate-y-24', 'opacity-0', 'pointer-events-none');
  bar.classList.add('translate-y-0', 'opacity-100', 'pointer-events-auto');

  if (floatingBarTimeout) clearTimeout(floatingBarTimeout);
  floatingBarTimeout = setTimeout(hideFloatingUndo, 4000);
}

function hideFloatingUndo() {
  const bar = document.getElementById('floatingUndoBar');
  if (!bar) return;
  bar.classList.remove('translate-y-0', 'opacity-100', 'pointer-events-auto');
  bar.classList.add('translate-y-24', 'opacity-0', 'pointer-events-none');
}

function openResetModal() {
  const wrap = document.getElementById('resetCloudWrap');
  const chk = document.getElementById('resetCloudCheckbox');
  if (wrap) wrap.classList.toggle('hidden', currentUserRole !== 'admin');
  if (chk) chk.checked = false;
  document.getElementById('resetModal').classList.remove('hidden');
}

function closeResetModal() {
  document.getElementById('resetModal').classList.add('hidden');
}

async function confirmResetChecklist() {
  const clearCloud = document.getElementById('resetCloudCheckbox') && document.getElementById('resetCloudCheckbox').checked;
  if (clearCloud) {
    if (currentUserRole !== 'admin') {
      showToast('Không đủ quyền', 'Chỉ Admin mới được xóa dữ liệu Cloud', false);
      return;
    }
    closeResetModal();
    setGlobalBusy(true, 'Đang xóa dữ liệu test trên Cloud...');
    try {
      if (fbDb) {
        const snap = await fbDb.collection('dot2_checks').get();
        let done = 0;
        for (const doc of snap.docs) {
          // Chỉ xóa dữ liệu kiểm kê Đợt 3 (prefix D3__), tuyệt đối giữ nguyên Đợt 2!
          if (!doc.id.startsWith(DOT3_DOC_PREFIX)) continue;
          const pSnap = await doc.ref.collection('photos').get();
          if (!pSnap.empty) {
            const pBatch = fbDb.batch();
            pSnap.docs.forEach(pd => pBatch.delete(pd.ref));
            await pBatch.commit();
          }
          await doc.ref.delete();
          done++;
          if (done % 10 === 0) setGlobalBusy(true, `Đang xóa Cloud (${done}/${snap.size})...`);
        }
      }
      const webhookUrl = (window.googleSheetWebhookUrl || '').trim();
      if (webhookUrl) {
        try {
          await fetch(webhookUrl, {
            method: 'POST',
            mode: 'no-cors',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ secret: window.googleSheetSecret || '', action: 'clear_all' })
          });
        } catch (e) {}
      }
    } catch (e) {
      showToast('Lỗi xóa Cloud', e.message || String(e), false);
      setGlobalBusy(false);
      return;
    } finally {
      setGlobalBusy(false);
    }
  }

  undoStack = [];
  redoStack = [];
  checkState = {};
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(STORAGE_BACKUP_KEY);
    sessionStorage.removeItem(SESSION_KEY);
  } catch (e) {}
  saveState();
  renderCases();
  updateStats();
  closeResetModal();
  updateUndoRedoButtons();
  showToast('Đã Đặt Lại', clearCloud ? 'Đã xóa sạch dữ liệu Local + Cloud + Ảnh!' : 'Toàn bộ danh sách trên máy đã đưa về Chưa Kiểm', true);
}

function init() {
  try {
    initStorage();
  } catch (e) {
    console.error('Lỗi initStorage:', e);
  }
  populateSiteFilter();
  renderCases();
  updateStats();
  setupHardwareBarcodeScanner();
}

function getCaseKey(c) {
  if (c && c._caseKey) return c._caseKey;
  return c.category + '__' + c.case_no;
}

let pendingConfirm = null;

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function canModifyBox(cur, targetStatus) {
  if (currentUserRole === 'viewer') {
    showToast('Chỉ xem (Viewer)', 'Tài khoản của bạn không có quyền thao tác check', false);
    return false;
  }
  const activeEditor = getActiveEditor(cur);
  if (activeEditor && activeEditor !== currentUserEmail && currentUserRole !== 'admin') {
    showToast('Đang có người thao tác', `Box đang được ${activeEditor} giữ lượt chỉnh sửa!`, false);
    return false;
  }
  if (cur && cur.locked && cur.status !== 'MISSING' && currentUserRole !== 'admin' && cur.checkedBy && cur.checkedBy !== currentUserEmail) {
    showToast('Box đã bị khóa Mutex', `Đã được ${cur.checkedBy} check lúc ${cur.checkedAtText || ''}`, false);
    return false;
  }
  if (targetStatus === 'MISSING' && currentUserRole !== 'admin' && cur && cur.checkedBy && cur.checkedBy !== currentUserEmail) {
    showToast('Cần quyền Admin', 'Chỉ Admin mới được mở khóa box người khác đã check', false);
    return false;
  }
  return true;
}

async function acquireEditLock(key) {
  if (!fbDb || !currentUserEmail || currentUserRole === 'viewer') return { ok: false, editor: '' };
  const docRef = fbDb.collection('dot2_checks').doc(key);
  try {
    let holder = '';
    await fbDb.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      const d = snap.exists ? (snap.data() || {}) : {};
      const editMs = (d.editingAt && typeof d.editingAt.toMillis === 'function') ? d.editingAt.toMillis() : 0;
      const existingEditor = (d.editingBy || '').toLowerCase();
      if (existingEditor && existingEditor !== currentUserEmail && (Date.now() - editMs) < EDIT_LOCK_TTL_MS) {
        holder = existingEditor;
        return;
      }
      tx.set(docRef, {
        editingBy: currentUserEmail,
        editingAt: firebase.firestore.FieldValue.serverTimestamp()
      }, { merge: true });
      holder = currentUserEmail;
    });
    return { ok: holder === currentUserEmail, editor: holder };
  } catch (e) {
    console.warn('acquireEditLock failed:', e);
    return { ok: false, editor: '' };
  }
}

async function releaseEditLock(key, force = false) {
  if (!fbDb || !key || !currentUserEmail) return;
  const docRef = fbDb.collection('dot2_checks').doc(key);
  try {
    await fbDb.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) return;
      const d = snap.data() || {};
      const existingEditor = (d.editingBy || '').toLowerCase();
      if (force || existingEditor === currentUserEmail) {
        tx.set(docRef, { editingBy: '', editingAt: null }, { merge: true });
      }
    });
  } catch (e) {
    console.warn('releaseEditLock failed:', e);
  }
}

async function forceReleaseEditLock(key) {
  if (currentUserRole !== 'admin') return;
  await releaseEditLock(key, true);
  await acquireEditLock(key);
  showToast('Đã chiếm quyền (Admin)', `Bạn đang giữ lượt thao tác Box ${key}`, true);
  showModal(key);
}

window.addEventListener('pagehide', () => {
  if (currentOpenModalKey) {
    releaseEditLock(currentOpenModalKey);
  }
});

async function runMutexStatusTransaction(key, targetStatus, customNote = undefined) {
  const cur = checkState[key] || { status: 'MISSING', note: '' };
  if (!canModifyBox(cur, targetStatus)) return;
  const docRef = fbDb.collection('dot2_checks').doc(key);
  setGlobalBusy(true, targetStatus === 'MISSING' ? 'Đang mở khóa Box...' : 'Đang đồng bộ Cloud...');
  try {
    await fbDb.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      const existing = snap.exists ? snap.data() : null;
      if (existing) {
        const editMs = (existing.editingAt && typeof existing.editingAt.toMillis === 'function') ? existing.editingAt.toMillis() : 0;
        const ed = (existing.editingBy || '').toLowerCase();
        if (ed && ed !== currentUserEmail && (Date.now() - editMs) < EDIT_LOCK_TTL_MS && currentUserRole !== 'admin') {
          throw new Error(`EDITING_BY:${ed}`);
        }
      }
      if (existing && existing.locked && existing.status !== 'MISSING') {
        if (currentUserRole !== 'admin' && existing.checkedBy && existing.checkedBy !== currentUserEmail) {
          throw new Error(`LOCKED_BY:${existing.checkedBy}`);
        }
        if (targetStatus === 'OK' && existing.status === 'OK' && customNote === undefined) {
          throw new Error(`LOCKED_BY:${existing.checkedBy || 'người khác'}`);
        }
      }
      const nextNote = customNote !== undefined ? customNote : (existing?.note || cur.note || '');
      if (targetStatus === 'MISSING') {
        tx.set(docRef, {
          status: 'MISSING',
          note: '',
          checkedBy: '',
          checkedAt: firebase.firestore.FieldValue.serverTimestamp(),
          locked: false
        }, { merge: true });
      } else {
        tx.set(docRef, {
          status: targetStatus,
          note: nextNote,
          checkedBy: currentUserEmail,
          checkedAt: firebase.firestore.FieldValue.serverTimestamp(),
          locked: true
        }, { merge: true });
      }
    });
    showToast(targetStatus === 'MISSING' ? 'Đã mở khóa Box' : 'Đã đồng bộ & khóa Mutex', `${key} · ${currentUserEmail}`, true);
    // Đồng bộ real-time lên Google Sheet nếu là lô POWER
    syncBoxToGoogleSheet(key, targetStatus !== 'MISSING');
    const itemModal = document.getElementById('itemModal');
    if (itemModal && !itemModal.classList.contains('hidden')) {
      if (targetStatus === 'MISSING') {
        showModal(key);
      } else {
        closeModal();
      }
    }
  } catch (err) {
    const msg = String(err.message || err);
    if (msg.startsWith('EDITING_BY:')) {
      const who = msg.replace('EDITING_BY:', '');
      playBeep(false);
      showToast('Đang có người thao tác', `Box ${key} đang được ${who} giữ lượt chỉnh sửa!`, false);
    } else if (msg.startsWith('LOCKED_BY:')) {
      const who = msg.replace('LOCKED_BY:', '');
      playBeep(false);
      showToast('Trùng thao tác (Mutex)', `Box ${key} vừa được ${who} khóa trước đó!`, false);
    } else {
      showToast('Lỗi ghi Cloud', msg, false);
    }
  } finally {
    setGlobalBusy(false);
  }
}

function requestStatusChange(key, targetStatus) {
  const c = RAW_CASES.find(x => getCaseKey(x) === key);
  if (!c) return;
  const curState = checkState[key] || { status: 'MISSING', note: '' };

  // Nếu đã ở trạng thái Đã check mà bấm lại Đã check thì không mở confirm tránh lưu đè
  if (targetStatus === 'OK' && curState.status === 'OK') return;

  pendingConfirm = { key, targetStatus };

  const header = document.getElementById('confirmHeader');
  const icon = document.getElementById('confirmIcon');
  const title = document.getElementById('confirmTitle');
  const subtitle = document.getElementById('confirmSubtitle');
  const submitBtn = document.getElementById('confirmSubmitBtn');
  const noteSection = document.getElementById('confirmNoteSection');
  const noteLabel = document.getElementById('confirmNoteLabel');
  const noteInput = document.getElementById('confirmNoteInput');
  const chips = document.getElementById('confirmQuickChips');
  const resetWarn = document.getElementById('confirmResetWarning');

  document.getElementById('confirmCaseNo').innerText = `CASE #${c.case_no}`;
  document.getElementById('confirmBoxName').innerText = c.box_name || 'N/A';
  document.getElementById('confirmSite').innerText = `📍 ${parseCaseSite(c.note, c).station + ' — ' + parseCaseSite(c.note, c).site}`;
  document.getElementById('confirmItemsSummary').innerText = `Gồm ${c.items.length} dòng thiết bị | GW: ${c.gw} kg`;

  noteInput.value = curState.note || '';

  if (targetStatus === 'OK') {
    header.className = 'p-3.5 bg-emerald-600 text-white flex items-center justify-between';
    icon.innerHTML = '<i class="fa-solid fa-check"></i>';
    title.innerText = 'Xác nhận Đã check';
    subtitle.innerText = 'Lưu trạng thái đã kiểm kê kiện hàng này';
    submitBtn.className = 'px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow';
    submitBtn.innerText = 'Xác nhận Đã check';
    noteSection.classList.remove('hidden');
    noteLabel.innerText = 'Ghi chú kiểm kê (tùy chọn):';
    noteInput.placeholder = 'Ví dụ: Đủ seal, vị trí kho A1, người kiểm...';
    chips.classList.add('hidden');
    resetWarn.classList.add('hidden');
  } else if (targetStatus === 'ISSUE') {
    header.className = 'p-3.5 bg-amber-500 text-white flex items-center justify-between';
    icon.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i>';
    title.innerText = 'Xác nhận Ghi nhận lỗi';
    subtitle.innerText = 'Mô tả tình trạng bất thường / thiếu hàng trước khi lưu';
    submitBtn.className = 'px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold transition shadow';
    submitBtn.innerText = 'Lưu Ghi nhận lỗi';
    noteSection.classList.remove('hidden');
    noteLabel.innerText = 'Mô tả lỗi / thiếu hàng:';
    noteInput.placeholder = 'Nhập tình trạng lỗi (rách seal, móp thùng, thiếu phụ kiện...)';
    chips.classList.remove('hidden');
    resetWarn.classList.add('hidden');
  } else {
    header.className = 'p-3.5 bg-rose-600 text-white flex items-center justify-between';
    icon.innerHTML = '<i class="fa-solid fa-rotate-left"></i>';
    title.innerText = 'Đặt lại Chưa kiểm';
    subtitle.innerText = 'Xác nhận chuyển kiện về trạng thái ban đầu';
    submitBtn.className = 'px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition shadow';
    submitBtn.innerText = 'Xác nhận Đặt lại';
    noteSection.classList.add('hidden');
    chips.classList.add('hidden');
    resetWarn.classList.remove('hidden');
  }

  document.getElementById('statusConfirmModal').classList.remove('hidden');
}

function appendConfirmChip(text) {
  const inp = document.getElementById('confirmNoteInput');
  if (!inp) return;
  const cur = inp.value.trim();
  if (!cur) inp.value = text;
  else if (!cur.includes(text)) inp.value = cur + ', ' + text;
  inp.focus();
}

function closeConfirmModal() {
  pendingConfirm = null;
  document.getElementById('statusConfirmModal').classList.add('hidden');
}

function submitConfirmedStatus() {
  if (!pendingConfirm) return;
  const { key, targetStatus } = pendingConfirm;
  const noteVal = targetStatus === 'MISSING' ? '' : (document.getElementById('confirmNoteInput').value || '').trim();
  closeConfirmModal();
  setCaseStatus(key, targetStatus, noteVal);
}

function setCaseStatus(key, status, noteVal) {
  runMutexStatusTransaction(key, status, noteVal);
}

function setCaseNote(key, val) {
  const cur = checkState[key] || { status: 'ISSUE', note: '' };
  runMutexStatusTransaction(key, cur.status || 'ISSUE', val);
}


let activeSiteFilter = 'ALL';

// Chuẩn hóa tên Trạm / Site (gộp hậu tố XLS_BOX_ACTUALS và lỗi chính tả THU DAU MOI -> THU DAU MOT)
function normalizeSiteName(raw) {
  let s = String(raw || '').trim();
  if (!s) return 'HCM';
  s = s.replace(/（/g, '(').replace(/）/g, ')').replace(/\s+/g, ' ').trim();
  s = s.replace(/_\d+_\s*Embedded Power.*$/i, '')
       .replace(/_(?:Lithium Battery Accessories|MTS9600B|TP48600B).*$/i, '')
       .trim();
  s = s.replace(/\s*\(\s*/g, ' (').replace(/\s+/g, ' ').trim();
  if (/^TTCMKV THU DAU MOI$/i.test(s)) s = 'TTCMKV THU DAU MOT';
  if (/^DÙNG CHUNG\b|^Vật tư dùng chung$/i.test(s)) return 'Vật tư dùng chung';
  if (/^Chưa rõ Site/i.test(s)) return 'Chưa rõ Site (Giữ kho HCM)';
  return s;
}

// Hàm bóc tách thông tin trạm (ưu tiên theo map phụ lục BBNT) và site gốc từ Note
function parseCaseSite(note, caseObj = null) {
  const raw = (caseObj && caseObj.station && String(caseObj.station).trim())
    ? caseObj.station
    : (note || 'HCM');
  const st = normalizeSiteName(raw);
  return { station: st, site: st };
}

function getXlsBoxActual(boxName) {
  if (!boxName || typeof XLS_BOX_ACTUALS === 'undefined') return null;
  const b = String(boxName).trim();
  const raw = XLS_BOX_ACTUALS[b];
  if (!raw || !Array.isArray(raw.items)) return null;
  const totalQty = raw.items.reduce((acc, it) => acc + Number(it.q || 0), 0);
  const uoms = [...new Set(raw.items.map(it => it.u).filter(Boolean))];
  const uomTxt = uoms.length === 1 ? uoms[0] : 'món';
  const summary = raw.items.length === 1
    ? `${raw.items[0].q} ${raw.items[0].u || ''} (${raw.items[0].m})`
    : `${totalQty} ${uomTxt} · ${raw.items.length} mã`;
  return { pl: raw.pl, caseNo: raw.c, items: raw.items, totalQty, summary };
}

function cleanBoxLabel(rawLabel) {
  let s = String(rawLabel || '').trim();
  if (!s) return 'Chưa gắn nhãn';
  s = s.replace(/^TTCMKV?\s*[-–:]?\s*/i, '').trim();
  return s || String(rawLabel || '').trim();
}

function getSharedLocations(c) {
  const locs = [];
  const addLoc = (val) => {
    const s = String(val || '').replace(/^TTCMKV?\s*[-–:]?\s*/i, '').trim();
    if (!s || /dùng chung|chung 2 trạm|chưa rõ/i.test(s)) return;
    if (!locs.includes(s)) locs.push(s);
  };
  if (Array.isArray(c.bbnt_refs)) {
    c.bbnt_refs.forEach(r => {
      addLoc(r.site);
      addLoc(r.station);
    });
  }
  if (c.note) {
    String(c.note).split(/[,;|/]+/).forEach(part => addLoc(part));
  }
  if (c.bbnt_note) {
    String(c.bbnt_note).split(/[,;|/]+/).forEach(part => addLoc(part));
  }
  return locs;
}

function getBoxSummaryMeta(c) {
  if (c && c._cachedMeta) return c._cachedMeta;
  const sInfo = parseCaseSite(c.note, c);
  const rawLbl = (c.label_code || '').trim();
  let lbl = rawLbl || cleanBoxLabel(rawLbl);
  if (c.category === 'POWER' && !/-DOT3$/i.test(lbl)) {
    const rawSite = String(sInfo.station || '').trim();
    let siteSlot = '';
    if (c.is_shared || /vật tư dùng chung|dùng chung/i.test(rawSite)) {
      siteSlot = 'Dùng chung';
    } else if (!rawSite || /chưa rõ|không rõ/i.test(rawSite)) {
      siteSlot = 'Không rõ';
    } else {
      siteSlot = cleanBoxLabel(rawSite).replace(/\s*-\s*PW\b.*$/i, '').trim() || 'Không rõ';
    }
    let sysSlot = '';
    if (c.pw_sublot === 'DWDM' || c.pw_sublot === 'IP' || c.pw_sublot === 'DWDM+IP') {
      sysSlot = c.pw_sublot;
    } else if (/\bDWDM\+IP\b/i.test(rawLbl)) {
      sysSlot = 'DWDM+IP';
    } else if (/\bDWDM\b/i.test(rawLbl)) {
      sysSlot = 'DWDM';
    } else if (/\bIP\b/i.test(rawLbl)) {
      sysSlot = 'IP';
    }
    lbl = `${siteSlot} - PW - ${sysSlot} - Đợt 2`;
  }

  // Xác định hệ thống (IP / DWDM / Nguồn của IP / Nguồn của DWDM) & Đợt
  let sysLabel = 'Thiết bị';
  if (c.category === 'POWER') {
    if (c.pw_sublot === 'DWDM') sysLabel = 'Nguồn (PW-DWDM)';
    else if (c.pw_sublot === 'IP') sysLabel = 'Nguồn (PW-IP)';
    else if (c.pw_sublot === 'DWDM+IP') sysLabel = 'Nguồn (PW-DWDM+IP)';
    else sysLabel = 'Nguồn (PW)';
  } else if (c.category === 'IP') {
    sysLabel = 'Thiết bị IP';
  } else if (c.category === 'WDM') {
    sysLabel = 'Thiết bị DWDM';
  }

  const dotLabel = 'Đợt 3 (15DEC)';

  // Đối chiếu PL BBNT trên giấy in
  const bbntFile = c.bbnt_file || 'PL BBNT Đợt 2';
  const bbntSheet = c.bbnt_sheet || c.station || 'HCM';
  const bbntMuc = c.bbnt_muc || '';
  const isShared = String(c.case_no || '').toLowerCase().includes('chung')
    || rawLbl.toLowerCase().includes('dùng chung')
    || String(sInfo.station || '').toLowerCase().includes('chung');
  const sharedLocations = isShared ? getSharedLocations(c) : [];
  const sharedLocationsText = sharedLocations.join(', ');
  const annexStatus = bbntFile;
  const annexCls = isShared
    ? 'bg-amber-50 text-amber-900 border-amber-300'
    : 'bg-emerald-50 text-emerald-800 border-emerald-200';
  const annexIcon = isShared
    ? 'fa-boxes-packing text-amber-600'
    : 'fa-file-lines text-emerald-600';

  const metaRes = {
    station: sInfo.station,
    site: sInfo.site,
    sysLabel,
    dotLabel,
    labelCode: lbl,
    isShared,
    sharedLocations,
    sharedLocationsText,
    bbntFile,
    bbntSheet,
    bbntMuc,
    annexStatus,
    annexCls,
    annexIcon,
    annexText: `Sheet: ${bbntSheet}${bbntMuc ? ' · ' + bbntMuc : ''}`
  };
  if (c) c._cachedMeta = metaRes;
  return metaRes;
}

function filterByStationQuick(stName) {
  if (!stName) return;
  const val = 'STATION:' + stName;
  activeSiteFilter = (activeSiteFilter === val) ? 'ALL' : val;
  syncSiteFilterUI(activeSiteFilter);
  renderCases();
  showToast(activeSiteFilter === 'ALL' ? 'Xem tất cả Trạm' : 'Đang lọc theo Trạm', activeSiteFilter === 'ALL' ? 'Hiển thị toàn bộ 587 kiện' : stName, true);
}

// Hàm phân loại thiết bị chi tiết (nguồn, pin, cabinet, module quang, card...)
function classifyDeviceItem(desc, model) {
  const d = ((desc || '') + ' ' + (model || '')).toLowerCase();
  if (d.includes('battery') || d.includes('2v 1000ah') || d.includes('shuangdeng') || d.includes('ắc quy') || d.includes('pin')) {
    return { name: 'Ắc quy / Pin', badgeClass: 'bg-amber-100 text-amber-800 border-amber-300', icon: 'fa-car-battery' };
  }
  if (d.includes('rectifier') || d.includes('r48') || d.includes('pm4000w') || d.includes('pdc-') || d.includes('power supply') || d.includes('chassis dc') || d.includes('etp48') || d.includes('embedded power') || d.includes('nguồn') || d.includes('indoor power') || d.includes('aiu03') || d.includes('acdb') || d.includes('distribution unit')) {
    return { name: 'Bộ nguồn / Rectifier', badgeClass: 'bg-teal-100 text-teal-800 border-teal-300', icon: 'fa-bolt' };
  }
  if (d.includes('cabinet') || d.includes('tủ rack') || d.includes('tủ nguồn') || d.includes('mts960') || d.includes('assembly cabinet') || d.includes('rack') || d.includes('subrack')) {
    return { name: 'Tủ Cabinet / Rack', badgeClass: 'bg-purple-100 text-purple-800 border-purple-300', icon: 'fa-server' };
  }
  if (d.includes('transceiver') || d.includes('qsfp') || d.includes('sfp') || d.includes('optical') || d.includes('quang') || d.includes('patch cord') || d.includes('lc/upc') || d.includes('smf') || d.includes('cfp2') || d.includes('coherent')) {
    return { name: 'Module quang / Dây nhảy', badgeClass: 'bg-cyan-100 text-cyan-800 border-cyan-300', icon: 'fa-network-wired' };
  }
  if (d.includes('switch fabric') || d.includes('sfui') || d.includes('line processing') || d.includes('lpuf') || d.includes('main processing') || d.includes('mpua') || d.includes('threat protection') || d.includes('tpu') || d.includes('board') || d.includes('card') || d.includes('multiplex') || d.includes('tng3ma08') || d.includes('tn16')) {
    return { name: 'Card xử lý / Main / Fabric', badgeClass: 'bg-blue-100 text-blue-800 border-blue-300', icon: 'fa-microchip' };
  }
  if (d.includes('fan') || d.includes('quạt')) {
    return { name: 'Khay quạt làm mát', badgeClass: 'bg-rose-100 text-rose-800 border-rose-300', icon: 'fa-fan' };
  }
  if (d.includes('cable') || d.includes('cáp') || d.includes('terminal') || d.includes('đầu cos') || d.includes('signal cable') || d.includes('power cable')) {
    return { name: 'Cáp nguồn / Dây tín hiệu', badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300', icon: 'fa-plug' };
  }
  if (d.includes('mount kit') || d.includes('panel') || d.includes('sham panel') || d.includes('installation materials') || d.includes('adornment') || d.includes('package') || d.includes('blank')) {
    return { name: 'Phụ kiện gá lắp / Cơ khí', badgeClass: 'bg-slate-100 text-slate-800 border-slate-300', icon: 'fa-screwdriver-wrench' };
  }
  return { name: 'Vật tư thiết bị', badgeClass: 'bg-slate-100 text-slate-800 border-slate-300', icon: 'fa-box' };
}

function toggleCustomDropdown(menuId, ev) {
  if (ev) ev.stopPropagation();
  ['siteFilterMenu', 'statusFilterMenu'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (id === menuId) {
      const willOpen = el.classList.contains('hidden');
      if (willOpen && id === 'siteFilterMenu' && el.children.length === 0) {
        populateSiteFilter();
      }
      el.classList.toggle('hidden');
      if (willOpen && id === 'siteFilterMenu') {
        const sInp = document.getElementById('siteMenuSearch');
        if (sInp) {
          sInp.value = '';
          filterSiteMenuOptions('');
          setTimeout(() => sInp.focus(), 20);
        }
      }
    } else {
      el.classList.add('hidden');
    }
  });
}

document.addEventListener('click', (ev) => {
  if (ev && ev.target && ev.target.closest && (ev.target.closest('#siteDropdownWrap') || ev.target.closest('#statusDropdownWrap'))) {
    return;
  }
  ['siteFilterMenu', 'statusFilterMenu'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });
});

let siteFilterLabels = { 'ALL': 'Tất cả Trạm / Site (587)' };

function syncSiteFilterUI(val) {
  const inp = document.getElementById('siteFilter');
  const lbl = document.getElementById('siteFilterLabel');
  const btn = document.getElementById('siteFilterBtn');
  const chev = document.getElementById('siteFilterChevron');
  if (inp) inp.value = val;
  if (lbl) lbl.textContent = siteFilterLabels[val] || val.replace(/^(STATION|SITE|STATION_WITH_SHARED):/, '');
  const isActive = val && val !== 'ALL';
  if (btn) {
    btn.className = isActive
      ? 'w-full px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 border border-blue-600 rounded-md text-[11px] font-bold text-white shadow-sm ring-2 ring-blue-200 flex items-center justify-between gap-1.5 transition'
      : 'w-full px-2.5 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 rounded-md text-[11px] font-medium text-slate-700 flex items-center justify-between gap-1.5 transition';
  }
  if (chev) {
    chev.className = isActive
      ? 'fa-solid fa-chevron-down text-[9px] text-blue-100 shrink-0'
      : 'fa-solid fa-chevron-down text-[9px] text-slate-400 shrink-0';
  }
  document.querySelectorAll('.site-opt').forEach(b => {
    const isSel = b.getAttribute('data-val') === val;
    b.classList.toggle('bg-blue-50', isSel);
    b.classList.toggle('text-blue-700', isSel);
    b.classList.toggle('font-semibold', isSel);
    const chk = b.querySelector('.opt-chk');
    if (chk) chk.classList.toggle('hidden', !isSel);
  });
}

function resetRenderLimit() {
  window._dot2Limit = 50;
}

function selectSiteOption(val) {
  activeSiteFilter = val;
  syncSiteFilterUI(val);
  const menu = document.getElementById('siteFilterMenu');
  if (menu) menu.classList.add('hidden');
  resetRenderLimit();
  renderCases();
}

function selectStatusOption(val, label) {
  const inp = document.getElementById('statusFilter');
  const lbl = document.getElementById('statusFilterLabel');
  const sBtn = document.getElementById('statusFilterBtn');
  const sChev = document.getElementById('statusFilterChevron');
  if (inp) inp.value = val;
  if (lbl) lbl.innerText = label;
  const isActive = val && val !== 'ALL';
  if (sBtn) {
    sBtn.className = isActive
      ? 'px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 border border-indigo-600 rounded-md text-[11px] font-bold text-white shadow-sm ring-2 ring-indigo-200 flex items-center gap-2 transition'
      : 'px-2.5 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 rounded-md text-[11px] font-medium text-slate-700 flex items-center gap-2 transition';
  }
  if (sChev) {
    sChev.className = isActive
      ? 'fa-solid fa-chevron-down text-[9px] text-indigo-100'
      : 'fa-solid fa-chevron-down text-[9px] text-slate-400';
  }
  document.querySelectorAll('.status-opt').forEach(btn => {
    const isSel = btn.getAttribute('data-val') === val;
    btn.className = `status-opt w-full text-left px-2.5 py-1.5 hover:bg-slate-50 flex items-center justify-between ${isSel ? 'text-blue-700 bg-blue-50 font-semibold' : 'text-slate-700'}`;
    const existingChk = btn.querySelector('i');
    if (isSel && !existingChk) btn.insertAdjacentHTML('beforeend', '<i class="fa-solid fa-check text-[9px]"></i>');
    if (!isSel && existingChk) existingChk.remove();
  });
  const menu = document.getElementById('statusFilterMenu');
  if (menu) menu.classList.add('hidden');
  resetRenderLimit();
  renderCases();
}

function filterSiteMenuOptions(query) {
  const q = String(query || '').trim().toLowerCase();
  document.querySelectorAll('#siteFilterMenu .site-opt').forEach(btn => {
    const val = btn.getAttribute('data-val') || '';
    if (val === 'ALL') {
      btn.classList.remove('hidden');
      return;
    }
    const txt = (btn.textContent || '').toLowerCase();
    btn.classList.toggle('hidden', Boolean(q) && !txt.includes(q));
  });
}

function populateSiteFilter() {
  const menu = document.getElementById('siteFilterMenu');
  if (!menu) return;
  const activePool = getActiveSourceCases();
  const sourceCases = activeCategory === 'ALL'
    ? activePool
    : activePool.filter(c => c.category === activeCategory);
  const siteCounts = {};
  sourceCases.forEach(c => {
    const s = parseCaseSite(c.note, c).site;
    siteCounts[s] = (siteCounts[s] || 0) + 1;
  });
  const totalLabel = activeCategory === 'ALL'
    ? `Tất cả Trạm / Site (${sourceCases.length})`
    : `Tất cả Trạm · ${activeCategory} (${sourceCases.length})`;
  siteFilterLabels = { 'ALL': totalLabel };
  const mkBtn = (val, text) => {
    siteFilterLabels[val] = text;
    const safeVal = val.replace(/'/g, "\\'");
    return `<button type="button" data-val="${escapeHtml(val)}" onclick="selectSiteOption('${safeVal}')" class="site-opt w-full text-left px-2.5 py-2 hover:bg-slate-50 flex items-center justify-between gap-2 text-slate-700"><span class="truncate">${escapeHtml(text)}</span><i class="opt-chk fa-solid fa-check text-[9px] hidden shrink-0"></i></button>`;
  };
  let html = `<div class="sticky top-0 bg-white px-2 py-1.5 border-b border-slate-100 z-10" onclick="event.stopPropagation()">
    <input id="siteMenuSearch" type="text" oninput="filterSiteMenuOptions(this.value)" placeholder="Tìm nhanh trạm..." class="w-full px-2 py-1 bg-slate-50 border border-slate-200 rounded text-[11px] font-medium text-slate-800 focus:outline-none focus:border-blue-500">
  </div>`;
  html += mkBtn('ALL', totalLabel);
  Object.keys(siteCounts).sort((a, b) => a.localeCompare(b, 'vi')).forEach(siteName => {
    html += mkBtn(`SITE:${siteName}`, `${siteName} (${siteCounts[siteName]})`);
  });
  menu.innerHTML = html;
  if (activeSiteFilter !== 'ALL' && !siteFilterLabels[activeSiteFilter]) {
    activeSiteFilter = 'ALL';
  }
  syncSiteFilterUI(activeSiteFilter);
}

function onSiteFilterChange() {
  activeSiteFilter = document.getElementById('siteFilter').value;
  syncSiteFilterUI(activeSiteFilter);
  resetRenderLimit();
  renderCases();
}

// Lọc theo Lô: bấm 1 lần chọn xem lô đó, bấm LẦN 2 TỰ BỎ CHỌN để xem toàn bộ
function setFilterCategory(cat) {
  if (activeCategory === cat) {
    activeCategory = 'ALL';
  } else {
    activeCategory = cat;
  }
  updateCategoryButtonsUI();
  populateSiteFilter();
  resetRenderLimit();
  renderCases();
}

function toggleAllCategory() {
  activeCategory = 'ALL';
  updateCategoryButtonsUI();
  populateSiteFilter();
  resetRenderLimit();
  renderCases();
}

let adminQuickFilter = 'NONE';

function hasUncheckedPartsAfterCheck(c, stObj) {
  if (!stObj || stObj.status === 'MISSING') return false;
  const items = Array.isArray(c.items) ? c.items : [];
  if (items.length === 0) return false;
  const pc = stObj.partChecks || {};
  return items.some((it, idx) => getNormalizedPartState(pc[idx], Number(it.qty || 1)).status === 'UNCHECKED');
}

function toggleAdminQuickFilter(mode) {
  adminQuickFilter = (adminQuickFilter === mode) ? 'NONE' : mode;
  const map = [
    ['HAS_PHOTO', 'btnAdminHasPhoto', 'bg-indigo-600 text-white border-indigo-600', 'bg-indigo-50/70 text-indigo-800 border-indigo-200'],
    ['NO_PHOTO', 'btnAdminNoPhoto', 'bg-amber-600 text-white border-amber-600', 'bg-amber-50/70 text-amber-800 border-amber-200'],
    ['OUT_ANNEX', 'btnAdminOutAnnex', 'bg-purple-600 text-white border-purple-600', 'bg-purple-50/70 text-purple-800 border-purple-200'],
    ['UNCHECKED_PARTS', 'btnAdminUncheckedParts', 'bg-rose-600 text-white border-rose-600', 'bg-rose-50/70 text-rose-800 border-rose-200']
  ];
  map.forEach(([m, id, activeCls, idleCls]) => {
    const el = document.getElementById(id);
    if (!el) return;
    activeCls.split(' ').forEach(cls => el.classList.toggle(cls, adminQuickFilter === m));
    idleCls.split(' ').forEach(cls => el.classList.toggle(cls, adminQuickFilter !== m));
  });
  resetRenderLimit();
  renderCases();
}

function resetAllFilters() {
  activeCategory = 'ALL';
  activeSiteFilter = 'ALL';
  if (adminQuickFilter !== 'NONE') toggleAdminQuickFilter('NONE');
  syncSiteFilterUI('ALL');
  selectStatusOption('ALL', 'Mọi trạng thái');
  if (document.getElementById('searchInput')) document.getElementById('searchInput').value = '';
  if (document.getElementById('btnClearSearch')) document.getElementById('btnClearSearch').classList.add('hidden');
  updateCategoryButtonsUI();
  resetRenderLimit();
  renderCases();
  showToast('Đã xóa bộ lọc', `Đang hiển thị toàn bộ ${RAW_CASES.length} kiện`, true);
}

function updateCategoryButtonsUI() {
  const catMap = {
    'IP': 'btnCatIP',
    'POWER': 'btnCatPower',
    'WDM': 'btnCatWDM'
  };
  const ipN = RAW_CASES.filter(x => x.category === 'IP').length;
  const pwN = RAW_CASES.filter(x => x.category === 'POWER').length;
  const wdN = RAW_CASES.filter(x => x.category === 'WDM').length;
  const catNames = {
    'ALL': `Tất cả (${RAW_CASES.length} kiện)`,
    'IP': `Lô IP (${ipN} kiện)`,
    'POWER': `Lô Power (${pwN} kiện)`,
    'WDM': `Lô WDM (${wdN} kiện)`
  };

  for (const [c, btnId] of Object.entries(catMap)) {
    const btn = document.getElementById(btnId);
    if (btn) {
      if (c === activeCategory) {
        btn.classList.add('ring-2', 'ring-blue-600', 'bg-blue-50/70', 'shadow-md');
      } else {
        btn.classList.remove('ring-2', 'ring-blue-600', 'bg-blue-50/70', 'shadow-md');
      }
    }
  }

  const badge = document.getElementById('activeFilterBadge');
  if (badge) {
    badge.innerText = `Đang xem: ${catNames[activeCategory] || 'Tất cả (564 kiện)'}`;
  }
}

function filterByPackNumber(pNum) {
  if (!pNum) return;
  document.getElementById('searchInput').value = pNum;
  resetRenderLimit();
  renderCases();
  showToast('Đã lọc theo Pack', `Pack: ${pNum}`, true);
}

function filterBySiteQuick(siteName) {
  if (!siteName) return;
  activeSiteFilter = 'SITE:' + siteName;
  syncSiteFilterUI(activeSiteFilter);
  resetRenderLimit();
  renderCases();
  showToast('Đã lọc theo Trạm/Site', siteName, true);
}

function clearSearch() {
  document.getElementById('searchInput').value = '';
  document.getElementById('btnClearSearch').classList.add('hidden');
  resetRenderLimit();
  renderCases();
}

let barcodeBuffer = '';
let lastKeyTime = Date.now();


function updateStats() {
  const activePool = getActiveSourceCases();
  const total = activePool.length;
  let okCount = 0;
  let issueCount = 0;
  let adminPhotoCnt = 0;
  let adminNoPhotoCnt = 0;
  let adminOutAnnexCnt = 0;
  let adminUncheckedPartsCnt = 0;

  const catCounts = {
    'IP': { total: 0, checked: 0 },
    'POWER': { total: 0, checked: 0 },
    'WDM': { total: 0, checked: 0 }
  };

  activePool.forEach(c => {
    const key = getCaseKey(c);
    const stObj = checkState[key];
    const st = stObj ? stObj.status : 'MISSING';
    if (catCounts[c.category]) catCounts[c.category].total++;
    if (st === 'OK') {
      okCount++;
      catCounts[c.category].checked++;
    } else if (st === 'ISSUE') {
      issueCount++;
      catCounts[c.category].checked++;
    }
    if (stObj && Number(stObj.photoCount || 0) > 0) adminPhotoCnt++;
    else adminNoPhotoCnt++;
    if (c.ax === 'NGOÀI ANNEX' || c.ax === 'CÓ HÀNG NGOÀI ANNEX') adminOutAnnexCnt++;
    if (hasUncheckedPartsAfterCheck(c, stObj)) adminUncheckedPartsCnt++;
  });
  const bPh = document.getElementById('badgeAdminPhoto');
  const bNp = document.getElementById('badgeAdminNoPhoto');
  const bOa = document.getElementById('badgeAdminOutAnnex');
  const bUp = document.getElementById('badgeAdminUncheckedParts');
  if (bPh) bPh.innerText = `(${adminPhotoCnt})`;
  if (bNp) bNp.innerText = `(${adminNoPhotoCnt})`;
  if (bOa) bOa.innerText = `(${adminOutAnnexCnt})`;
  if (bUp) bUp.innerText = `(${adminUncheckedPartsCnt})`;

  const missingCount = total - okCount - issueCount;
  const checkedTotal = okCount + issueCount;
  const pct = total > 0 ? Math.round((checkedTotal / total) * 100) : 0;
  const allBtn = document.getElementById('btnViewAllCats');
  if (allBtn) allBtn.innerText = `Tất cả (${total})`;

  document.getElementById('statTotal').innerText = total;
  document.getElementById('statChecked').innerText = okCount;
  document.getElementById('statIssue').innerText = issueCount;
  document.getElementById('statMissing').innerText = missingCount;
  document.getElementById('statCheckedPct').innerText = `${pct}% (${checkedTotal}/${total})`;

  for (const cat in catCounts) {
    const cTotal = catCounts[cat].total;
    const cChecked = catCounts[cat].checked;
    const cPct = cTotal > 0 ? Math.round((cChecked / cTotal) * 100) : 0;
    
    const badgeId = cat === 'IP' ? 'badgeIP' : (cat === 'POWER' ? 'badgePower' : 'badgeWDM');
    const barId = cat === 'IP' ? 'barIP' : (cat === 'POWER' ? 'barPower' : 'barWDM');
    
    if (document.getElementById(badgeId)) {
      document.getElementById(badgeId).innerText = `${cChecked}/${cTotal} (${cPct}%)`;
    }
    if (document.getElementById(barId)) {
      document.getElementById(barId).style.width = `${cPct}%`;
    }
  }
}

let _renderCasesTimer = null;
function debouncedRenderCases(delayMs = 150) {
  if (_renderCasesTimer) clearTimeout(_renderCasesTimer);
  _renderCasesTimer = setTimeout(() => {
    _renderCasesTimer = null;
    renderCases();
  }, delayMs);
}

function renderCases() {
  const searchVal = document.getElementById('searchInput').value.trim().toLowerCase();
  const statusVal = document.getElementById('statusFilter').value;
  const btnClear = document.getElementById('btnClearSearch');
  if (searchVal) {
    btnClear.classList.remove('hidden');
  } else {
    btnClear.classList.add('hidden');
  }

  const container = document.getElementById('caseListContainer');
  container.innerHTML = '';

  const activePool = getActiveSourceCases();
  const siteMenuEl = document.getElementById('siteFilterMenu');
  if (siteMenuEl && siteMenuEl.children.length === 0 && activePool.length > 0) {
    populateSiteFilter();
  }
  let filtered = activePool.filter(c => {
    // Lọc theo Lô
    if (activeCategory !== 'ALL' && c.category !== activeCategory) return false;

    // Lọc theo Trạm / Site (Theo phụ lục BBNT)
    if (activeSiteFilter !== 'ALL') {
      const siteInfo = parseCaseSite(c.note, c);
      if (activeSiteFilter.startsWith('STATION_WITH_SHARED:')) {
        const targetStation = activeSiteFilter.replace('STATION_WITH_SHARED:', '');
        if (siteInfo.station !== targetStation && siteInfo.station !== 'CHUNG 2 TRẠM (Tách box)') return false;
      } else if (activeSiteFilter.startsWith('STATION:')) {
        const targetStation = activeSiteFilter.replace('STATION:', '');
        if (siteInfo.station !== targetStation) return false;
      } else if (activeSiteFilter.startsWith('SITE:')) {
        const targetSite = activeSiteFilter.replace('SITE:', '');
        if (siteInfo.site !== targetSite) return false;
      }
    }

    const key = getCaseKey(c);
    const st = checkState[key] ? checkState[key].status : 'MISSING';

    if (statusVal !== 'ALL') {
      if (statusVal === 'MISSING' && st !== 'MISSING') return false;
      if (statusVal === 'OK' && st !== 'OK') return false;
      if (statusVal === 'ISSUE' && st !== 'ISSUE') return false;
    }

    if (currentUserRole === 'admin' && adminQuickFilter !== 'NONE') {
      const stObj = checkState[key];
      if (adminQuickFilter === 'HAS_PHOTO' && !(stObj && Number(stObj.photoCount || 0) > 0)) return false;
      if (adminQuickFilter === 'NO_PHOTO' && (stObj && Number(stObj.photoCount || 0) > 0)) return false;
      if (adminQuickFilter === 'OUT_ANNEX' && c.ax !== 'NGOÀI ANNEX' && c.ax !== 'CÓ HÀNG NGOÀI ANNEX') return false;
      if (adminQuickFilter === 'UNCHECKED_PARTS' && !hasUncheckedPartsAfterCheck(c, stObj)) return false;
    }

    if (searchVal) {
      const caseNoStr = c.case_no.toLowerCase();
      const boxNameStr = (c.box_name || '').toLowerCase();
      const packNumStr = (c.pack_number || '').toLowerCase();
      const orderNoStr = (c.order_no || '').toLowerCase();
      const noteStr = (c.note || '').toLowerCase();
      const matStr = (c.material || '').toLowerCase();
      const stationStr = (c.station || '').toLowerCase();
      const bbntNoteStr = (c.bbnt_note || '').toLowerCase();
      const bbntFileStr = (c.bbnt_file || '').toLowerCase();
      const bbntSheetStr = (c.bbnt_sheet || '').toLowerCase();
      const bbntMucStr = (c.bbnt_muc || '').toLowerCase();
      const labelStr = (c.label_code || '').toLowerCase();
      
      let itemMatch = false;
      for (let itm of c.items) {
        if ((itm.part_no || '').toLowerCase().includes(searchVal) ||
            (itm.alt_part_no || '').toLowerCase().includes(searchVal) ||
            (itm.model || '').toLowerCase().includes(searchVal) ||
            (itm.desc || '').toLowerCase().includes(searchVal) ||
            (itm.pack_number || '').toLowerCase().includes(searchVal) ||
            (itm.sn || '').toLowerCase().includes(searchVal) ||
            (itm.alt_sn || '').toLowerCase().includes(searchVal)) {
          itemMatch = true;
          break;
        }
      }

      if (!caseNoStr.includes(searchVal) &&
          !boxNameStr.includes(searchVal) &&
          !packNumStr.includes(searchVal) &&
          !orderNoStr.includes(searchVal) &&
          !noteStr.includes(searchVal) &&
          !matStr.includes(searchVal) &&
          !stationStr.includes(searchVal) &&
          !bbntNoteStr.includes(searchVal) &&
          !bbntFileStr.includes(searchVal) &&
          !bbntSheetStr.includes(searchVal) &&
          !bbntMucStr.includes(searchVal) &&
          !labelStr.includes(searchVal) &&
          !itemMatch) {
        return false;
      }
    }

    return true;
  });

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="bg-white p-6 rounded-xl border border-slate-200 text-center text-slate-400">
        <i class="fa-solid fa-box-open text-3xl mb-2 text-slate-300"></i>
        <p class="font-medium text-xs sm:text-sm">Không tìm thấy kiện hàng nào phù hợp với "${searchVal}".</p>
      </div>
    `;
    return;
  }

  const isFiltered = !!(searchVal || activeCategory !== 'ALL' || activeSiteFilter !== 'ALL' || statusVal !== 'ALL');
  const cntBadge = document.getElementById('filteredCountBadge');
  if (cntBadge) {
    cntBadge.innerText = `${filtered.length}/${activePool.length} kiện`;
    cntBadge.className = isFiltered
      ? 'text-[11px] font-mono font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded px-1.5 py-0.5'
      : 'text-[11px] font-mono text-slate-500 hidden sm:inline px-1.5';
  }
  const resetBtn = document.getElementById('btnResetFilters');
  if (resetBtn) {
    resetBtn.className = isFiltered
      ? 'px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 rounded-md text-[11px] font-bold transition shrink-0 shadow-sm'
      : 'px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-600 border border-slate-300 rounded-md text-[11px] font-medium transition shrink-0';
  }
  const limit = window._dot2Limit || 50;
  const toRender = filtered.slice(0, limit);
  const frag = document.createDocumentFragment();
  toRender.forEach(c => {
    const key = getCaseKey(c);
    const curState = checkState[key] || { status: 'MISSING', note: '' };
    const st = curState.status;

    let catBadge = '';
    if (c.category === 'IP') catBadge = '<span class="bg-blue-100 text-blue-800 border border-blue-200 text-[10px] font-bold px-1.5 py-0.5 rounded">IP</span>';
    else if (c.category === 'WDM') catBadge = '<span class="bg-indigo-100 text-indigo-800 border border-indigo-200 text-[10px] font-bold px-1.5 py-0.5 rounded">DWDM</span>';
    else if (c.category === 'POWER') {
      if (c.pw_sublot === 'DWDM') catBadge = '<span class="bg-cyan-100 text-cyan-900 border border-cyan-200 text-[10px] font-bold px-1.5 py-0.5 rounded">PW-DWDM</span>';
      else if (c.pw_sublot === 'IP') catBadge = '<span class="bg-teal-100 text-teal-900 border border-teal-200 text-[10px] font-bold px-1.5 py-0.5 rounded">PW-IP</span>';
      else catBadge = '<span class="bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-bold px-1.5 py-0.5 rounded">PW-CHUNG</span>';
    }
    else catBadge = '<span class="bg-teal-100 text-teal-800 text-[10px] font-bold px-1.5 py-0.5 rounded">NGUỒN</span>';

    let cardBorder = 'border-slate-200';
    let statusBadge = '<span class="bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full text-[11px] font-semibold">Chưa check</span>';
    if (st === 'OK') {
      cardBorder = 'border-emerald-400 bg-emerald-50/20';
      const whoTxt = curState.checkedBy ? ` · ${curState.checkedBy.split('@')[0]}${curState.checkedAtText ? ' ' + curState.checkedAtText : ''}` : '';
      statusBadge = `<span class="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full text-[11px] font-bold flex items-center gap-1" title="Đã khóa bởi ${curState.checkedBy || ''}"><i class="fa-solid fa-lock text-[10px]"></i> Đã check đủ${whoTxt}</span>`;
    } else if (st === 'ISSUE') {
      cardBorder = 'border-amber-400 bg-amber-50/25';
      const whoErr = curState.checkedBy ? ` · ${curState.checkedBy.split('@')[0]}` : '';
      statusBadge = `<span class="bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full text-[11px] font-bold flex items-center gap-1"><i class="fa-solid fa-circle-exclamation"></i> Có sai khác${whoErr}</span>`;
    }

    const meta = getBoxSummaryMeta(c);
    const stationBadgeCls = meta.station === 'TT1 (CATP HCM)'
      ? 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100'
      : (meta.station === 'TT2 (Q3)' ? 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100' : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100');

    const card = document.createElement('div');
    const activeEditor = getActiveEditor(curState);
    const isLockedByOtherEditor = activeEditor && activeEditor !== currentUserEmail;
    card.className = `bg-white px-3 py-2.5 rounded-xl border ${isLockedByOtherEditor ? 'border-rose-400 ring-1 ring-rose-200' : cardBorder} shadow-sm transition flex flex-col sm:flex-row gap-2 sm:gap-3 items-start sm:items-center justify-between`;

    const photoBadge = curState.photoCount > 0 ? `<span class="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold"><i class="fa-solid fa-camera mr-0.5"></i>${curState.photoCount}</span>` : '';
    const extraBadge = (curState.extraItems && curState.extraItems.length > 0) ? `<span class="px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-bold">+${curState.extraItems.length} ngoài PL</span>` : '';
    const editorBadge = isLockedByOtherEditor ? `<span class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-300 text-[10px] font-bold animate-pulse"><i class="fa-solid fa-lock mr-0.5"></i>${escapeHtml(activeEditor)} đang sửa</span>` : '';

    card.innerHTML = `
      <div class="flex-1 min-w-0 w-full cursor-pointer" onclick="showModal('${key}')">
        <!-- Dòng 1: Box Name + Lô + Nhãn dán + Trạng thái -->
        <div class="flex flex-wrap items-center justify-between gap-1.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="bg-slate-800 text-white font-mono font-bold px-2 py-0.5 rounded text-xs sm:text-sm" title="Box Name">${c.box_name || 'N/A'}</span>
            ${catBadge}
            <span onclick="event.stopPropagation(); quickSearch('${escapeHtml(meta.labelCode)}')" title="Nhãn dán phân biệt lô hàng"
                  class="bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 font-mono font-bold px-1.5 py-0.5 rounded text-[11px] transition">
              <i class="fa-solid fa-tag text-amber-700 mr-1 text-[10px]"></i>${escapeHtml(meta.labelCode)}
            </span>
            ${meta.isShared && meta.sharedLocationsText ? `<span class="bg-purple-50 text-purple-800 border border-purple-200 px-1.5 py-0.5 rounded text-[10px] font-semibold" title="Địa danh chuyển về"><i class="fa-solid fa-location-dot mr-0.5"></i>${escapeHtml(meta.sharedLocationsText)}</span>` : ''}
            ${photoBadge}
            ${extraBadge}
            ${editorBadge}
          </div>
          ${statusBadge}
        </div>

        <!-- Dòng 2: Case # · SL PL · Annex · Nguồn Site -->
        <div class="mt-1 text-[11px] text-slate-600 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span class="font-bold text-slate-800">Case #${c.case_no}</span>
          <span>·</span>
          <span class="font-semibold text-blue-700">${c.items.length} món PL</span>
          ${(() => {
            const xa = getXlsBoxActual(c.box_name);
            return xa ? `<span class="px-1.5 py-0.2 rounded bg-teal-50 text-teal-800 border border-teal-300 text-[10px] font-bold" title="Số lượng thực tế đóng trong thùng theo Packing List gốc .xls (chỉ đếm dòng cha)"><i class="fa-solid fa-box-open mr-0.5"></i>PL ${escapeHtml(xa.pl)}: ${escapeHtml(xa.summary)}</span>` : '';
          })()}
          ${c.ax ? `<span class="px-1.5 py-0.2 rounded border text-[10px] font-bold ${c.ax === 'NGOÀI ANNEX' ? 'bg-purple-50 text-purple-800 border-purple-300' : (c.ax === 'CÓ GIAO DƯ ANNEX' ? 'bg-amber-50 text-amber-900 border-amber-300' : 'bg-emerald-50 text-emerald-800 border-emerald-200')}">${escapeHtml(c.ax)}</span>` : ''}
          ${c.is_from_pl_only ? '<span class="px-1.5 py-0.2 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">Thiếu trên BBNT</span>' : ''}
          <span class="px-1.5 py-0.2 rounded border text-[10px] font-bold ${meta.annexCls}">${meta.annexStatus}</span>
        </div>
        ${c.is_shared && c.shared_group ? `<div class="mt-0.5 text-[10px] text-amber-900 bg-amber-50/80 border border-amber-200 rounded px-1.5 py-0.5 truncate" title="${escapeHtml(c.shared_group)}"><i class="fa-solid fa-boxes-packing mr-1 text-amber-700"></i><b>Gộp Box (${c.shared_cns ? c.shared_cns.length : 0} CN):</b> ${escapeHtml(c.shared_group)}</div>` : ''}
        ${(!c.is_shared && c.ax && c.ax !== 'TRONG ANNEX') ? `<div class="mt-0.5 text-[10px] text-purple-900 bg-purple-50/80 border border-purple-200 rounded px-1.5 py-0.5 truncate" title="BBNT: ${escapeHtml(c.bbnt_site || 'Không có')} | PKL: ${escapeHtml(c.pl_note || 'Không có')}"><i class="fa-solid fa-code-compare mr-1 text-purple-700"></i><b>BBNT:</b> ${escapeHtml(c.bbnt_site || 'Không có')} <span class="mx-1 text-purple-400">|</span> <b>PKL:</b> ${escapeHtml(c.pl_note || 'Không có')}</div>` : (c.site_src && !c.is_shared ? `<div class="mt-0.5 text-[10px] text-slate-500 truncate" title="${escapeHtml(c.site_src)}"><i class="fa-solid fa-map-pin mr-1 text-slate-400"></i>${escapeHtml(c.site_src)}</div>` : '')}

        ${st === 'ISSUE' ? `
          <div class="mt-1.5 pt-1.5 border-t border-amber-200 flex items-center gap-2 text-[11px]" onclick="event.stopPropagation()">
            <span class="font-semibold text-amber-800 shrink-0">Sai khác:</span>
            <input type="text" value="${escapeHtml(curState.note || '')}" onchange="setCaseNote('${key}', this.value)" placeholder="Dư / thiếu vật tư, sai SN..."
                   class="flex-1 bg-white border border-amber-300 rounded px-2 py-0.5 text-xs focus:outline-none">
          </div>
        ` : (st === 'OK' && curState.note ? `
          <div class="mt-1 text-[11px] text-emerald-700"><b>Ghi chú:</b> ${escapeHtml(curState.note)}</div>
        ` : '')}
      </div>

      <!-- Action Buttons: Luồng 1 nút Kiểm kê -> tự chốt trạng thái bên trong -->
      <div class="flex gap-1.5 self-end sm:self-center shrink-0 w-full sm:w-auto pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
        ${st === 'MISSING' ? `
          <button onclick="openBoxForCheck('${key}', 'CHECK', this)" class="flex-1 sm:flex-none min-h-[38px] px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white shadow-sm rounded-lg text-xs font-bold flex items-center justify-center gap-1.5">
            <i class="fa-solid fa-clipboard-check"></i><span>Kiểm kê (${c.items.length})</span>
          </button>
        ` : (st === 'OK' ? `
          <button disabled class="flex-1 sm:flex-none min-h-[38px] px-3 py-1.5 bg-emerald-100 text-emerald-700 border border-emerald-200 opacity-75 cursor-not-allowed rounded-lg text-xs font-bold flex items-center justify-center gap-1.5">
            <i class="fa-solid fa-check-double"></i><span>Đã check đủ</span>
          </button>
          <button onclick="openBoxForCheck('${key}', 'VIEW', this)" class="min-h-[38px] px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5">
            <i class="fa-solid fa-eye"></i><span>Xem</span>
          </button>
          <button onclick="requestStatusChange('${key}', 'MISSING')" class="min-h-[38px] px-2.5 py-1.5 bg-white hover:bg-rose-50 border border-slate-200 text-slate-400 hover:text-rose-600 rounded-lg text-xs" title="Đặt lại Chưa check">
            <i class="fa-solid fa-rotate-left"></i>
          </button>
        ` : `
          <button disabled class="flex-1 sm:flex-none min-h-[38px] px-3 py-1.5 bg-amber-100 text-amber-800 border border-amber-200 opacity-80 cursor-not-allowed rounded-lg text-xs font-bold flex items-center justify-center gap-1.5">
            <i class="fa-solid fa-circle-exclamation"></i><span>Có sai khác</span>
          </button>
          <button onclick="openBoxForCheck('${key}', 'VIEW', this)" class="min-h-[38px] px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5">
            <i class="fa-solid fa-pen-to-square"></i><span>Xem / Sửa</span>
          </button>
          <button onclick="requestStatusChange('${key}', 'MISSING')" class="min-h-[38px] px-2.5 py-1.5 bg-white hover:bg-rose-50 border border-slate-200 text-slate-400 hover:text-rose-600 rounded-lg text-xs" title="Đặt lại Chưa check">
            <i class="fa-solid fa-rotate-left"></i>
          </button>
        `)}
      </div>
    `;

    frag.appendChild(card);
  });
  if (filtered.length > limit) {
    const moreBtn = document.createElement('div');
    moreBtn.className = 'text-center py-2';
    moreBtn.innerHTML = `<button onclick="window._dot2Limit=(window._dot2Limit||50)+50;renderCases()" class="px-4 py-2 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-700 shadow-sm">Xem thêm (${filtered.length - limit} kiện nữa)</button>`;
    frag.appendChild(moreBtn);
  }
  container.appendChild(frag);
}

let scannerTargetCallback = null;


function isBoxEditableByMe(key) {
  if (currentUserRole === 'viewer') return false;
  const st = checkState[key] || {};
  const activeEditor = getActiveEditor(st);
  if (activeEditor && activeEditor !== currentUserEmail) return false;
  if (st.locked && st.status !== 'MISSING' && currentUserRole !== 'admin' && st.checkedBy && st.checkedBy !== currentUserEmail) return false;
  return true;
}

function canAddPhotoToBox(key) {
  if (currentUserRole !== 'admin' && currentUserRole !== 'checker') return false;
  const st = checkState[key] || {};
  const activeEditor = getActiveEditor(st);
  if (activeEditor && activeEditor !== currentUserEmail) return false;
  return true;
}

const pendingDetailSaves = {};
const detailDebounceTimers = {};

async function flushPendingDetailSaves(key) {
  if (detailDebounceTimers[key]) {
    clearTimeout(detailDebounceTimers[key].timer);
    const pendingPatchFn = detailDebounceTimers[key].patchFn;
    delete detailDebounceTimers[key];
    if (pendingPatchFn) await saveBoxDetailsFields(key, pendingPatchFn());
  }
  if (pendingDetailSaves[key] && pendingDetailSaves[key].length > 0) {
    await Promise.allSettled([...pendingDetailSaves[key]]);
  }
}

function scheduleBoxDetailsSave(key, patchFn, delayMs = 300) {
  if (detailDebounceTimers[key]) clearTimeout(detailDebounceTimers[key].timer);
  const timer = setTimeout(() => {
    delete detailDebounceTimers[key];
    saveBoxDetailsFields(key, patchFn());
  }, delayMs);
  detailDebounceTimers[key] = { timer, patchFn };
}

async function saveBoxDetailsFields(key, patch) {
  if (!fbDb) return;
  if (!isBoxEditableByMe(key)) {
    showToast('Không thể chỉnh sửa', 'Box đang được người khác giữ lượt hoặc đã khóa', false);
    return;
  }
  if (!pendingDetailSaves[key]) pendingDetailSaves[key] = [];
  const p = (async () => {
    try {
      await fbDb.collection('dot2_checks').doc(key).set({
        ...patch,
        editingBy: currentUserEmail,
        editingAt: firebase.firestore.FieldValue.serverTimestamp()
      }, { merge: true });
    } catch (e) {
      showToast('Lỗi lưu chi tiết', e.message, false);
    }
  })();
  pendingDetailSaves[key].push(p);
  try {
    await p;
  } finally {
    pendingDetailSaves[key] = (pendingDetailSaves[key] || []).filter(x => x !== p);
  }
}

function getNormalizedPartState(pc, defaultQty) {
  const p = pc || {};
  let status = p.status || 'UNCHECKED';
  if (!p.status) {
    if (p.present === true) status = 'OK';
    else if (p.present === false) status = 'ISSUE';
  }
  const actualQty = p.actualQty !== undefined ? Number(p.actualQty) : Number(defaultQty || 1);
  return {
    status,
    actualQty,
    actualSn: p.actualSn || '',
    note: p.note || ''
  };
}

function setPartStatus(key, idx, nextStatus, plQty) {
  if (!isBoxEditableByMe(key)) return;
  const st = checkState[key] || {};
  const partChecks = { ...(st.partChecks || {}) };
  const cur = getNormalizedPartState(partChecks[idx], plQty);
  const actualQty = nextStatus === 'OK' ? Number(plQty || cur.actualQty || 1) : cur.actualQty;
  partChecks[idx] = {
    ...cur,
    status: nextStatus,
    present: nextStatus !== 'ISSUE',
    actualQty
  };
  checkState[key] = { ...st, partChecks };
  saveBoxDetailsFields(key, { partChecks });
  renderModalPartsAndExtras(key);
}

function checkAllPartsOk(key) {
  if (!isBoxEditableByMe(key)) return;
  const c = RAW_CASES.find(x => getCaseKey(x) === key);
  if (!c) return;
  const st = checkState[key] || {};
  const partChecks = { ...(st.partChecks || {}) };
  c.items.forEach((it, idx) => {
    const cur = getNormalizedPartState(partChecks[idx], it.qty);
    partChecks[idx] = { ...cur, status: 'OK', present: true, actualQty: Number(it.qty || 1) };
  });
  checkState[key] = { ...st, partChecks };
  saveBoxDetailsFields(key, { partChecks });
  renderModalPartsAndExtras(key);
  showToast('Đã check tất cả đủ', `${c.items.length}/${c.items.length} mục`, true);
}

function uncheckAllParts(key) {
  if (!isBoxEditableByMe(key)) return;
  const c = RAW_CASES.find(x => getCaseKey(x) === key);
  if (!c) return;
  const st = checkState[key] || {};
  const partChecks = {};
  c.items.forEach((it, idx) => {
    partChecks[idx] = { status: 'UNCHECKED', present: true, actualQty: Number(it.qty || 1), actualSn: '', note: '' };
  });
  checkState[key] = { ...st, partChecks };
  saveBoxDetailsFields(key, { partChecks });
  renderModalPartsAndExtras(key);
  showToast('Đã bỏ check tất cả', `${c.items.length} mục về Chưa kiểm`, true);
}

function updatePartQty(key, idx, nextQty, plQty) {
  if (!isBoxEditableByMe(key)) return;
  const q = Math.max(0, Number(nextQty || 0));
  const st = checkState[key] || {};
  const partChecks = { ...(st.partChecks || {}) };
  const cur = getNormalizedPartState(partChecks[idx], plQty);
  const nextStatus = q < Number(plQty || 1) ? 'ISSUE' : (cur.status === 'UNCHECKED' ? 'OK' : cur.status);
  partChecks[idx] = {
    ...cur,
    actualQty: q,
    status: nextStatus,
    present: nextStatus !== 'ISSUE'
  };
  checkState[key] = { ...st, partChecks };
  saveBoxDetailsFields(key, { partChecks });
  renderModalPartsAndExtras(key);
}

function updatePartActualSn(key, idx, val, plQty, immediate = true) {
  if (!isBoxEditableByMe(key)) return;
  const st = checkState[key] || {};
  const partChecks = { ...(st.partChecks || {}) };
  const cur = getNormalizedPartState(partChecks[idx], plQty);
  const snVal = val.trim();
  const nextStatus = (snVal && cur.status === 'UNCHECKED') ? 'OK' : cur.status;
  partChecks[idx] = { ...cur, actualSn: snVal, status: nextStatus, present: nextStatus !== 'ISSUE' };
  checkState[key] = { ...st, partChecks };
  if (immediate) saveBoxDetailsFields(key, { partChecks });
  else scheduleBoxDetailsSave(key, () => ({ partChecks: (checkState[key] && checkState[key].partChecks) || partChecks }));
}

function updatePartNote(key, idx, val, plQty, immediate = true) {
  if (!isBoxEditableByMe(key)) return;
  const st = checkState[key] || {};
  const partChecks = { ...(st.partChecks || {}) };
  const cur = getNormalizedPartState(partChecks[idx], plQty);
  partChecks[idx] = { ...cur, note: val.trim() };
  checkState[key] = { ...st, partChecks };
  if (immediate) saveBoxDetailsFields(key, { partChecks });
  else scheduleBoxDetailsSave(key, () => ({ partChecks: (checkState[key] && checkState[key].partChecks) || partChecks }));
}

function addExtraItem(key) {
  if (!isBoxEditableByMe(key)) return;
  const st = checkState[key] || {};
  const extraItems = Array.isArray(st.extraItems) ? [...st.extraItems] : [];
  extraItems.push({ model: '', sn: '', desc: 'Vật tư ngoài PL', qty: 1, note: '' });
  checkState[key] = { ...st, extraItems };
  saveBoxDetailsFields(key, { extraItems });
  renderModalPartsAndExtras(key);
}

function updateExtraItem(key, idx, field, val, immediate = true) {
  if (!isBoxEditableByMe(key)) return;
  const st = checkState[key] || {};
  const extraItems = Array.isArray(st.extraItems) ? [...st.extraItems] : [];
  if (!extraItems[idx]) return;
  extraItems[idx] = { ...extraItems[idx], [field]: field === 'qty' ? Number(val || 1) : val };
  checkState[key] = { ...st, extraItems };
  if (immediate) saveBoxDetailsFields(key, { extraItems });
  else scheduleBoxDetailsSave(key, () => ({ extraItems: (checkState[key] && checkState[key].extraItems) || extraItems }));
}

async function removeExtraItem(key, idx) {
  if (!isBoxEditableByMe(key)) return;
  const st = checkState[key] || {};
  const extraItems = Array.isArray(st.extraItems) ? [...st.extraItems] : [];
  extraItems.splice(idx, 1);
  checkState[key] = { ...st, extraItems };
  saveBoxDetailsFields(key, { extraItems });
  // Re-index EXTRA photos so they don't shift onto the wrong item
  if (fbDb && currentModalPhotos.some(p => p.scope === 'EXTRA' && Number(p.refIndex) >= idx)) {
    try {
      const photosCol = fbDb.collection('dot2_checks').doc(key).collection('photos');
      const batch = fbDb.batch();
      currentModalPhotos.forEach(p => {
        if (p.scope === 'EXTRA') {
          const ri = Number(p.refIndex);
          if (ri === idx) {
            p.scope = 'BOX';
            p.refIndex = -1;
            batch.update(photosCol.doc(p.id), { scope: 'BOX', refIndex: -1 });
          } else if (ri > idx) {
            p.refIndex = ri - 1;
            batch.update(photosCol.doc(p.id), { refIndex: ri - 1 });
          }
        }
      });
      await batch.commit();
    } catch (e) {
      console.warn('Re-index EXTRA photos failed:', e);
    }
  }
  renderBoxPhotosGrid(key);
  renderModalPartsAndExtras(key);
}

function updateModalLockBanner(key) {
  const banner = document.getElementById('modalLockBanner');
  if (!banner) return;
  const st = checkState[key] || {};
  const activeEditor = getActiveEditor(st);
  if (activeEditor && activeEditor !== currentUserEmail) {
    banner.className = 'mb-3 p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 flex flex-wrap items-center justify-between gap-2 text-xs';
    banner.innerHTML = `
      <div class="flex items-center gap-2 font-bold">
        <i class="fa-solid fa-lock text-rose-600"></i>
        <span>Đang được <u>${escapeHtml(activeEditor)}</u> giữ lượt thao tác (chỉ xem)</span>
      </div>
      ${currentUserRole === 'admin' ? `<button type="button" onclick="forceReleaseEditLock('${key}')" class="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[11px] font-bold">Chiếm quyền (Admin)</button>` : ''}
    `;
  } else if (activeEditor === currentUserEmail) {
    banner.className = 'mb-3 p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center justify-between gap-2 text-[11px]';
    banner.innerHTML = `
      <span><i class="fa-solid fa-lock-open mr-1"></i>Bạn đang giữ lượt chỉnh sửa Box này (nhả khóa khi đóng)</span>
      <button type="button" onclick="closeModal()" class="px-2 py-0.5 bg-white border border-emerald-300 hover:bg-emerald-100 rounded text-[10px] font-bold">Nhả khóa &amp; Đóng</button>
    `;
  } else {
    banner.className = 'hidden';
    banner.innerHTML = '';
  }
}

function renderModalPartsAndExtras(key) {
  const c = RAW_CASES.find(x => getCaseKey(x) === key);
  if (!c) return;
  const st = checkState[key] || {};
  const partChecks = st.partChecks || {};
  const extraItems = Array.isArray(st.extraItems) ? st.extraItems : [];
  const editable = isBoxEditableByMe(key);

  const listEl = document.getElementById('modalPartsList');
  const progressEl = document.getElementById('modalPartsProgress');
  if (listEl) {
    let checkedCount = 0;
    let cardsHtml = '';
    c.items.forEach((it, idx) => {
      const cls = classifyDeviceItem(it.desc, it.model);
      const plQty = Number(it.qty || 1);
      const pc = getNormalizedPartState(partChecks[idx], plQty);
      const isOk = pc.status === 'OK';
      const isIssue = pc.status === 'ISSUE';
      const hasCustomDiff = Boolean(pc.actualSn || pc.note || pc.actualQty !== plQty);
      const showDetailInputs = isIssue || hasCustomDiff;
      if (isOk || isIssue) checkedCount++;

      const cardCls = isOk
        ? 'border-emerald-400 bg-emerald-50/40'
        : (isIssue ? 'border-rose-300 bg-rose-50/70' : 'border-slate-200 bg-white');
      const statusPill = isOk
        ? '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold"><i class="fa-solid fa-check mr-1"></i>Đủ &amp; Khớp</span>'
        : (isIssue ? '<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-bold"><i class="fa-solid fa-triangle-exclamation mr-1"></i>Thiếu / Sai</span>'
                   : '<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-bold">Chưa kiểm</span>');

      cardsHtml += `
        <div class="rounded-xl border ${cardCls} p-2.5 space-y-2 shadow-sm transition">
          <!-- Hàng 1: STT + Model + Trạng thái kiểm + SL PL -->
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[11px] font-bold">#${idx + 1}</span>
                <span class="font-black text-slate-900 text-xs sm:text-sm font-mono break-all">${escapeHtml(it.model || it.part_no)}</span>
                <span class="px-1.5 py-0.5 rounded text-[10px] font-bold border ${cls.badgeClass}">${cls.name}</span>
                ${it.ax ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold border ${it.ax === 'NGOÀI ANNEX' ? 'bg-purple-50 text-purple-800 border-purple-300' : (it.ax === 'CÓ GIAO DƯ' ? 'bg-amber-50 text-amber-800 border-amber-300' : 'bg-emerald-50 text-emerald-700 border-emerald-200')}">${escapeHtml(it.ax)}</span>` : ''}
                ${statusPill}
              </div>
              <p class="text-[11px] text-slate-700 mt-0.5 leading-snug break-words">${escapeHtml(it.desc)}</p>
              <div class="text-[11px] text-slate-600 mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 font-mono">
                ${it.part_no ? `<span>Part: <b>${escapeHtml(it.part_no)}</b></span>` : ''}
                <span>SN PL: <b class="text-indigo-950 break-all">${it.sn ? escapeHtml(it.sn) : '—'}</b></span>
                ${it.alt_sn ? `<span class="text-amber-800">SN phụ: <b>${escapeHtml(it.alt_sn)}</b></span>` : ''}
              </div>
            </div>
            <span class="shrink-0 bg-blue-50 border border-blue-200 text-blue-800 font-mono font-black px-2 py-1 rounded-lg text-xs">PL: ${plQty} ${escapeHtml(it.uom)}</span>
          </div>

          <!-- Hàng 2: 2 nút Đủ & Khớp | Thiếu / Sai -->
          <div class="grid grid-cols-2 gap-2">
            <button type="button" ${editable ? `onclick="setPartStatus('${key}', ${idx}, '${isOk ? 'UNCHECKED' : 'OK'}', ${plQty})"` : 'disabled'}
                    class="min-h-[38px] rounded-xl text-xs font-bold border transition flex items-center justify-center gap-1.5 ${isOk ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm' : 'bg-white hover:bg-emerald-50 text-slate-700 border-slate-300'}">
              <i class="${isOk ? 'fa-solid fa-square-check' : 'fa-regular fa-square'} text-sm"></i>
              <span>${isOk ? 'Đủ &amp; Khớp' : 'Check đủ'}</span>
            </button>
            <button type="button" ${editable ? `onclick="setPartStatus('${key}', ${idx}, '${isIssue ? 'UNCHECKED' : 'ISSUE'}', ${plQty})"` : 'disabled'}
                    class="min-h-[38px] rounded-xl text-xs font-bold border transition flex items-center justify-center gap-1.5 ${isIssue ? 'bg-rose-600 text-white border-rose-600 shadow-sm' : 'bg-white hover:bg-rose-50 text-slate-600 border-slate-300'}">
              <i class="fa-solid fa-triangle-exclamation"></i><span>Thiếu / Sai</span>
            </button>
          </div>

          ${showDetailInputs ? `
            <!-- Chỉ bung phần nhập sai khác khi bấm Thiếu / Sai hoặc đã có dữ liệu sai khác -->
            <div class="pt-2 border-t border-rose-200/80 space-y-2">
              <div class="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5">
                <span class="text-xs font-semibold text-slate-700">SL thực tế:</span>
                <div class="flex items-center gap-1.5">
                  <button type="button" ${editable ? `onclick="updatePartQty('${key}', ${idx}, ${pc.actualQty - 1}, ${plQty})"` : 'disabled'}
                          class="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-sm flex items-center justify-center disabled:opacity-40">-</button>
                  <input type="number" min="0" value="${pc.actualQty}" ${editable ? '' : 'disabled'}
                         onchange="updatePartQty('${key}', ${idx}, this.value, ${plQty})"
                         class="w-14 h-8 text-center font-mono font-bold text-sm bg-white border border-slate-300 rounded-lg">
                  <button type="button" ${editable ? `onclick="updatePartQty('${key}', ${idx}, ${pc.actualQty + 1}, ${plQty})"` : 'disabled'}
                          class="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-sm flex items-center justify-center disabled:opacity-40">+</button>
                </div>
              </div>

              <div class="flex items-center gap-1.5">
                <input type="text" id="partSn_${idx}" value="${escapeHtml(pc.actualSn)}" ${editable ? '' : 'disabled'}
                       oninput="updatePartActualSn('${key}', ${idx}, this.value, ${plQty}, false)" onchange="updatePartActualSn('${key}', ${idx}, this.value, ${plQty}, true)"
                       placeholder="Nhập / quét SN thực tế bị sai hoặc thiếu..."
                       class="flex-1 min-w-0 min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100">
                ${editable ? `
                  <button type="button" onclick="openScannerForField(v => { const el=document.getElementById('partSn_${idx}'); if(el){el.value=v; updatePartActualSn('${key}', ${idx}, v, ${plQty});} })"
                          class="w-10 h-9 shrink-0 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm flex items-center justify-center shadow-sm" title="Quét QR/Barcode SN">
                    <i class="fa-solid fa-qrcode"></i>
                  </button>
                  <button type="button" onclick="triggerOcrForField(v => { const el=document.getElementById('partSn_${idx}'); if(el){el.value=v; updatePartActualSn('${key}', ${idx}, v, ${plQty});} })"
                          class="w-10 h-9 shrink-0 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-sm flex items-center justify-center shadow-sm" title="Đọc chữ tem (OCR)">
                    <i class="fa-solid fa-font"></i>
                  </button>
                ` : ''}
              </div>

              <input type="text" value="${escapeHtml(pc.note)}" ${editable ? '' : 'disabled'}
                     oninput="updatePartNote('${key}', ${idx}, this.value, ${plQty}, false)" onchange="updatePartNote('${key}', ${idx}, this.value, ${plQty}, true)"
                     placeholder="Ghi chú sai khác (thiếu món nào, sai SN...)..."
                     class="w-full min-h-[34px] px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-indigo-400 disabled:bg-slate-100">
              ${renderScopedPhotoStrip(key, 'ISSUE', idx, it.model || it.part_no || ('Mục #' + (idx + 1)), editable)}
            </div>
          ` : ''}
        </div>
      `;
    });
    listEl.innerHTML = cardsHtml;
    if (progressEl) {
      progressEl.innerText = `${checkedCount}/${c.items.length} đã kiểm`;
    }
  }

  const extraWrap = document.getElementById('modalExtraItemsWrap');
  if (extraWrap) {
    if (extraItems.length === 0) {
      extraWrap.innerHTML = '';
      extraWrap.classList.add('hidden');
    } else {
      extraWrap.classList.remove('hidden');
      extraWrap.innerHTML = extraItems.map((ex, i) => `
        <div class="p-3 bg-purple-50/70 border border-purple-200 rounded-xl space-y-2">
          <div class="flex items-center gap-2">
            <input type="text" value="${escapeHtml(ex.model || '')}" ${editable ? '' : 'disabled'}
                   oninput="updateExtraItem('${key}', ${i}, 'model', this.value, false)" onchange="updateExtraItem('${key}', ${i}, 'model', this.value, true)"
                   placeholder="Model / Tên vật tư..." class="flex-1 min-w-0 min-h-[40px] px-3 py-1.5 text-xs sm:text-sm font-semibold bg-white border border-purple-200 rounded-xl">
            <input type="number" min="1" value="${ex.qty || 1}" ${editable ? '' : 'disabled'}
                   oninput="updateExtraItem('${key}', ${i}, 'qty', this.value, false)" onchange="updateExtraItem('${key}', ${i}, 'qty', this.value, true)"
                   class="w-16 min-h-[40px] px-2 py-1.5 text-xs sm:text-sm font-mono bg-white border border-purple-200 rounded-xl text-center" title="SL">
            ${editable ? `<button type="button" onclick="removeExtraItem('${key}', ${i})" class="w-10 h-10 shrink-0 text-rose-600 hover:bg-rose-100 rounded-xl flex items-center justify-center"><i class="fa-solid fa-trash text-sm"></i></button>` : ''}
          </div>
          <div class="flex items-center gap-1.5">
            <input type="text" id="extraSn_${i}" value="${escapeHtml(ex.sn || '')}" ${editable ? '' : 'disabled'}
                   oninput="updateExtraItem('${key}', ${i}, 'sn', this.value, false)" onchange="updateExtraItem('${key}', ${i}, 'sn', this.value, true)"
                   placeholder="Serial Number (SN)..." class="flex-1 min-w-0 min-h-[40px] px-3 py-1.5 text-xs sm:text-sm font-mono bg-white border border-purple-200 rounded-xl">
            ${editable ? `
              <button type="button" onclick="openScannerForField(v => { const el=document.getElementById('extraSn_${i}'); if(el){el.value=v; updateExtraItem('${key}', ${i}, 'sn', v);} })"
                      class="w-11 h-10 shrink-0 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm flex items-center justify-center shadow-sm" title="Quét QR/Barcode">
                <i class="fa-solid fa-qrcode"></i>
              </button>
              <button type="button" onclick="triggerOcrForField(v => { const el=document.getElementById('extraSn_${i}'); if(el){el.value=v; updateExtraItem('${key}', ${i}, 'sn', v);} })"
                      class="w-11 h-10 shrink-0 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-sm flex items-center justify-center shadow-sm" title="OCR tem chữ">
                <i class="fa-solid fa-font"></i>
              </button>
            ` : ''}
          </div>
          <input type="text" value="${escapeHtml(ex.note || '')}" ${editable ? '' : 'disabled'}
                 oninput="updateExtraItem('${key}', ${i}, 'note', this.value, false)" onchange="updateExtraItem('${key}', ${i}, 'note', this.value, true)"
                 placeholder="Ghi chú (dư ngoài PL, tình trạng...)" class="w-full min-h-[38px] px-3 py-1.5 text-xs bg-white border border-purple-200 rounded-xl">
          ${renderScopedPhotoStrip(key, 'EXTRA', i, ex.model || ('Hàng dư #' + (i + 1)), editable)}
        </div>
      `).join('');
    }
  }
  renderModalSmartActionButton(key);
}

function computeSmartBoxOutcome(key) {
  const c = RAW_CASES.find(x => getCaseKey(x) === key);
  const st = checkState[key] || {};
  const partChecks = st.partChecks || {};
  const extraItems = Array.isArray(st.extraItems) ? st.extraItems : [];
  const issueDetails = [];

  if (c && Array.isArray(c.items)) {
    c.items.forEach((it, idx) => {
      const plQty = Number(it.qty || 1);
      const pc = getNormalizedPartState(partChecks[idx], plQty);
      const hasCustom = Boolean(pc.actualSn || pc.note || pc.actualQty !== plQty);
      if (pc.status === 'ISSUE' || hasCustom) {
        const name = it.model || it.part_no || `#${idx + 1}`;
        const parts = [];
        if (pc.actualQty !== plQty) parts.push(`SL ${pc.actualQty}/${plQty}`);
        if (pc.actualSn) parts.push(`SN: ${pc.actualSn}`);
        if (pc.note) parts.push(pc.note);
        issueDetails.push(`${name}${parts.length ? ' (' + parts.join(', ') + ')' : ' (Thiếu/Sai)'}`);
      }
    });
  }

  const extraDetails = extraItems.map(ex => {
    const nm = (ex.model || 'Hàng dư').trim();
    const q = ex.qty || 1;
    const sn = ex.sn ? ` SN:${ex.sn}` : '';
    return `Dư: ${nm} x${q}${sn}`;
  });

  const hasDiff = issueDetails.length > 0 || extraDetails.length > 0;
  const summaryNote = [...issueDetails, ...extraDetails].join(' | ');
  return {
    status: hasDiff ? 'ISSUE' : 'OK',
    issueCount: issueDetails.length,
    extraCount: extraDetails.length,
    summaryNote
  };
}

function renderModalSmartActionButton(key) {
  const actionWrap = document.getElementById('modalActionButtons');
  if (!actionWrap || currentOpenModalKey !== key) return;
  const editable = isBoxEditableByMe(key);
  const curSt = checkState[key] ? checkState[key].status : 'MISSING';
  const outcome = computeSmartBoxOutcome(key);

  if (!editable) {
    actionWrap.innerHTML = `
      <button disabled class="min-h-[42px] px-4 py-2 bg-slate-200 text-slate-500 cursor-not-allowed rounded-xl text-xs font-bold flex items-center justify-center gap-1.5">
        <i class="fa-solid fa-lock"></i> ${curSt === 'OK' ? 'Đã check đủ (Chỉ xem)' : (curSt === 'ISSUE' ? 'Đã check · Có sai khác (Chỉ xem)' : 'Chế độ chỉ xem')}
      </button>
    `;
    return;
  }

  if (outcome.status === 'ISSUE') {
    const diffTags = [];
    if (outcome.issueCount > 0) diffTags.push(`${outcome.issueCount} mục thiếu/sai`);
    if (outcome.extraCount > 0) diffTags.push(`${outcome.extraCount} hàng dư`);
    actionWrap.innerHTML = `
      <button type="button" onclick="submitSmartBoxCheck('${key}', this)" class="min-h-[42px] px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-sm">
        <i class="fa-solid fa-circle-exclamation"></i>
        <span>Hoàn tất · Có sai khác (${diffTags.join(', ')})</span>
      </button>
    `;
  } else {
    actionWrap.innerHTML = `
      <button type="button" onclick="submitSmartBoxCheck('${key}', this)" class="min-h-[42px] px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-sm">
        <i class="fa-solid fa-check-double"></i>
        <span>${curSt === 'OK' ? 'Cập nhật · Đã check đủ hàng' : 'Hoàn tất · Đã check đủ hàng'}</span>
      </button>
    `;
  }
}

async function submitSmartBoxCheck(key, btnEl) {
  if (!isBoxEditableByMe(key)) return;
  await withBtnBusy(btnEl, 'Đang lưu Cloud...', async () => {
    await flushPendingDetailSaves(key);
    const outcome = computeSmartBoxOutcome(key);
    const curNote = (checkState[key] && checkState[key].note) || '';
    const finalNote = outcome.status === 'ISSUE'
      ? (outcome.summaryNote || curNote || 'Có sai khác so với BBNT')
      : curNote;
    await runMutexStatusTransaction(key, outcome.status, finalNote);
  });
}

function openBoxForCheck(key, mode = 'OK', btnEl = null) {
  if (btnEl) {
    const origHtml = btnEl.innerHTML;
    btnEl.disabled = true;
    btnEl.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>Đang mở...</span>';
    setTimeout(() => {
      btnEl.disabled = false;
      btnEl.innerHTML = origHtml;
    }, 400);
  }
  showModal(key, mode);
}

function showModal(key, mode = 'VIEW') {
  const c = RAW_CASES.find(x => getCaseKey(x) === key);
  if (!c) return;

  if (currentOpenModalKey && currentOpenModalKey !== key) {
    releaseEditLock(currentOpenModalKey);
  }
  currentOpenModalKey = key;
  if (editLockHeartbeatTimer) clearInterval(editLockHeartbeatTimer);

  const meta = getBoxSummaryMeta(c);
  const modalSt = (checkState[key] && checkState[key].status) || 'MISSING';
  const editable = isBoxEditableByMe(key);
  const canAddPhoto = canAddPhotoToBox(key);
  document.getElementById('modalTitle').innerText = `BOX ${c.box_name || 'N/A'} (CASE #${c.case_no})`;
  document.getElementById('modalSubtitle').innerText = `${meta.station} • ${meta.sysLabel} (${meta.dotLabel})`;

  const issueHintBanner = mode === 'ISSUE' ? `
    <div class="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-center gap-2">
      <i class="fa-solid fa-triangle-exclamation text-amber-600 shrink-0"></i>
      <span>Chọn các vật tư <b>Thiếu / Sai</b> bên dưới, chụp ảnh hiện trạng (nếu có) rồi bấm <b>Lưu Báo lỗi</b> ở cuối hộp thoại.</span>
    </div>
  ` : '';

  let html = `
    <div id="modalLockBanner" class="p-2 rounded-xl bg-slate-100 text-slate-600 text-xs flex items-center gap-2">
      <i class="fa-solid fa-spinner fa-spin text-blue-600"></i>
      <span>Đang đồng bộ khóa lượt thao tác...</span>
    </div>
    ${issueHintBanner}

    <div class="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
      <div class="text-xs font-bold ${modalSt === 'OK' ? 'text-emerald-700' : (modalSt === 'ISSUE' ? 'text-amber-700' : 'text-slate-600')}">
        ${modalSt === 'OK' ? '<i class="fa-solid fa-circle-check mr-1"></i>Đã check đủ hàng' : (modalSt === 'ISSUE' ? '<i class="fa-solid fa-circle-exclamation mr-1"></i>Đã check · Có sai khác' : '<i class="fa-regular fa-clock mr-1"></i>Chưa check')}
      </div>
      ${(modalSt !== 'MISSING' && editable) ? `
        <button onclick="requestStatusChange('${key}', 'MISSING')"
                class="px-2.5 py-1.5 bg-white hover:bg-rose-50 border border-slate-300 text-slate-600 hover:text-rose-600 rounded-lg text-xs font-semibold">
          <i class="fa-solid fa-rotate-left mr-1"></i>Đặt lại Chưa check
        </button>
      ` : ''}
    </div>

    <!-- Phần 1: Định danh & Địa phương nhận (gọn, không trùng với Header) -->
    <div class="bg-amber-50 border border-amber-300 rounded-xl p-2.5 space-y-1">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px] text-amber-800 font-bold uppercase">Ký hiệu vỏ thùng</span>
        <span class="px-2 py-0.5 rounded bg-indigo-100 text-indigo-900 text-[10px] font-bold">${escapeHtml(meta.sysLabel)}</span>
      </div>
      <div class="text-xs sm:text-sm font-mono font-black text-amber-950 break-all">${escapeHtml(meta.labelCode)}</div>
      ${meta.isShared ? `
        <div class="pt-1 border-t border-amber-300/70 text-[11px] text-amber-900 font-semibold">
          <i class="fa-solid fa-share-nodes mr-1"></i>Vật tư dùng chung — Chuyển về: <b>${escapeHtml(meta.sharedLocationsText || meta.bbntSheet || 'Theo BBNT bên dưới')}</b>
        </div>
      ` : ''}
      ${c.is_shared ? `
        <div class="pt-1 border-t border-amber-300/70 text-[11px] text-amber-950 space-y-1">
          <div><i class="fa-solid fa-boxes-packing mr-1 text-amber-700"></i><b>Gộp Box:</b> ${escapeHtml(c.shared_group || '')}</div>
          <div><i class="fa-solid fa-sitemap mr-1 text-amber-700"></i><b>Tổng CN chia (${c.shared_cns ? c.shared_cns.length : 0} CN):</b> <span class="font-normal">${escapeHtml((c.shared_cns || []).join(', '))}</span></div>
        </div>
      ` : ''}
      ${(!c.is_shared && c.ax && c.ax !== 'TRONG ANNEX') ? `
        <div class="pt-1 border-t border-purple-300/70 text-[11px] text-purple-950 bg-purple-50/70 rounded px-2 py-1 space-y-0.5">
          <div><b>BBNT:</b> ${escapeHtml(c.bbnt_site || 'Không có')} <span class="mx-1 text-purple-400">|</span> <b>PKL:</b> ${escapeHtml(c.pl_note || 'Không có')}</div>
        </div>
      ` : ''}
      ${c.site_src ? `
        <div class="pt-1 border-t border-amber-300/60 text-[11px] text-amber-900 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span><i class="fa-solid fa-route mr-1"></i><b>Nguồn Site:</b> ${escapeHtml(c.site_src)}</span>
          ${c.ax ? `<span class="px-1.5 py-0.2 rounded border text-[10px] font-bold ${c.ax === 'NGOÀI ANNEX' ? 'bg-purple-100 text-purple-900 border-purple-300' : (c.ax === 'CÓ GIAO DƯ ANNEX' ? 'bg-amber-100 text-amber-900 border-amber-400' : 'bg-emerald-100 text-emerald-900 border-emerald-300')}">${escapeHtml(c.ax)}</span>` : ''}
        </div>
      ` : ''}
    </div>

    ${(() => {
      const xa = getXlsBoxActual(c.box_name);
      if (!xa) return '';
      return `
        <div class="p-2.5 rounded-xl border border-teal-300 bg-teal-50/70 text-xs space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="font-bold text-teal-900 flex items-center gap-1.5">
              <i class="fa-solid fa-box-open text-teal-700"></i>
              <span>Thực tế đóng thùng (Packing List ${escapeHtml(xa.pl)} · Case #${escapeHtml(xa.caseNo)})</span>
            </span>
            <span class="px-2 py-0.5 rounded bg-teal-700 text-white font-mono font-bold text-[10px]">Tổng: ${escapeHtml(xa.summary)}</span>
          </div>
          <div class="bg-white/90 border border-teal-200 rounded-lg divide-y divide-teal-100">
            ${xa.items.map(it => `
              <div class="px-2.5 py-1.5 flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <span class="font-mono font-bold text-slate-900">${escapeHtml(it.m || it.p)}</span>
                  ${it.p ? `<span class="text-[11px] text-slate-500 font-mono ml-1">(${escapeHtml(it.p)})</span>` : ''}
                  ${it.sc > 0 ? `<span class="ml-1 px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">${it.sc} SN</span>` : ''}
                </div>
                <span class="shrink-0 font-mono font-black text-teal-900">${it.q} ${escapeHtml(it.u || '')}</span>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    })()}

    <!-- Phần 3: Dò nhanh PL BBNT bản giấy (Sheet -> Phần -> Mục -> Dòng) -->
    <div class="p-2.5 rounded-xl border ${meta.annexCls} text-xs space-y-1">
      <div class="font-bold flex items-center gap-1.5 break-words">
        <i class="fa-solid ${meta.annexIcon} shrink-0"></i>
        <span>Tham khảo PL BBNT (không dùng làm SL chuẩn) · ${escapeHtml(meta.bbntFile)}</span>
      </div>
      <div class="flex flex-wrap items-center gap-1.5 text-xs font-bold text-slate-800">
        <span class="px-2 py-0.5 rounded bg-white/90 border border-black/10">Sheet: ${escapeHtml(meta.bbntSheet)}</span>
        ${meta.bbntMuc ? `<span class="px-2 py-0.5 rounded bg-white/90 border border-black/10">${escapeHtml(meta.bbntMuc)}</span>` : ''}
      </div>
      ${(c.bbnt_refs && c.bbnt_refs.length > 0) ? `
        <div class="mt-1.5 pt-1.5 border-t border-black/10 space-y-1 max-h-36 overflow-y-auto">
          ${c.bbnt_refs.map(r => `
            <div class="text-xs flex flex-wrap items-center gap-x-1.5">
              <span class="font-mono font-bold text-slate-900">${r.part ? 'Phần ' + (r.part === 'DWDM' ? 'A (DWDM)' : 'B (IP)') + ' · ' : ''}Mục ${r.tt || '—'}</span>
              <span class="text-slate-700 font-semibold">(${escapeHtml(r.rows)})</span>
              ${c.bbnt_refs.length > 1 ? `<span class="text-purple-800 font-semibold">· ${escapeHtml(r.site)}</span>` : ''}
            </div>
          `).join('')}
        </div>
      ` : ''}
    </div>

    <!-- Phần 2: Kiểm kê vật tư theo PL (Khối A) + Dư ngoài PL (Khối B) -->
    <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
      <div class="flex items-center gap-2">
        <p class="font-bold text-slate-800 text-xs uppercase tracking-wider">
          Khối A · Vật tư theo PL
        </p>
        <span id="modalPartsProgress" class="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 text-[11px] font-bold">0/${c.items.length}</span>
      </div>
      ${editable ? `
        <div class="flex items-center gap-1.5">
          <button type="button" onclick="checkAllPartsOk('${key}')" class="min-h-[32px] px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-sm">
            <i class="fa-solid fa-check-double mr-1"></i>Check tất cả đủ
          </button>
          <button type="button" onclick="uncheckAllParts('${key}')" class="min-h-[32px] px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold">
            <i class="fa-solid fa-rotate-left mr-1"></i>Bỏ check
          </button>
        </div>
      ` : ''}
    </div>
    <div id="modalPartsList" class="space-y-2"></div>

    <div class="p-2.5 rounded-xl border border-purple-200 bg-purple-50/40">
      <div class="flex items-center justify-between gap-2">
        <p class="font-bold text-purple-900 text-xs uppercase tracking-wider">
          Khối B · Hàng dư / Ngoài PL
        </p>
        ${editable ? `
          <button type="button" onclick="addExtraItem('${key}')" class="min-h-[32px] px-2.5 py-1 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-bold shrink-0">
            <i class="fa-solid fa-plus mr-1"></i>Thêm vật tư dư
          </button>
        ` : ''}
      </div>
      <div id="modalExtraItemsWrap" class="space-y-2 mt-2.5 hidden"></div>
    </div>

    <div class="p-3 rounded-xl border border-slate-200 bg-slate-50">
      <div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <p class="font-bold text-slate-800 text-xs uppercase tracking-wider">
          Khối C · Thư viện ảnh Box (<span id="boxPhotosCount">0/20</span>)
        </p>
        ${canAddPhoto ? `
          <div class="flex items-center gap-2">
            <button type="button" onclick="triggerBoxPhotoUpload('${key}', true)" class="min-h-[38px] px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold">
              <i class="fa-solid fa-camera mr-1"></i>Chụp ảnh
            </button>
            <button type="button" onclick="triggerBoxPhotoUpload('${key}', false)" class="min-h-[38px] px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold">
              <i class="fa-solid fa-images mr-1"></i>Thư viện
            </button>
          </div>
        ` : ''}
      </div>
      <div id="boxPhotosFilterBar" class="flex flex-wrap items-center gap-1 mb-2"></div>
      <div id="boxPhotosGrid" class="grid grid-cols-3 sm:grid-cols-5 gap-2.5">
        <div class="col-span-full text-xs text-slate-500 text-center py-2"><i class="fa-solid fa-spinner fa-spin mr-1"></i>Đang tải ảnh...</div>
      </div>
    </div>
  `;
  document.getElementById('modalContent').innerHTML = html;
  renderModalPartsAndExtras(key);

  document.getElementById('itemModal').classList.remove('hidden');

  loadBoxPhotos(key);
  if (currentUserRole !== 'viewer') {
    acquireEditLock(key).then(() => {
      if (currentOpenModalKey !== key) return;
      updateModalLockBanner(key);
      renderModalPartsAndExtras(key);
    });
    editLockHeartbeatTimer = setInterval(() => {
      if (currentOpenModalKey === key && isBoxEditableByMe(key)) {
        acquireEditLock(key);
      }
    }, 60000);
  } else {
    updateModalLockBanner(key);
  }
}

async function closeModal() {
  document.getElementById('itemModal').classList.add('hidden');
  currentModalPhotos = [];
  const grid = document.getElementById('boxPhotosGrid');
  if (grid) grid.innerHTML = '';
  const previewImg = document.getElementById('photoPreviewImg');
  if (previewImg) previewImg.removeAttribute('src');
  const partsList = document.getElementById('modalPartsList');
  if (partsList) partsList.innerHTML = '';
  if (editLockHeartbeatTimer) {
    clearInterval(editLockHeartbeatTimer);
    editLockHeartbeatTimer = null;
  }
  if (currentOpenModalKey) {
    const k = currentOpenModalKey;
    currentOpenModalKey = null;
    try { await flushPendingDetailSaves(k); } catch (e) { console.warn('flushPendingDetailSaves:', e); }
    await releaseEditLock(k);
  }
  if (window._needsListRenderAfterModal) {
    window._needsListRenderAfterModal = false;
    debouncedRenderCases(80);
  }
}



// === VERSION MANAGEMENT & AUTO UPDATE CHECK ===
const APP_VERSION = '2027.01.02-01';
let _latestRemoteVersion = '';
let _dismissedVersion = '';
let _lastVersionCheckAt = 0;

function toggleMobileHeaderMenu(ev) {
  if (ev) ev.stopPropagation();
  const menu = document.getElementById('mobileHeaderMenu');
  if (!menu) return;
  menu.classList.toggle('hidden');
}

function closeMobileHeaderMenu() {
  const menu = document.getElementById('mobileHeaderMenu');
  if (menu) menu.classList.add('hidden');
}

document.addEventListener('click', (ev) => {
  const wrap = document.getElementById('mobileHeaderMenuWrap');
  const menu = document.getElementById('mobileHeaderMenu');
  if (menu && !menu.classList.contains('hidden') && wrap && !wrap.contains(ev.target)) {
    menu.classList.add('hidden');
  }
});

function updateVersionBadgeUI(status, remoteVer = '') {
  const badge = document.getElementById('appVersionBadge');
  const mobVer = document.getElementById('mobileMenuVersionInfo');
  if (mobVer) {
    mobVer.innerText = status === 'outdated' ? `v${APP_VERSION} -> v${remoteVer}` : (status === 'latest' ? `v${APP_VERSION} · Latest` : `v${APP_VERSION}`);
  }
  if (!badge) return;
  if (status === 'latest') {
    badge.className = 'inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-900/70 text-emerald-300 border border-emerald-700 shrink-0';
    badge.innerHTML = `<i class="fa-solid fa-check text-[9px]"></i><span class="hidden sm:inline">v${APP_VERSION} · </span><span>Latest</span>`;
    badge.title = `Bạn đang dùng phiên bản mới nhất (v${APP_VERSION})`;
    badge.onclick = null;
  } else if (status === 'outdated') {
    badge.className = 'inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-400 hover:bg-amber-300 text-slate-950 border border-amber-300 cursor-pointer animate-pulse shrink-0';
    badge.innerHTML = `<i class="fa-solid fa-arrows-rotate text-[9px]"></i><span class="hidden sm:inline">v${APP_VERSION} · </span><span>Reload</span>`;
    badge.title = `Có bản mới v${remoteVer} — bấm để tải lại trang`;
    badge.onclick = reloadToLatestVersion;
  } else {
    badge.className = 'inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-800 text-slate-300 border border-slate-700 shrink-0';
    badge.innerHTML = `<span class="hidden sm:inline">v</span><span>${APP_VERSION.slice(-5)}</span>`;
    badge.title = `Phiên bản đang chạy: v${APP_VERSION}`;
    badge.onclick = null;
  }
}

async function checkAppVersion() {
  if (location.protocol === 'file:') {
    updateVersionBadgeUI('idle');
    return;
  }
  _lastVersionCheckAt = Date.now();
  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const remoteVer = (data && data.version) ? String(data.version).trim() : '';
    if (!remoteVer) return;
    if (remoteVer === APP_VERSION) {
      updateVersionBadgeUI('latest');
      return;
    }
    _latestRemoteVersion = remoteVer;
    updateVersionBadgeUI('outdated', remoteVer);
    if (_dismissedVersion === remoteVer) return;
    const banner = document.getElementById('appUpdateBanner');
    const txt = document.getElementById('appUpdateText');
    if (txt) {
      const notePart = data.notes ? ` · ${data.notes}` : '';
      txt.innerText = `Đã có bản mới v${remoteVer} (đang dùng v${APP_VERSION})${notePart}`;
    }
    if (banner) banner.classList.remove('hidden');
  } catch (e) {
    // Im lặng khi offline/mất mạng
  }
}

function reloadToLatestVersion() {
  try {
    const u = new URL(window.location.href);
    u.searchParams.set('_v', _latestRemoteVersion || String(Date.now()));
    window.location.replace(u.toString());
  } catch (e) {
    window.location.reload();
  }
}

function dismissUpdateBanner() {
  if (_latestRemoteVersion) _dismissedVersion = _latestRemoteVersion;
  const banner = document.getElementById('appUpdateBanner');
  if (banner) banner.classList.add('hidden');
}

function initVersionChecker() {
  setTimeout(checkAppVersion, 3000);
  setInterval(checkAppVersion, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (Date.now() - _lastVersionCheckAt) > 120000) {
      checkAppVersion();
    }
  });
}

window.addEventListener('DOMContentLoaded', () => {
  bootAuthGate();
  initVersionChecker();
});
