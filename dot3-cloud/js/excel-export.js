// Excel Export & Summary Reports (ExcelJS lazy-loaded only on demand)
let _excelJsLoadPromise = null;
function ensureExcelJsLoaded() {
  if (typeof ExcelJS !== 'undefined') return Promise.resolve();
  if (_excelJsLoadPromise) return _excelJsLoadPromise;
  showToast('Đang tải công cụ Excel...', 'Chỉ tải 1 lần khi anh bấm Xuất', true);
  _excelJsLoadPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      _excelJsLoadPromise = null;
      reject(new Error('Không tải được thư viện ExcelJS (kiểm tra mạng).'));
    };
    document.head.appendChild(s);
  });
  return _excelJsLoadPromise;
}

async function fetchFullBoxPhotosForExport(k) {
  const boxRef = fbDb.collection(CHECKS_COL).doc(k);
  const snap = await boxRef.collection('photos').orderBy('uploadedAt', 'asc').get();
  const fullCol = boxRef.collection('photo_full');
  const arr = [];
  for (const doc of snap.docs) {
    const pd = doc.data() || {};
    let fullUrl = pd.dataUrl || '';
    if (!fullUrl && pd.hasFull) {
      try {
        const fDoc = await fullCol.doc(doc.id).get();
        if (fDoc.exists && fDoc.data() && fDoc.data().dataUrl) fullUrl = fDoc.data().dataUrl;
      } catch (e) {}
    }
    if (!fullUrl) fullUrl = pd.thumbDataUrl || '';
    if (fullUrl) {
      arr.push({
        dataUrl: fullUrl,
        scope: pd.scope || 'BOX',
        refIndex: Number(pd.refIndex ?? -1),
        refLabel: pd.refLabel || ''
      });
    }
  }
  return arr;
}

function openExportModal() {
  document.getElementById('exportModal').classList.remove('hidden');
}

function closeExportModal() {
  document.getElementById('exportModal').classList.add('hidden');
}

async function exportPowerOriginalExcel() {
  try {
    await ensureExcelJsLoaded();
    showToast('Đang xuất Form PL Gốc (Power)...', 'Loại DWDM & IP, giữ cấu trúc A..P và nhúng ảnh', true);

    const now = new Date();
    const dateStr = now.toLocaleDateString('vi-VN').replace(/\//g, '-');
    const powerCases = RAW_CASES.filter(x => x.category === 'POWER').slice().sort((a, b) => {
      const fa = (a.bbnt_file || '') + '|' + (a.bbnt_sheet || '') + '|' + (a.bbnt_muc || '');
      const fb = (b.bbnt_file || '') + '|' + (b.bbnt_sheet || '') + '|' + (b.bbnt_muc || '');
      return fa.localeCompare(fb, 'vi', { numeric: true }) || (Number(a.case_no) - Number(b.case_no));
    });

    const photosByBox = {};
    if (fbDb) {
      const keysWithPhotos = powerCases.map(c => getCaseKey(c)).filter(k => checkState[k] && checkState[k].photoCount > 0);
      await Promise.all(keysWithPhotos.map(async (k) => {
        try {
          const arr = await fetchFullBoxPhotosForExport(k);
          if (arr.length > 0) photosByBox[k] = arr;
        } catch (e) {}
      }));
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = 'FTEL Dong Kiem Cloud (Power PL)';
    wb.created = now;

    // Sheet 1: HỒ CHÍ MINH (A..P theo file gốc + Q..X kết quả kiểm + Y+ Ảnh)
    const ws = wb.addWorksheet('HỒ CHÍ MINH');
    ws.addRow(['PHỤ LỤC 1 BIÊN BẢN NGHIỆM THU THIẾT BỊ, VẬT TƯ, HÀNG HÓA THIẾT BỊ NGUỒN (CHỈ LÔ POWER)']);
    ws.getRow(1).font = { bold: true, size: 12 };
    const maxPhotos = Math.max(1, ...powerCases.map(c => (photosByBox[getCaseKey(c)] || []).length));
    const headers = [
      'STT', 'Kí, mã hiệu', 'Mô tả', 'Đơn vị tính', 'QTY', 'Hãng / Xuất xứ',
      'Số Serial Number', 'Điểm lắp (Site)', 'Contract No', 'P/L No', 'Pallet / Case No',
      'Box Name', 'Container No', 'Vận đơn', 'Ghi chú', 'Nhân sự',
      'Trạng thái Box', 'Check Vật Tư', 'SL Thực Tế', 'SN Thực Tế',
      'Vật Tư Ngoài PL', 'Ghi Chú Kiểm Kê', 'Người Check', 'Thời Gian',
      'Phân Loại Annex', 'Nguồn Map Site / Gộp Box'
    ];
    for (let p = 0; p < maxPhotos; p++) headers.push(`Ảnh ${p + 1}`);
    const hdrRow = ws.addRow(headers);
    hdrRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    hdrRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    hdrRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    hdrRow.height = 26;
    ws.views = [{ state: 'frozen', ySplit: 2 }];

    const widths = [10, 20, 34, 10, 8, 15, 24, 24, 16, 22, 14, 16, 15, 14, 20, 16, 15, 16, 10, 22, 28, 26, 20, 16, 20, 34];
    for (let p = 0; p < maxPhotos; p++) widths.push(18);
    ws.columns = widths.map(w => ({ width: w }));

    powerCases.forEach(c => {
      const key = getCaseKey(c);
      const meta = getBoxSummaryMeta(c);
      const stObj = checkState[key] || { status: 'MISSING', note: '' };
      const statusText = stObj.status === 'OK' ? 'ĐÃ CHECK' : (stObj.status === 'ISSUE' ? 'GHI NHẬN LỖI' : 'CHƯA KIỂM');
      const partChecks = stObj.partChecks || {};
      const extraItems = Array.isArray(stObj.extraItems) ? stObj.extraItems : [];
      const extraSummary = extraItems.map(ex => `${ex.model || 'Vật tư'} (SN: ${ex.sn || '—'}, SL: ${ex.qty || 1}${ex.note ? ', ' + ex.note : ''})`).join('\n');
      const boxPhotos = photosByBox[key] || [];
      const items = (c.items && c.items.length > 0) ? c.items : [{ model: '', part_no: '', desc: '', qty: '', uom: '', sn: '' }];

      items.forEach((it, idx) => {
        const plQty = Number(it.qty || 1);
        const pc = getNormalizedPartState(partChecks[idx], plQty);
        const presentTxt = pc.status === 'ISSUE'
          ? `THIẾU / SAI (${pc.actualQty}/${plQty})`
          : (pc.status === 'OK' ? 'ĐỦ' : (stObj.status === 'OK' ? 'CÓ' : 'CHƯA KIỂM'));
        const partNoteMerged = [pc.note ? `[Part #${idx + 1}] ${pc.note}` : '', idx === 0 ? (stObj.note || '') : ''].filter(Boolean).join('\n');

        const srcSiteNote = c.is_shared ? `DÙNG CHUNG: ${c.shared_group || ''}` : (c.site_src || '');
        const annexItemTag = it.ax || c.ax || 'TRONG ANNEX';
        const row = ws.addRow([
          meta.bbntMuc || (c.is_from_pl_only ? 'Thiếu BBNT' : ''),
          it.model || it.part_no || '',
          it.desc || '',
          it.uom || 'pcs',
          plQty,
          'Huawei / Trung Quốc',
          it.sn || '',
          meta.site || meta.station || '',
          c.contract_no || '0Y07042600100S',
          c.pl_no || '',
          c.pl_case || c.case_no || '',
          c.box_name || '',
          c.container_no || '',
          c.bl_no || '',
          idx === 0 ? (stObj.note || '') : '',
          idx === 0 ? (stObj.checkedBy || '') : '',
          statusText,
          presentTxt,
          pc.actualQty,
          pc.actualSn || '',
          idx === 0 ? extraSummary : '',
          partNoteMerged,
          idx === 0 ? (stObj.checkedBy || '') : '',
          idx === 0 ? (stObj.checkedAtText || '') : '',
          annexItemTag,
          idx === 0 ? srcSiteNote : ''
        ]);
        row.alignment = { vertical: 'top', wrapText: true };
        // Nhúng ảnh đúng dòng: ảnh ISSUE của part idx trên dòng part idx; ảnh BOX tổng quan trên dòng idx === 0
        const rowPhotos = [
          ...(idx === 0 ? boxPhotos.filter(p => p.scope === 'BOX') : []),
          ...boxPhotos.filter(p => p.scope === 'ISSUE' && p.refIndex === idx)
        ];
        if (rowPhotos.length > 0) {
          row.height = 75;
          rowPhotos.forEach((pObj, pIdx) => {
            try {
              const b64 = pObj.dataUrl.split(',')[1];
              if (!b64) return;
              const imgId = wb.addImage({ base64: b64, extension: 'jpeg' });
              ws.addImage(imgId, { tl: { col: 26 + pIdx, row: row.number - 1 }, ext: { width: 110, height: 85 } });
            } catch (e) {}
          });
        }
      });

      extraItems.forEach((ex, exIdx) => {
        const exRow = ws.addRow([
          '[NGOÀI PL]', ex.model || 'Vật tư ngoài PL', ex.desc || 'Phát sinh ngoài PL', 'pcs', ex.qty || 1,
          '', ex.sn || '', meta.site || meta.station || '', c.contract_no || '0Y07042600100S', c.pl_no || '',
          c.pl_case || c.case_no || '', c.box_name || '', '', '', ex.note || '', stObj.checkedBy || '',
          statusText, 'NGOÀI PL (DƯ)', ex.qty || 1, ex.sn || '', ex.note || '', stObj.note || '',
          stObj.checkedBy || '', stObj.checkedAtText || '', 'HÀNG DƯ / NGOÀI PL', c.site_src || ''
        ]);
        exRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3E8FF' } };
        const exPhotos = boxPhotos.filter(p => p.scope === 'EXTRA' && p.refIndex === exIdx);
        if (exPhotos.length > 0) {
          exRow.height = 75;
          exPhotos.forEach((pObj, pIdx) => {
            try {
              const b64 = pObj.dataUrl.split(',')[1];
              if (!b64) return;
              const imgId = wb.addImage({ base64: b64, extension: 'jpeg' });
              ws.addImage(imgId, { tl: { col: 26 + pIdx, row: exRow.number - 1 }, ext: { width: 110, height: 85 } });
            } catch (e) {}
          });
        }
      });
    });

    // Sheet 2: TRA CUU KIEN (A..H theo file gốc + I..M kết quả kiểm)
    const wsTck = wb.addWorksheet('TRA CUU KIEN');
    wsTck.addRow(['BẢNG TRA CỨU KIỆN HÀNG POWER – ĐỢT 02DEC']);
    wsTck.addRow([]);
    const tckHdr = wsTck.addRow(['Container No', 'Vận đơn', 'Contract No', 'P/L No', 'Pallet / Case No', 'Box Name', 'Điểm lắp (Site)', 'Số dòng BoQ', 'Trạng thái Box', 'Vật Tư Ngoài PL', 'Ghi Chú Kiểm Kê', 'Người Check', 'Thời Gian']);
    tckHdr.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    tckHdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    wsTck.columns = [16, 14, 16, 22, 14, 16, 26, 12, 16, 28, 26, 20, 16].map(w => ({ width: w }));
    powerCases.forEach(c => {
      const key = getCaseKey(c);
      const meta = getBoxSummaryMeta(c);
      const stObj = checkState[key] || { status: 'MISSING', note: '' };
      const statusText = stObj.status === 'OK' ? 'ĐÃ CHECK' : (stObj.status === 'ISSUE' ? 'GHI NHẬN LỖI' : 'CHƯA KIỂM');
      const extraItems = Array.isArray(stObj.extraItems) ? stObj.extraItems : [];
      const extraSummary = extraItems.map(ex => `${ex.model || 'Vật tư'} (${ex.qty || 1})`).join('; ');
      wsTck.addRow([
        c.container_no || '', c.bl_no || '', c.contract_no || '', c.pl_no || '',
        c.case_no || '', c.box_name || '', meta.site || meta.station || '', (c.items || []).length,
        statusText, extraSummary, stObj.note || '', stObj.checkedBy || '', stObj.checkedAtText || ''
      ]);
    });

    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const fileName = `PL_BBNT_POWER_FTEL_${dateStr}.xlsx`;
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast('Xuất Form PL Power Thành Công', `Đã tải: ${fileName}`, true);
  } catch (err) {
    console.error('Export Power Excel error:', err);
    alert('Lỗi xuất Form PL Power: ' + err.message);
  }
}

async function exportToExcel() {
  try {
    await ensureExcelJsLoaded();
    showToast('Đang xuất Excel PL + Ảnh...', 'Vui lòng chờ trong giây lát', true);

    const now = new Date();
    const dateStr = now.toLocaleDateString('vi-VN').replace(/\//g, '-');

    // 1. Tải toàn bộ ảnh gốc của các box có photoCount > 0 từ Firestore (photo_full)
    const photosByBox = {};
    if (fbDb) {
      const keysWithPhotos = RAW_CASES.map(c => getCaseKey(c)).filter(k => checkState[k] && checkState[k].photoCount > 0);
      await Promise.all(keysWithPhotos.map(async (k) => {
        try {
          const fullArr = await fetchFullBoxPhotosForExport(k);
          const arr = fullArr.map(p => p.dataUrl).filter(Boolean);
          if (arr.length > 0) photosByBox[k] = arr;
        } catch (e) {
          console.warn('Skip photos for', k, e);
        }
      }));
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = 'FTEL Dong Kiem Cloud';
    wb.created = now;

    // 2. Sheet Tong_Hop
    const wsSum = wb.addWorksheet('Tong_Hop');
    wsSum.columns = [
      { header: 'Hạng Mục / Lô Hàng', key: 'cat', width: 34 },
      { header: 'Tổng Số Kiện', key: 'total', width: 15 },
      { header: 'Đã Check (OK)', key: 'ok', width: 16 },
      { header: 'Ghi Nhận Lỗi', key: 'issue', width: 16 },
      { header: 'Chưa Kiểm', key: 'missing', width: 16 },
      { header: 'Tỷ Lệ', key: 'pct', width: 14 },
      { header: 'Đánh Giá', key: 'eval', width: 26 }
    ];
    wsSum.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    wsSum.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };

    const cats = ['IP', 'POWER', 'WDM'];
    const catLabels = {
      IP: 'Lô Thiết bị IP (NetEngine)',
      POWER: 'Lô Thiết bị Nguồn (Power)',
      WDM: 'Lô Truyền dẫn WDM (OSN 9800)'
    };
    let gTotal = 0, gOk = 0, gIssue = 0, gMissing = 0;
    cats.forEach(cat => {
      const catCases = RAW_CASES.filter(x => x.category === cat);
      let ok = 0, issue = 0, missing = 0;
      catCases.forEach(c => {
        const st = (checkState[getCaseKey(c)] && checkState[getCaseKey(c)].status) || 'MISSING';
        if (st === 'OK') ok++;
        else if (st === 'ISSUE') issue++;
        else missing++;
      });
      gTotal += catCases.length; gOk += ok; gIssue += issue; gMissing += missing;
      wsSum.addRow({
        cat: catLabels[cat],
        total: catCases.length,
        ok, issue, missing,
        pct: catCases.length ? ((ok / catCases.length) * 100).toFixed(1) + '%' : '0%',
        eval: missing === 0 && issue === 0 ? 'Đầy đủ, nguyên vẹn' : 'Cần đối soát lại'
      });
    });
    const totRow = wsSum.addRow({
      cat: 'TỔNG CỘNG',
      total: gTotal, ok: gOk, issue: gIssue, missing: gMissing,
      pct: gTotal ? ((gOk / gTotal) * 100).toFixed(1) + '%' : '0%',
      eval: gMissing === 0 ? `ĐÃ NHẬN ĐỦ 100% (${gTotal} KIỆN)` : `CÒN THIẾU ${gMissing} KIỆN`
    });
    totRow.font = { bold: true };
    totRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };

    // 3. Các Sheet theo cấu trúc File PL BBNT gốc
    const sheetCfg = [
      { cat: 'IP', name: 'PL_BBNT_IP' },
      { cat: 'POWER', name: 'PL_BBNT_POWER' },
      { cat: 'WDM', name: 'PL_BBNT_WDM' }
    ];

    for (const sc of sheetCfg) {
      const catCases = RAW_CASES.filter(x => x.category === sc.cat).slice().sort((a, b) => {
        const fa = (a.bbnt_file || '') + '|' + (a.bbnt_sheet || '') + '|' + (a.bbnt_muc || '');
        const fb = (b.bbnt_file || '') + '|' + (b.bbnt_sheet || '') + '|' + (b.bbnt_muc || '');
        return fa.localeCompare(fb, 'vi', { numeric: true }) || (Number(a.case_no) - Number(b.case_no));
      });
      if (catCases.length === 0) continue;

      const maxPhotosInCat = Math.max(1, ...catCases.map(c => (photosByBox[getCaseKey(c)] || []).length));
      const ws = wb.addWorksheet(sc.name);
      const cols = [
        { header: 'File PL BBNT', width: 24 },
        { header: 'Sheet PL', width: 18 },
        { header: 'Mục (TT) & Dòng PL', width: 22 },
        { header: 'Trạm Nhận (Site)', width: 26 },
        { header: 'Mã Kiện (Box Name)', width: 18 },
        { header: 'Case #', width: 9 },
        { header: 'Model / Part (PL)', width: 22 },
        { header: 'Mô tả vật tư (PL)', width: 34 },
        { header: 'SL PL', width: 10 },
        { header: 'SN (PL)', width: 22 },
        { header: 'Trạng Thái Box', width: 15 },
        { header: 'Check Vật Tư', width: 14 },
        { header: 'SN Thực Tế', width: 22 },
        { header: 'Vật Tư Ngoài PL', width: 30 },
        { header: 'Ghi Chú Kiểm Kê', width: 26 },
        { header: 'Người Check', width: 22 },
        { header: 'Thời Gian', width: 16 }
      ];
      for (let p = 0; p < maxPhotosInCat; p++) {
        cols.push({ header: `Ảnh ${p + 1}`, width: 18 });
      }
      ws.columns = cols;
      const hdr = ws.getRow(1);
      hdr.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
      hdr.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      hdr.height = 24;
      ws.views = [{ state: 'frozen', ySplit: 1 }];

      catCases.forEach(c => {
        const key = getCaseKey(c);
        const meta = getBoxSummaryMeta(c);
        const stObj = checkState[key] || { status: 'MISSING', note: '' };
        const statusText = stObj.status === 'OK' ? 'ĐÃ CHECK' : (stObj.status === 'ISSUE' ? 'GHI NHẬN LỖI' : 'CHƯA KIỂM');
        const partChecks = stObj.partChecks || {};
        const extraItems = Array.isArray(stObj.extraItems) ? stObj.extraItems : [];
        const extraSummary = extraItems.map(ex => `${ex.model || 'Vật tư'} (SN: ${ex.sn || '—'}, SL: ${ex.qty || 1}${ex.note ? ', ' + ex.note : ''})`).join('\n');
        const boxPhotos = photosByBox[key] || [];
        const items = (c.items && c.items.length > 0) ? c.items : [{ model: '', part_no: '', desc: '', qty: '', uom: '', sn: '' }];

        items.forEach((it, idx) => {
          const plQty = Number(it.qty || 1);
          const pc = getNormalizedPartState(partChecks[idx], plQty);
          const presentTxt = pc.status === 'ISSUE'
            ? `THIẾU / SAI (SL: ${pc.actualQty}/${plQty})`
            : (pc.status === 'OK' ? `ĐỦ (SL: ${pc.actualQty})` : (stObj.status === 'OK' ? `CÓ (SL: ${plQty})` : 'CHƯA KIỂM'));
          const partNoteMerged = [pc.note ? `[Part #${idx + 1}] ${pc.note}` : '', idx === 0 ? (stObj.note || '') : ''].filter(Boolean).join('\n');
          const rowVals = [
            meta.bbntFile || '',
            meta.bbntSheet || '',
            meta.bbntMuc || '',
            meta.site || meta.station || '',
            c.box_name || '',
            c.case_no || '',
            it.model || it.part_no || '',
            it.desc || '',
            `${it.qty || ''} ${it.uom || ''}`.trim(),
            it.sn || '',
            statusText,
            presentTxt,
            pc.actualSn || '',
            idx === 0 ? extraSummary : '',
            partNoteMerged,
            idx === 0 ? (stObj.checkedBy || '') : '',
            idx === 0 ? (stObj.checkedAtText || '') : ''
          ];
          const row = ws.addRow(rowVals);
          row.alignment = { vertical: 'top', wrapText: true };
          if (presentTxt.startsWith('THIẾU')) {
            row.getCell(12).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
            row.getCell(12).font = { bold: true, color: { argb: 'FFB91C1C' } };
          } else if (presentTxt.startsWith('ĐỦ') || presentTxt.startsWith('CÓ')) {
            row.getCell(12).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
            row.getCell(12).font = { bold: true, color: { argb: 'FF15803D' } };
          }
          // Nhúng ảnh thật ở dòng đầu tiên của Box
          if (idx === 0 && boxPhotos.length > 0) {
            row.height = 75;
            boxPhotos.forEach((dataUrl, pIdx) => {
              try {
                const b64 = dataUrl.split(',')[1];
                if (!b64) return;
                const imgId = wb.addImage({ base64: b64, extension: 'jpeg' });
                ws.addImage(imgId, {
                  tl: { col: 17 + pIdx, row: row.number - 1 },
                  ext: { width: 110, height: 85 }
                });
              } catch (imgErr) {
                console.warn('Add image error:', imgErr);
              }
            });
          }
        });

        // Thêm dòng riêng cho các vật tư ngoài PL (nếu có) để đối soát rõ ràng theo bảng PL
        extraItems.forEach(ex => {
          const exRow = ws.addRow([
            meta.bbntFile || '',
            meta.bbntSheet || '',
            '[NGOÀI PL]',
            meta.site || meta.station || '',
            c.box_name || '',
            c.case_no || '',
            ex.model || 'Vật tư ngoài PL',
            ex.desc || 'Phát sinh thực tế ngoài PL',
            ex.qty || 1,
            ex.sn || '',
            statusText,
            'NGOÀI PL (DƯ)',
            ex.sn || '',
            ex.note || '',
            stObj.note || '',
            stObj.checkedBy || '',
            stObj.checkedAtText || ''
          ]);
          exRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3E8FF' } };
          exRow.alignment = { vertical: 'top', wrapText: true };
        });
      });
    }

    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const fileName = `Ket_Qua_Dong_Kiem_PL_BBNT_${dateStr}.xlsx`;
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast('Xuất Excel Thành Công', `Đã tải: ${fileName}`, true);
  } catch (err) {
    console.error('Export Excel error:', err);
    alert('Lỗi xuất file Excel: ' + err.message);
  }
}

function copySummaryText() {
  const stats = getStatsSummary();
  const text = `📦 KẾT QUẢ ĐỒNG KIỂM 84 KIỆN NGUỒN & ACCU\n` +
               `⏰ Thời gian: ${new Date().toLocaleString('vi-VN')}\n` +
               `✅ Đã check: ${stats.ok}/564 kiện (${((stats.ok/564)*100).toFixed(1)}%)\n` +
               `⚠️ Ghi nhận lỗi: ${stats.issue} kiện\n` +
               `❌ Chưa kiểm: ${stats.missing} kiện\n` +
               `🌐 Link tool: https://phamtung93.github.io/Delta_Webbrowser_test_code/`;
  
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      showToast('Đã Sao Chép', 'Đã copy tóm tắt vào clipboard!', true);
    }).catch(() => fallbackCopy(text));
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
  showToast('Đã Sao Chép', 'Đã copy tóm tắt vào clipboard!', true);
}

function getStatsSummary() {
  let ok = 0, issue = 0, missing = 0;
  RAW_CASES.forEach(c => {
    const key = getCaseKey(c);
    const st = checkState[key] ? checkState[key].status : 'MISSING';
    if (st === 'OK') ok++;
    else if (st === 'ISSUE') issue++;
    else missing++;
  });
  return { ok, issue, missing };
}

function exportReport() {
  const now = new Date();
  document.getElementById('printDate').innerText = now.toLocaleString('vi-VN');

  const cats = ['IP', 'POWER', 'WDM'];
  const catLabels = {
    'IP': 'Lô Thiết bị IP (NetEngine)',
    'POWER': 'Lô Thiết bị Nguồn (Power)',
    'WDM': 'Lô Truyền dẫn WDM (OSN 9800)'
  };

  let summaryHtml = '';
  let issueHtml = '';
  let hasIssues = false;
  let grandTotal = 0, grandOk = 0, grandIssue = 0, grandMissing = 0;

  cats.forEach(cat => {
    const catCases = RAW_CASES.filter(x => x.category === cat);
    let ok = 0, issue = 0, missing = 0;
    catCases.forEach(c => {
      const key = getCaseKey(c);
      const st = checkState[key] ? checkState[key].status : 'MISSING';
      if (st === 'OK') ok++;
      else if (st === 'ISSUE') {
        issue++;
        hasIssues = true;
        issueHtml += `
          <tr>
            <td class="border border-slate-400 p-1 font-semibold">${cat}</td>
            <td class="border border-slate-400 p-1 text-center font-bold">Case #${c.case_no}</td>
            <td class="border border-slate-400 p-1 font-mono">${c.box_name}</td>
            <td class="border border-slate-400 p-1 font-mono text-[10px]">${c.pack_number || 'N/A'}</td>
            <td class="border border-slate-400 p-1">${c.note || 'N/A'}</td>
            <td class="border border-slate-400 p-1">${c.items.map(i => i.model).join(', ')}</td>
            <td class="border border-slate-400 p-1 text-red-600 font-semibold">${checkState[key].note || 'Bất thường ngoại quan'}</td>
          </tr>
        `;
      } else {
        missing++;
        hasIssues = true;
        issueHtml += `
          <tr class="bg-red-50/40">
            <td class="border border-slate-400 p-1 font-semibold">${cat}</td>
            <td class="border border-slate-400 p-1 text-center font-bold text-red-700">Case #${c.case_no}</td>
            <td class="border border-slate-400 p-1 font-mono font-bold">${c.box_name}</td>
            <td class="border border-slate-400 p-1 font-mono text-[10px]">${c.pack_number || 'N/A'}</td>
            <td class="border border-slate-400 p-1">${c.note || 'N/A'}</td>
            <td class="border border-slate-400 p-1">${c.items.map(i => i.model).join(', ')}</td>
            <td class="border border-slate-400 p-1 text-red-700 font-bold">CHƯA THẤY / THIẾU HÀNG</td>
          </tr>
        `;
      }
    });

    grandTotal += catCases.length;
    grandOk += ok;
    grandIssue += issue;
    grandMissing += missing;

    summaryHtml += `
      <tr>
        <td class="border border-slate-400 p-1 font-semibold">${catLabels[cat]}</td>
        <td class="border border-slate-400 p-1 text-center">${catCases.length}</td>
        <td class="border border-slate-400 p-1 text-center font-semibold text-emerald-700">${ok}</td>
        <td class="border border-slate-400 p-1 text-center font-semibold text-amber-700">${issue}</td>
        <td class="border border-slate-400 p-1 text-center font-semibold text-rose-700">${missing}</td>
        <td class="border border-slate-400 p-1">${missing === 0 && issue === 0 ? 'Đầy đủ, nguyên vẹn' : 'Có sai lệch/ghi chú'}</td>
      </tr>
    `;
  });

  summaryHtml += `
    <tr class="bg-slate-200 font-bold">
      <td class="border border-slate-400 p-1">TỔNG CỘNG 2 LÔ (NGUỒN & ACCU)</td>
      <td class="border border-slate-400 p-1 text-center">${grandTotal}</td>
      <td class="border border-slate-400 p-1 text-center text-emerald-800">${grandOk}</td>
      <td class="border border-slate-400 p-1 text-center text-amber-800">${grandIssue}</td>
      <td class="border border-slate-400 p-1 text-center text-rose-800">${grandMissing}</td>
      <td class="border border-slate-400 p-1">${grandMissing === 0 ? 'Đã nhận đủ 564 kiện' : `Thiếu ${grandMissing} kiện cần xác minh`}</td>
    </tr>
  `;

  document.getElementById('printSummaryTable').innerHTML = summaryHtml;

  if (hasIssues) {
    document.getElementById('printIssueTable').innerHTML = issueHtml;
    document.getElementById('printIssueSection').style.display = 'block';
  } else {
    document.getElementById('printIssueTable').innerHTML = '<tr><td colspan="7" class="border border-slate-400 p-2 text-center text-emerald-700 font-bold">100% 564 kiện hàng đều đầy đủ, seal niêm phong nguyên vẹn, không ghi nhận hư hỏng ngoại quan.</td></tr>';
  }

  window.print();
}

