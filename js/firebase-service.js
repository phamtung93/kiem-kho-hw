// Firebase Auth, Firestore Realtime Sync, Roles & Google Sheet Webhook
// === CẤU HÌNH FIREBASE ===
const DEFAULT_FIREBASE_CONFIG = {
  apiKey: "AIzaSyBdR76qxMaTHYhcvKrQJsJ7zWER3zaQxJc",
  authDomain: "kiem-kho-hw-ftel.firebaseapp.com",
  projectId: "kiem-kho-hw-ftel",
  storageBucket: "kiem-kho-hw-ftel.firebasestorage.app",
  messagingSenderId: "726958668619",
  appId: "1:726958668619:web:4f9c3605451abb0293c6ce"
};

const FB_CFG_STORAGE_KEY = 'kiemkho_dot2_fb_config_v1';
let fbApp = null;
let fbAuth = null;
let fbDb = null;
let unsubscribeChecks = null;
let currentUserEmail = '';
let currentUserRole = 'viewer'; // 'admin' | 'checker' | 'viewer'
let _appStarted = false;

function getActiveFirebaseConfig() {
  if (DEFAULT_FIREBASE_CONFIG.apiKey && DEFAULT_FIREBASE_CONFIG.projectId) {
    return DEFAULT_FIREBASE_CONFIG;
  }
  try {
    const saved = localStorage.getItem(FB_CFG_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && parsed.apiKey && parsed.projectId) return parsed;
    }
  } catch (e) {}
  return null;
}

function saveRuntimeFirebaseConfig() {
  const raw = (document.getElementById('firebaseConfigInput')?.value || '').trim();
  const errEl = document.getElementById('authError');
  try {
    const cfg = JSON.parse(raw);
    if (!cfg.apiKey || !cfg.projectId) throw new Error('Thiếu apiKey hoặc projectId');
    localStorage.setItem(FB_CFG_STORAGE_KEY, JSON.stringify(cfg));
    initFirebaseIfReady();
    if (errEl) errEl.classList.add('hidden');
    showToast('Đã lưu Firebase Config', 'Bây giờ anh có thể đăng nhập Email/Mật khẩu', true);
  } catch (e) {
    if (errEl) {
      errEl.innerText = 'JSON firebaseConfig không hợp lệ: ' + e.message;
      errEl.classList.remove('hidden');
    }
  }
}

function initFirebaseIfReady() {
  const cfg = getActiveFirebaseConfig();
  const box = document.getElementById('firebaseNotConfiguredBox');
  if (!cfg) {
    if (box) box.classList.remove('hidden');
    return false;
  }
  if (box) box.classList.add('hidden');
  if (!fbApp) {
    fbApp = firebase.initializeApp(cfg);
    fbAuth = firebase.auth();
    fbDb = firebase.firestore();
  }
  return true;
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function decryptObjectWithSecret(secret, payloadObj) {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error('Trình duyệt không hỗ trợ WebCrypto HTTPS.');
  }
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
  const aesKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: b64ToBytes(payloadObj.s), iterations: 100000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(payloadObj.i) },
    aesKey,
    b64ToBytes(payloadObj.c)
  );
  return JSON.parse(new TextDecoder().decode(plainBuf));
}

async function decryptPayloadWithSecret(secret) {
  return decryptObjectWithSecret(secret, ENC_PAYLOAD);
}

function updateHeaderUserUI() {
  const badge = document.getElementById('cloudStatusBadge');
  const roleEl = document.getElementById('userRoleBadge');
  const userMgmtBtn = document.getElementById('btnUserMgmt');
  const userMgmtMob = document.getElementById('btnUserMgmtMobile');
  if (userMgmtBtn) {
    if (currentUserRole === 'admin') userMgmtBtn.classList.remove('hidden');
    else userMgmtBtn.classList.add('hidden');
  }
  if (userMgmtMob) {
    if (currentUserRole === 'admin') userMgmtMob.classList.remove('hidden');
    else userMgmtMob.classList.add('hidden');
  }
  const adminFilterBar = document.getElementById('adminQuickFilterBar');
  if (adminFilterBar) {
    adminFilterBar.classList.toggle('hidden', currentUserRole !== 'admin');
  }
  if (badge) {
    badge.className = 'hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-950/80 text-emerald-300 border border-emerald-700 shrink-0';
    badge.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span> Cloud Live';
  }
  const roleTxt = currentUserRole === 'admin' ? 'ADMIN' : (currentUserRole === 'checker' ? 'KIỂM KÊ' : 'CHỈ XEM');
  if (roleEl) {
    roleEl.classList.remove('hidden');
    roleEl.innerText = `${currentUserEmail} (${roleTxt})`;
  }
  const mobUser = document.getElementById('mobileMenuUserInfo');
  if (mobUser) mobUser.innerText = `${currentUserEmail} (${roleTxt})`;
}

const EDIT_LOCK_TTL_MS = 5 * 60 * 1000;
let currentOpenModalKey = null;
let currentModalPhotos = [];
let editLockHeartbeatTimer = null;

function getActiveEditor(stObj) {
  if (!stObj || !stObj.editingBy) return '';
  if (!stObj.editingAtMs || (Date.now() - stObj.editingAtMs) > EDIT_LOCK_TTL_MS) return '';
  return stObj.editingBy;
}

function parseCheckDocState(d) {
  let tsText = '';
  if (d.checkedAt && typeof d.checkedAt.toDate === 'function') {
    const dt = d.checkedAt.toDate();
    tsText = dt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) + ' ' +
             dt.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
  }
  const editMs = (d.editingAt && typeof d.editingAt.toMillis === 'function') ? d.editingAt.toMillis() : (d.editingAtMs || 0);
  return {
    status: d.status || 'MISSING',
    note: d.note || '',
    checkedBy: d.checkedBy || '',
    checkedAtText: tsText,
    locked: !!d.locked,
    editingBy: (d.editingBy || '').toLowerCase(),
    editingAtMs: editMs,
    partChecks: d.partChecks || {},
    extraItems: Array.isArray(d.extraItems) ? d.extraItems : [],
    photoCount: Number(d.photoCount || 0)
  };
}

function startRealtimeChecksListener() {
  if (unsubscribeChecks) unsubscribeChecks();
  let isInitialSnap = true;
  const pendingSet = new Set();
  unsubscribeChecks = fbDb.collection('dot2_checks').onSnapshot((snap) => {
    let dataChanged = isInitialSnap;
    let pendingChanged = isInitialSnap;
    const applyDoc = (doc, isRemoved) => {
      const d = doc.data() || {};
      if (doc.id.startsWith('_pending_') || d._isPendingRequest) {
        const pEmail = (d.email || doc.id.replace(/^_pending_/, '')).toLowerCase();
        if (pEmail) {
          if (isRemoved) { if (pendingSet.delete(pEmail)) pendingChanged = true; }
          else { if (!pendingSet.has(pEmail)) { pendingSet.add(pEmail); pendingChanged = true; } }
        }
        return;
      }
      if (isRemoved) {
        if (doc.id in checkState) { delete checkState[doc.id]; dataChanged = true; }
        return;
      }
      const prev = checkState[doc.id];
      const next = parseCheckDocState(d);
      if (!prev || prev.status !== next.status || prev.note !== next.note ||
          prev.checkedBy !== next.checkedBy || prev.checkedAtText !== next.checkedAtText ||
          prev.locked !== next.locked || prev.editingBy !== next.editingBy ||
          prev.photoCount !== next.photoCount ||
          prev.extraItems.length !== next.extraItems.length ||
          JSON.stringify(prev.partChecks) !== JSON.stringify(next.partChecks) ||
          JSON.stringify(prev.extraItems) !== JSON.stringify(next.extraItems)) {
        dataChanged = true;
      }
      checkState[doc.id] = next;
    };

    if (isInitialSnap) {
      checkState = {};
      snap.forEach((doc) => applyDoc(doc, false));
      isInitialSnap = false;
    } else {
      snap.docChanges().forEach((chg) => applyDoc(chg.doc, chg.type === 'removed'));
    }

    if (pendingChanged) {
      window._pendingFromChecks = Array.from(pendingSet);
      if (typeof updateAdminPendingUI === 'function') updateAdminPendingUI();
    }
    if (dataChanged && !window._snapLsTimer) {
      window._snapLsTimer = setTimeout(() => {
        window._snapLsTimer = null;
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(checkState)); } catch (e) {}
      }, 2500);
    }
    if (_appStarted) {
      if (dataChanged) updateStats();
      if (currentOpenModalKey) {
        if (dataChanged) window._needsListRenderAfterModal = true;
        updateModalLockBanner(currentOpenModalKey);
      } else if (dataChanged) {
        debouncedRenderCases(300);
      }
    }
  }, (err) => {
    console.error('Firestore snapshot error:', err);
    showToast('Mất đồng bộ Cloud', err.message || 'Kiểm tra mạng hoặc Firestore Rules', false);
  });
}

let unsubscribeSelfRole = null;
let unsubscribePendingUsers = null;

window._pendingFromUsers = [];
window._pendingFromChecks = [];
let _prevPendingCount = -1;

function updateAdminPendingUI() {
  if (currentUserRole !== 'admin') return;
  const merged = Array.from(new Set([
    ...(window._pendingFromUsers || []),
    ...(window._pendingFromChecks || [])
  ])).filter(Boolean).sort();
  const cnt = merged.length;
  const badge = document.getElementById('pendingUsersBadge');
  const badgeMob = document.getElementById('pendingUsersBadgeMobile');
  const dotMob = document.getElementById('pendingUsersBadgeMobileDot');
  const txtCnt = cnt > 9 ? '9+' : String(cnt);
  if (badge) {
    badge.innerText = txtCnt;
    badge.classList.toggle('hidden', cnt === 0);
  }
  if (badgeMob) {
    badgeMob.innerText = txtCnt;
    badgeMob.classList.toggle('hidden', cnt === 0);
  }
  if (dotMob) {
    dotMob.classList.toggle('hidden', cnt === 0);
  }
  const banner = document.getElementById('adminPendingBanner');
  const txt = document.getElementById('adminPendingText');
  if (banner && txt) {
    banner.classList.toggle('hidden', cnt === 0);
    if (cnt > 0) {
      txt.innerText = `Có ${cnt} nhân sự mới chờ cấp quyền: ${merged.slice(0, 3).join(', ')}${cnt > 3 ? '...' : ''}`;
    }
  }
  if (cnt > 0 && (_prevPendingCount === -1 || cnt > _prevPendingCount)) {
    showToast('Nhân sự mới chờ duyệt', `${cnt} tài khoản đang chờ cấp quyền (${merged[0]})`, true);
  }
  _prevPendingCount = cnt;
}

function startPendingUsersListener() {
  if (!fbDb || currentUserRole !== 'admin' || unsubscribePendingUsers) return;
  unsubscribePendingUsers = fbDb.collection('users').where('role', '==', 'pending').onSnapshot((snap) => {
    const list = [];
    snap.forEach(doc => list.push(doc.id.toLowerCase()));
    window._pendingFromUsers = list;
    updateAdminPendingUI();
  }, () => {});
}

async function onFirebaseSignedIn(user) {
  currentUserEmail = (user.email || '').toLowerCase();
  let pendingRegBlocked = false;
  // 1. Lấy phân quyền từ collection users/{email}
  try {
    const uDoc = await fbDb.collection('users').doc(currentUserEmail).get();
    const roleVal = uDoc.exists && uDoc.data().role ? String(uDoc.data().role).toLowerCase() : '';
    if (roleVal && roleVal !== 'pending') {
      currentUserRole = roleVal;
    } else {
      currentUserRole = 'pending';
      let savedToUsers = false;
      try {
        await fbDb.collection('users').doc(currentUserEmail).set({
          role: 'pending',
          email: currentUserEmail,
          requestedAt: firebase.firestore.FieldValue.serverTimestamp(),
          lastSeenAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
        savedToUsers = true;
      } catch (regErr) {}
      if (!savedToUsers) {
        try {
          await fbDb.collection('dot2_checks').doc('_pending_' + currentUserEmail).set({
            _isPendingRequest: true,
            email: currentUserEmail,
            requestedAt: firebase.firestore.FieldValue.serverTimestamp()
          }, { merge: true });
        } catch (chkErr) {
          pendingRegBlocked = true;
        }
      }
    }
  } catch (e) {
    currentUserRole = 'pending';
  }

  if (currentUserRole === 'pending') {
    const authOv = document.getElementById('authGateOverlay');
    if (authOv) authOv.classList.add('hidden');
    const pendOv = document.getElementById('pendingApprovalOverlay');
    const pendTxt = document.getElementById('pendingUserEmailText');
    if (pendTxt) pendTxt.innerText = currentUserEmail;
    if (pendOv) {
      pendOv.classList.remove('hidden');
      if (pendingRegBlocked && pendTxt) {
        pendTxt.innerHTML = `${escapeHtml(currentUserEmail)} <span class="block mt-1 text-[11px] text-rose-600">(Firestore chặn tự ghi yêu cầu — hãy báo Admin thêm email này trong Quản lý User)</span>`;
      }
    }
    // Lắng nghe realtime: ngay khi Admin đổi role từ 'pending' sang quyền thật -> tự mở khóa
    if (unsubscribeSelfRole) unsubscribeSelfRole();
    unsubscribeSelfRole = fbDb.collection('users').doc(currentUserEmail).onSnapshot((doc) => {
      const r = doc.exists && doc.data().role ? String(doc.data().role).toLowerCase() : 'pending';
      if (r && r !== 'pending') {
        if (unsubscribeSelfRole) { unsubscribeSelfRole(); unsubscribeSelfRole = null; }
        if (pendOv) pendOv.classList.add('hidden');
        onFirebaseSignedIn(user);
      }
    });
    return;
  }

  // 2. Lấy khóa giải mã dữ liệu từ Firestore dot2_config/app
  const cfgDoc = await fbDb.collection('dot2_config').doc('app').get();
  if (!cfgDoc.exists || !cfgDoc.data().decryptSecret) {
    throw new Error('Thiếu document dot2_config/app { decryptSecret } trên Firestore.');
  }
  const cfgData = cfgDoc.data() || {};
  window.googleSheetWebhookUrl = (cfgData.googleSheetWebhookUrl || '').trim();
  window.googleSheetSecret = (cfgData.googleSheetSecret || '').trim();
  enableIpDwdm = Boolean(cfgData.enableIpDwdm);
  RAW_CASES = await decryptObjectWithSecret(cfgData.decryptSecret, ENC_PAYLOAD);
  if (typeof ENC_XLS_ACTUALS !== 'undefined' && ENC_XLS_ACTUALS && ENC_XLS_ACTUALS.c) {
    XLS_BOX_ACTUALS = await decryptObjectWithSecret(cfgData.decryptSecret, ENC_XLS_ACTUALS);
  }
  reconcilePowerHcmMaster(RAW_CASES);

  const overlay = document.getElementById('authGateOverlay');
  if (overlay) overlay.classList.add('hidden');
  updateHeaderUserUI();
  applyCategoryVisibilityUI();
  setupStickyBarObserver();
  startConfigRealtimeListener();
  startPendingUsersListener();
  startRealtimeChecksListener();

  if (!_appStarted) {
    _appStarted = true;
    init();
  }
}

async function handleAuthLogin(ev) {
  if (ev) ev.preventDefault();
  const email = (document.getElementById('authUser').value || '').trim();
  const pass = document.getElementById('authPass').value || '';
  const errEl = document.getElementById('authError');
  const btn = document.getElementById('authSubmitBtn');
  if (errEl) errEl.classList.add('hidden');

  if (!initFirebaseIfReady()) {
    if (errEl) {
      errEl.innerText = 'Vui lòng nhập firebaseConfig trước khi đăng nhập.';
      errEl.classList.remove('hidden');
    }
    return false;
  }

  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>Đang xác thực...</span>'; }
  try {
    const cred = await fbAuth.signInWithEmailAndPassword(email, pass);
    await onFirebaseSignedIn(cred.user);
  } catch (err) {
    if (errEl) {
      errEl.innerText = err.message || 'Đăng nhập thất bại!';
      errEl.classList.remove('hidden');
    }
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-lock-open"></i><span>Đăng Nhập Cloud</span>'; }
  }
  return false;
}

async function handleGoogleLogin() {
  const errEl = document.getElementById('authError');
  const btn = document.getElementById('googleSignInBtn');
  if (errEl) errEl.classList.add('hidden');
  if (!initFirebaseIfReady()) {
    if (errEl) { errEl.innerText = 'Vui lòng nhập firebaseConfig trước.'; errEl.classList.remove('hidden'); }
    return;
  }
  // Cảnh báo nếu đang mở trong In-App Browser (Zalo/FB/Telegram...) vì Google chặn OAuth
  const ua = navigator.userAgent || '';
  const isInApp = /FBAN|FBAV|Zalo|Telegram|Line\/|Instagram|MicroMessenger|wv\)/i.test(ua);
  if (isInApp) {
    if (errEl) {
      errEl.innerHTML = 'Trình duyệt trong app (Zalo/FB/Telegram) bị Google chặn đăng nhập. Vui lòng bấm menu góc phải → <b>Mở bằng Safari / Chrome</b>.';
      errEl.classList.remove('hidden');
    }
    return;
  }

  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>Đang xác thực Google...</span>'; }
  try {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      // Dùng signInWithPopup cho cả Desktop và iOS Safari (tránh lỗi Safari ITP chặn signInWithRedirect cross-domain)
      const cred = await fbAuth.signInWithPopup(provider);
      await onFirebaseSignedIn(cred.user);
    } catch (popErr) {
      const code = popErr && popErr.code ? popErr.code : '';
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        await fbAuth.signInWithRedirect(provider);
        return;
      }
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        throw new Error('Bạn đã đóng cửa sổ đăng nhập Google. Vui lòng thử lại (nếu Safari hỏi "Cho phép cửa sổ bật lên", hãy chọn Cho phép).');
      }
      throw popErr;
    }
  } catch (err) {
    if (errEl) {
      errEl.innerText = err.message || 'Đăng nhập Google thất bại!';
      errEl.classList.remove('hidden');
    }
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-brands fa-google text-rose-500"></i><span>Đăng nhập bằng Google</span>'; }
  }
}

let enableIpDwdm = false;
let unsubscribeAppConfig = null;

function setGlobalBusy(busy, text = 'Đang xử lý...') {
  const wrap = document.getElementById('globalProgressWrap');
  const txtEl = document.getElementById('globalBusyText');
  if (!wrap) return;
  if (busy) {
    if (txtEl) {
      const sp = txtEl.querySelector('span');
      if (sp) sp.innerText = text;
    }
    wrap.classList.remove('hidden');
  } else {
    wrap.classList.add('hidden');
  }
}

async function withBtnBusy(btn, busyLabel, fn) {
  const origHtml = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1"></i>${escapeHtml(busyLabel)}`;
  }
  try {
    return await fn();
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }
}


function reconcilePowerHcmMaster(cases) {
  if (!Array.isArray(cases) || typeof XLS_BOX_ACTUALS === 'undefined') return;
  const byBox = {};
  cases.forEach(c => {
    if (c && c.category === 'POWER' && c.box_name) {
      byBox[String(c.box_name).trim()] = c;
    }
  });

  Object.keys(XLS_BOX_ACTUALS).forEach(boxName => {
    const m = XLS_BOX_ACTUALS[boxName];
    if (!m || !Array.isArray(m.items)) return;
    const mappedItems = m.items.map(it => ({
      model: it.m || it.p || '',
      part_no: it.p || '',
      desc: it.d || '',
      qty: Number(it.q || 0),
      uom: it.u || 'PCS',
      sn: it.sn || '',
      alt_sn: '',
      ax: it.ax || 'TRONG ANNEX'
    }));

    const existing = byBox[boxName];
    if (existing) {
      existing.bbnt_items_ref = Array.isArray(existing.items) ? existing.items : [];
      existing.items = mappedItems;
      const curSt = String(existing.station || '').trim();
      if (!curSt || curSt === 'HCM' || /vật tư dùng chung/i.test(curSt)) {
        existing.station = m.site;
        existing.label_code = m.site;
      }
      existing.site_src = m.site_src || '';
      existing.bbnt_site = m.bbnt_site || 'Không có';
      existing.pl_note = m.pl_note || 'Không có';
      existing.is_shared = Boolean(m.is_shared);
      existing.shared_group = m.shared_group || '';
      existing.shared_cns = Array.isArray(m.shared_cns) ? m.shared_cns : [];
      existing.ax = m.ax || 'TRONG ANNEX';
      existing.pl_no = m.pl || '';
      existing.pl_case = m.c || '';
      existing.is_from_pl_only = false;
    } else {
      cases.push({
        category: 'POWER',
        case_no: 'PL-' + boxName,
        box_name: boxName,
        station: m.site,
        label_code: m.site,
        note: m.pl_note || m.site,
        pw_sublot: 'HCM',
        bbnt_file: 'Thiếu trên BBNT (Lấy từ PL + Annex)',
        bbnt_sheet: m.site,
        bbnt_muc: m.ax || '',
        bbnt_refs: [],
        bbnt_items_ref: [],
        site_src: m.site_src || '',
        bbnt_site: m.bbnt_site || 'Không có',
        pl_note: m.pl_note || 'Không có',
        is_shared: Boolean(m.is_shared),
        shared_group: m.shared_group || '',
        shared_cns: Array.isArray(m.shared_cns) ? m.shared_cns : [],
        ax: m.ax || 'TRONG ANNEX',
        pl_no: m.pl || '',
        pl_case: m.c || '',
        is_from_pl_only: true,
        items: mappedItems
      });
    }
  });

  // Đảm bảo mỗi Box có 1 key duy nhất (tránh trùng Case #1..#5 giữa SDPA0013H và SDPA2353H)
  const seenKeys = new Set();
  cases.forEach((c, idx) => {
    if (!c) return;
    const baseKey = c.category + '__' + c.case_no;
    if (seenKeys.has(baseKey)) {
      const uniq = (c.box_name && String(c.box_name).trim()) || ('DUP_' + idx);
      c._caseKey = c.category + '__BOX_' + uniq;
    } else {
      seenKeys.add(baseKey);
    }
  });
}

function getActiveSourceCases() {
  return enableIpDwdm ? RAW_CASES : RAW_CASES.filter(c => c.category === 'POWER');
}

function applyCategoryVisibilityUI() {
  const ipBtn = document.getElementById('btnCatIP');
  const wdmBtn = document.getElementById('btnCatWDM');
  const allBtn = document.getElementById('btnViewAllCats');
  if (ipBtn) ipBtn.classList.toggle('hidden', !enableIpDwdm);
  if (wdmBtn) wdmBtn.classList.toggle('hidden', !enableIpDwdm);
  if (allBtn) allBtn.classList.toggle('hidden', !enableIpDwdm);
  if (!enableIpDwdm && (activeCategory === 'IP' || activeCategory === 'WDM')) {
    activeCategory = 'ALL';
  }
}

function startConfigRealtimeListener() {
  if (!fbDb || unsubscribeAppConfig) return;
  unsubscribeAppConfig = fbDb.collection('dot2_config').doc('app').onSnapshot((doc) => {
    if (!doc.exists) return;
    const d = doc.data() || {};
    window.googleSheetWebhookUrl = (d.googleSheetWebhookUrl || '').trim();
    window.googleSheetSecret = (d.googleSheetSecret || '').trim();
    const nextIpDwdm = Boolean(d.enableIpDwdm);
    if (nextIpDwdm !== enableIpDwdm) {
      enableIpDwdm = nextIpDwdm;
      applyCategoryVisibilityUI();
      populateSiteFilter();
      updateStats();
      renderCases();
    }
  });
}

let _stickyObserver = null;
let _headerResizeObserver = null;

function setupStickyBarObserver() {
  const sentinel = document.getElementById('stickySentinel');
  const bar = document.getElementById('stickyControlBar');
  const topBtn = document.getElementById('btnScrollTopQuick');
  const headerWrap = document.getElementById('topStickyHeaderWrap');
  const progressWrap = document.getElementById('globalProgressWrap');
  if (!sentinel || !bar) return;

  const syncStickyOffset = () => {
    const h = headerWrap ? Math.ceil(headerWrap.getBoundingClientRect().height) : 46;
    const barTop = h + 2;
    bar.style.top = `${barTop}px`;
    if (progressWrap) progressWrap.style.top = `${h}px`;
    if (typeof IntersectionObserver !== 'undefined') {
      if (_stickyObserver) _stickyObserver.disconnect();
      _stickyObserver = new IntersectionObserver((entries) => {
        const stuck = !entries[0].isIntersecting;
        bar.classList.toggle('is-stuck', stuck);
        if (topBtn) topBtn.classList.toggle('hidden', !stuck);
      }, { threshold: 0, rootMargin: `-${barTop}px 0px 0px 0px` });
      _stickyObserver.observe(sentinel);
    }
  };

  syncStickyOffset();
  if (headerWrap && typeof ResizeObserver !== 'undefined') {
    if (_headerResizeObserver) _headerResizeObserver.disconnect();
    _headerResizeObserver = new ResizeObserver(syncStickyOffset);
    _headerResizeObserver.observe(headerWrap);
  }
}

function openUserMgmtModal() {
  if (currentUserRole !== 'admin') return;
  const gsInp = document.getElementById('gsWebhookInput');
  if (gsInp) gsInp.value = window.googleSheetWebhookUrl || '';
  const toggle = document.getElementById('enableIpDwdmToggle');
  if (toggle) toggle.checked = enableIpDwdm;
  document.getElementById('userMgmtModal').classList.remove('hidden');
  loadUsersList();
}

async function saveCategorySettings(btn) {
  if (currentUserRole !== 'admin' || !fbDb) return;
  const toggle = document.getElementById('enableIpDwdmToggle');
  const val = Boolean(toggle && toggle.checked);
  await withBtnBusy(btn, 'Đang lưu...', async () => {
    setGlobalBusy(true, 'Đang lưu cấu hình phạm vi...');
    try {
      await fbDb.collection('dot2_config').doc('app').set({ enableIpDwdm: val }, { merge: true });
      enableIpDwdm = val;
      applyCategoryVisibilityUI();
      populateSiteFilter();
      updateStats();
      renderCases();
      showToast('Đã cập nhật phạm vi hiển thị', val ? 'Đang bật Power + IP + DWDM' : 'Chỉ hiển thị lô Power', true);
    } catch (e) {
      showToast('Lỗi lưu phạm vi', e.message || String(e), false);
    } finally {
      setGlobalBusy(false);
    }
  });
}

async function saveGoogleSheetWebhook(btn) {
  if (currentUserRole !== 'admin' || !fbDb) return;
  const url = (document.getElementById('gsWebhookInput').value || '').trim();
  await withBtnBusy(btn, 'Đang lưu...', async () => {
    setGlobalBusy(true, 'Đang lưu link Google Sheet...');
    try {
      await fbDb.collection('dot2_config').doc('app').set({ googleSheetWebhookUrl: url }, { merge: true });
      window.googleSheetWebhookUrl = url;
      showToast('Đã lưu link Google Sheet Sync', url ? 'Tự động đồng bộ Lô Power khi check' : 'Đã tắt đồng bộ', true);
    } catch (e) {
      showToast('Lỗi lưu Webhook', e.message, false);
    } finally {
      setGlobalBusy(false);
    }
  });
}

async function syncBoxToGoogleSheet(key, showFeedback = false, preloadedPhotos = null) {
  const webhookUrl = (window.googleSheetWebhookUrl || '').trim();
  if (!webhookUrl) return;
  const c = RAW_CASES.find(x => getCaseKey(x) === key);
  if (!c || c.category !== 'POWER') return; // Chỉ đồng bộ phần POWER
  let st = checkState[key] || { status: 'MISSING', note: '' };
  if (fbDb) {
    try {
      const doc = await fbDb.collection('dot2_checks').doc(key).get();
      if (doc.exists) {
        const d = doc.data() || {};
        st = {
          status: d.status || 'MISSING',
          note: d.note || '',
          checkedBy: d.checkedBy || '',
          checkedAtText: d.checkedAt && d.checkedAt.toDate ? d.checkedAt.toDate().toLocaleString('vi-VN') : (st.checkedAtText || ''),
          partChecks: d.partChecks || {},
          extraItems: Array.isArray(d.extraItems) ? d.extraItems : [],
          photoCount: Number(d.photoCount || 0)
        };
      }
    } catch (e) {}
  }
  let photos = [];
  let photoMetas = [];
  const appendPhotoMeta = (pd) => {
    if (pd && pd.dataUrl) {
      photos.push(pd.dataUrl);
      photoMetas.push({
        scope: pd.scope || 'BOX',
        refIndex: Number(pd.refIndex ?? -1),
        refLabel: pd.refLabel || '',
        note: pd.note || '',
        stampedAt: pd.stampedAt || '',
        uploadedBy: pd.uploadedBy || ''
      });
    }
  };
  if (Array.isArray(preloadedPhotos)) {
    preloadedPhotos.forEach(appendPhotoMeta);
  } else if (fbDb) {
    try {
      const snap = await fbDb.collection('dot2_checks').doc(key).collection('photos').orderBy('uploadedAt', 'asc').get();
      snap.forEach(doc => appendPhotoMeta(doc.data()));
    } catch (e) {}
  }
  const payload = {
    secret: window.googleSheetSecret || '',
    boxName: c.box_name || '',
    caseNo: c.case_no || '',
    plNo: c.pl_no || '',
    plCase: c.pl_case || '',
    station: c.station || '',
    annexStatus: c.ax || 'TRONG ANNEX',
    siteSource: c.site_src || '',
    bbntSite: c.bbnt_site || '',
    plNote: c.pl_note || '',
    isShared: Boolean(c.is_shared),
    sharedGroup: c.shared_group || '',
    sharedCns: Array.isArray(c.shared_cns) ? c.shared_cns : [],
    isFromPlOnly: Boolean(c.is_from_pl_only),
    status: st.status || 'MISSING',
    note: st.note || '',
    checkedBy: st.checkedBy || currentUserEmail || '',
    checkedAtText: st.checkedAtText || new Date().toLocaleString('vi-VN'),
    partChecks: st.partChecks || {},
    extraItems: st.extraItems || [],
    items: (c.items || []).map(it => ({
      model: it.model || '',
      part_no: it.part_no || '',
      desc: it.desc || '',
      qty: it.qty || '',
      uom: it.uom || '',
      sn: it.sn || '',
      ax: it.ax || 'TRONG ANNEX'
    })),
    photos,
    photoMetas
  };
  try {
    await fetch(webhookUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    if (showFeedback) {
      showToast('Đã đồng bộ Google Sheet', `Box ${c.box_name || key} (${payload.status})`, true);
    }
    return true;
  } catch (e) {
    console.warn('Google Sheet sync error:', e);
    if (showFeedback) {
      showToast('Lỗi đồng bộ Sheet', e.message || String(e), false);
    }
    return false;
  }
}

async function syncAllPowerToGoogleSheet() {
  const webhookUrl = (window.googleSheetWebhookUrl || '').trim();
  if (!webhookUrl) {
    showToast('Chưa gắn link Apps Script', 'Admin vào Quản lý User để dán link Apps Script Web App trước', false);
    return;
  }
  const powerChecked = RAW_CASES.filter(c => c.category === 'POWER' && checkState[getCaseKey(c)] && checkState[getCaseKey(c)].status !== 'MISSING');
  if (powerChecked.length === 0) {
    showToast('Chưa có kiện Power nào được check', 'Hãy kiểm kê ít nhất 1 kiện Power trước', false);
    return;
  }
  closeExportModal();
  setGlobalBusy(true, `Đang đồng bộ Sheet (0/${powerChecked.length})...`);
  showToast('Đang đồng bộ lên Google Sheet...', `Đang đẩy ${powerChecked.length} kiện Power + ảnh`, true);
  let done = 0;
  let errCount = 0;
  try {
    for (const c of powerChecked) {
      try {
        await syncBoxToGoogleSheet(getCaseKey(c));
      } catch (e) {
        errCount++;
      }
      done++;
      setGlobalBusy(true, `Đang đồng bộ Sheet (${done}/${powerChecked.length})...`);
    }
    if (errCount > 0) {
      showToast('Đồng bộ xong (có lỗi)', `Gửi ${done - errCount}/${powerChecked.length} kiện, lỗi ${errCount}`, false);
    } else {
      showToast('Hoàn tất đồng bộ Google Sheet', `Đã gửi ${done}/${powerChecked.length} kiện Power`, true);
    }
  } finally {
    setGlobalBusy(false);
  }
}

function closeUserMgmtModal() {
  document.getElementById('userMgmtModal').classList.add('hidden');
}

async function loadUsersList() {
  const tbody = document.getElementById('userMgmtList');
  if (!tbody || !fbDb) return;
  tbody.innerHTML = '<tr><td colspan="3" class="px-3 py-4 text-center text-slate-400"><i class="fa-solid fa-spinner fa-spin mr-1"></i>Đang tải...</td></tr>';
  try {
    const snap = await fbDb.collection('users').get();
    const byEmail = {};
    snap.forEach(doc => {
      const em = doc.id.toLowerCase();
      byEmail[em] = { email: em, role: (doc.data() && doc.data().role) || 'pending' };
    });
    (window._pendingFromChecks || []).forEach(em => {
      if (em && !byEmail[em]) {
        byEmail[em] = { email: em, role: 'pending' };
      }
    });
    const rows = Object.values(byEmail);
    rows.sort((a, b) => {
      if (a.role === 'pending' && b.role !== 'pending') return -1;
      if (a.role !== 'pending' && b.role === 'pending') return 1;
      return a.email.localeCompare(b.email);
    });
    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="3" class="px-3 py-4 text-center text-slate-400">Chưa có user nào</td></tr>';
      return;
    }
    tbody.innerHTML = rows.map(u => {
      const isPend = u.role === 'pending';
      return `
      <tr class="${isPend ? 'bg-amber-50/90' : ''}">
        <td class="px-3 py-2 font-mono text-[11px] break-all">
          ${escapeHtml(u.email)}
          ${isPend ? '<span class="ml-1 px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 border border-rose-300 text-[9px] font-bold">Chờ duyệt</span>' : ''}
        </td>
        <td class="px-3 py-2">
          <div class="flex items-center gap-1">
            <select onchange="updateUserRole('${escapeHtml(u.email)}', this.value)" class="px-2 py-1 border ${isPend ? 'border-amber-400 bg-white' : 'border-slate-300 bg-white'} rounded text-[11px] font-semibold">
              ${isPend ? '<option value="pending" selected>Chờ duyệt</option>' : ''}
              <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>admin</option>
              <option value="checker" ${u.role === 'checker' ? 'selected' : ''}>checker</option>
              <option value="viewer" ${u.role === 'viewer' ? 'selected' : ''}>viewer</option>
            </select>
            ${isPend ? `<button type="button" onclick="updateUserRole('${escapeHtml(u.email)}', 'checker').then(() => loadUsersList())" class="px-1.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[10px] font-bold shrink-0" title="Duyệt nhanh Kiểm kê">Duyệt</button>` : ''}
          </div>
        </td>
        <td class="px-3 py-2 text-right">
          ${u.email === currentUserEmail ? '<span class="text-[10px] text-slate-400">Bạn</span>' : `
            <button onclick="deleteUserRole('${escapeHtml(u.email)}')" class="text-rose-500 hover:text-rose-700 p-1" title="Xóa">
              <i class="fa-solid fa-trash"></i>
            </button>
          `}
        </td>
      </tr>
    `;
    }).join('');
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="3" class="px-3 py-4 text-center text-rose-600">${escapeHtml(e.message)}</td></tr>`;
  }
}

async function handleAddUserRole(ev) {
  if (ev) ev.preventDefault();
  if (currentUserRole !== 'admin') return false;
  const email = (document.getElementById('newUserEmail').value || '').trim().toLowerCase();
  const role = document.getElementById('newUserRole').value || 'checker';
  if (!email) return false;
  try {
    await fbDb.collection('users').doc(email).set({ role, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
    try { await fbDb.collection('dot2_checks').doc('_pending_' + email).delete(); } catch (e) {}
    document.getElementById('newUserEmail').value = '';
    showToast('Đã cấp quyền', `${email} → ${role}`, true);
    loadUsersList();
  } catch (e) {
    showToast('Lỗi phân quyền', e.message, false);
  }
  return false;
}

async function updateUserRole(email, role) {
  if (currentUserRole !== 'admin') return;
  try {
    await fbDb.collection('users').doc(email).set({ role, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
    if (role !== 'pending') {
      try { await fbDb.collection('dot2_checks').doc('_pending_' + email).delete(); } catch (e) {}
    }
    showToast('Đã cập nhật quyền', `${email} → ${role}`, true);
  } catch (e) {
    showToast('Lỗi cập nhật', e.message, false);
  }
}

async function deleteUserRole(email) {
  if (currentUserRole !== 'admin' || email === currentUserEmail) return;
  if (!confirm(`Xóa quyền của ${email}?`)) return;
  try {
    await fbDb.collection('users').doc(email).delete();
    showToast('Đã xóa quyền', email, true);
    loadUsersList();
  } catch (e) {
    showToast('Lỗi xóa', e.message, false);
  }
}

async function logoutAuth() {
  if (currentOpenModalKey) await releaseEditLock(currentOpenModalKey);
  if (unsubscribeChecks) { unsubscribeChecks(); unsubscribeChecks = null; }
  if (unsubscribeSelfRole) { unsubscribeSelfRole(); unsubscribeSelfRole = null; }
  if (unsubscribePendingUsers) { unsubscribePendingUsers(); unsubscribePendingUsers = null; }
  if (fbAuth) { try { await fbAuth.signOut(); } catch (e) {} }
  location.reload();
}

function showAuthLoading(show, text = 'Đang kiểm tra đăng nhập...') {
  const loadingBox = document.getElementById('authLoadingBox');
  const formBox = document.getElementById('authLoginForm');
  const loadingTxt = document.getElementById('authLoadingText');
  if (loadingTxt && text) loadingTxt.innerText = text;
  if (loadingBox) loadingBox.classList.toggle('hidden', !show);
  if (formBox) formBox.classList.toggle('hidden', show);
}

function bootAuthGate() {
  if (!initFirebaseIfReady()) {
    showAuthLoading(false);
    return;
  }
  showAuthLoading(true, 'Đang kiểm tra đăng nhập...');

  fbAuth.getRedirectResult().catch((e) => {
    showAuthLoading(false);
    const errEl = document.getElementById('authError');
    if (errEl && e && e.message) {
      errEl.innerText = e.message;
      errEl.classList.remove('hidden');
    }
  });

  fbAuth.onAuthStateChanged(async (user) => {
    if (user) {
      showAuthLoading(true, 'Đang tải dữ liệu kiểm kho Cloud...');
      try {
        await onFirebaseSignedIn(user);
      } catch (e) {
        showAuthLoading(false);
        const errEl = document.getElementById('authError');
        if (errEl) {
          errEl.innerText = e.message || 'Lỗi khởi tạo dữ liệu Cloud';
          errEl.classList.remove('hidden');
        }
      }
    } else {
      showAuthLoading(false);
    }
  });
}

let checkState = {};
let undoStack = [];
let redoStack = [];
const MAX_HISTORY = 30;
let isApplyingHistory = false;
let floatingBarTimeout = null;
let activeCategory = 'ALL';
let html5QrCodeScanner = null;
let audioCtx = null;

function playBeep(success = true) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    if (success) {
      osc.frequency.setValueAtTime(1760, audioCtx.currentTime);
      gain.gain.setValueAtTime(0.25, audioCtx.currentTime);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.12);
    } else {
      osc.frequency.setValueAtTime(440, audioCtx.currentTime);
      gain.gain.setValueAtTime(0.3, audioCtx.currentTime);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.3);
    }
    if (navigator.vibrate) navigator.vibrate(success ? 80 : [100, 50, 100]);
  } catch (e) {
    console.log('Audio feedback error', e);
  }
}

function showToast(title, msg, isSuccess = true) {
  const toast = document.getElementById('toastNotification');
  const icon = document.getElementById('toastIcon');
  document.getElementById('toastTitle').innerText = title;
  document.getElementById('toastMsg').innerText = msg;

  if (isSuccess) {
    icon.className = 'w-9 h-9 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center text-base font-bold shrink-0';
    icon.innerHTML = '<i class="fa-solid fa-check"></i>';
  } else {
    icon.className = 'w-9 h-9 rounded-full bg-rose-500/20 text-rose-400 flex items-center justify-center text-base font-bold shrink-0';
    icon.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i>';
  }

  toast.classList.remove('translate-y-[-120px]', 'opacity-0');
  toast.classList.add('translate-y-0', 'opacity-100');

  setTimeout(() => {
    toast.classList.add('translate-y-[-120px]', 'opacity-0');
    toast.classList.remove('translate-y-0', 'opacity-100');
  }, 2600);
}


// ==========================================
// PERSISTENT STORAGE & UNDO/REDO ARCHITECTURE
// ==========================================

