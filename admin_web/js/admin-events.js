/**
 * P!CKLE Admin — 이벤트/추첨 Supabase 연동
 */
(function () {
  'use strict';

  var dbClient = null;
  var eventsCache = [];
  var currentNotifyEventId = null;
  var pendingThumbFile = null;
  var pendingBannerFile = null;
  var existingThumbUrl = null;
  var existingBannerUrl = null;

  var EVENT_IMAGE_BUCKET = 'event_images';
  var THUMB_DROP_DEFAULT =
    '📸 가로형 썸네일 업로드<br><span style="font-size:0.7rem;">(추천 720x360 / .jpg, .png)</span>';
  var BANNER_DROP_DEFAULT =
    '🖼️ 상세 본문 배너 업로드<br><span style="font-size:0.7rem;">(가로 고정 720px, 세로 자유 / .jpg, .png)</span>';

  function sanitizeImageExt(filename) {
    var m = String(filename || '').match(/\.([a-zA-Z0-9]+)$/);
    var ext = (m && m[1] ? m[1] : 'jpg').toLowerCase();
    return ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext) ? ext : 'jpg';
  }

  function validateEventImageFile(file) {
    if (!file) throw new Error('이미지 파일이 없습니다.');
    var allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (file.type && allowed.indexOf(file.type) === -1) {
      throw new Error('JPG, PNG, WEBP, GIF 이미지만 업로드할 수 있습니다.');
    }
    if (file.size > 10 * 1024 * 1024) {
      throw new Error('이미지는 10MB 이하만 업로드할 수 있습니다.');
    }
  }

  async function uploadEventImage(file, folder) {
    validateEventImageFile(file);
    var sb = getSupabaseClient();
    var ext = sanitizeImageExt(file.name);
    var path =
      folder +
      '/' +
      Date.now() +
      '_' +
      Math.random().toString(36).slice(2, 10) +
      '.' +
      ext;
    var uploadRes = await sb.storage.from(EVENT_IMAGE_BUCKET).upload(path, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type || 'image/jpeg',
    });
    if (uploadRes.error) {
      if (/bucket/i.test(uploadRes.error.message || '')) {
        throw new Error(
          'event_images 버킷이 없습니다. Supabase에서 PUBLIC 버킷 생성 후 59_storage_event_images.sql 을 실행해 주세요.'
        );
      }
      throw uploadRes.error;
    }
    var urlRes = sb.storage.from(EVENT_IMAGE_BUCKET).getPublicUrl(path);
    return urlRes.data.publicUrl;
  }

  function renderImageDropZone(zoneId, previewUrl, defaultHtml) {
    var zone = document.getElementById(zoneId);
    if (!zone) return;
    if (previewUrl) {
      zone.innerHTML =
        '<img src="' +
        escapeHtml(previewUrl) +
        '" alt="" style="width:100%;height:100%;min-height:120px;object-fit:cover;border-radius:8px;display:block;">';
      zone.classList.add('has-preview');
      return;
    }
    zone.classList.remove('has-preview');
    zone.innerHTML = defaultHtml;
  }

  function bindEventImageInputs() {
    var thumbInput = document.getElementById('thumbFileInput');
    var bannerInput = document.getElementById('bannerFileInput');
    if (thumbInput && thumbInput.dataset.bound !== '1') {
      thumbInput.dataset.bound = '1';
      thumbInput.addEventListener('change', function (e) {
        var file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          validateEventImageFile(file);
        } catch (err) {
          alert(err.message || String(err));
          thumbInput.value = '';
          return;
        }
        pendingThumbFile = file;
        var reader = new FileReader();
        reader.onload = function (ev) {
          renderImageDropZone('thumbDropZone', ev.target.result, THUMB_DROP_DEFAULT);
        };
        reader.readAsDataURL(file);
      });
    }
    if (bannerInput && bannerInput.dataset.bound !== '1') {
      bannerInput.dataset.bound = '1';
      bannerInput.addEventListener('change', function (e) {
        var file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          validateEventImageFile(file);
        } catch (err) {
          alert(err.message || String(err));
          bannerInput.value = '';
          return;
        }
        pendingBannerFile = file;
        var reader = new FileReader();
        reader.onload = function (ev) {
          renderImageDropZone('detailDropZone', ev.target.result, BANNER_DROP_DEFAULT);
        };
        reader.readAsDataURL(file);
      });
    }
  }

  function resetEventImageState() {
    pendingThumbFile = null;
    pendingBannerFile = null;
    existingThumbUrl = null;
    existingBannerUrl = null;
    var thumbInput = document.getElementById('thumbFileInput');
    var bannerInput = document.getElementById('bannerFileInput');
    if (thumbInput) thumbInput.value = '';
    if (bannerInput) bannerInput.value = '';
    renderImageDropZone('thumbDropZone', null, THUMB_DROP_DEFAULT);
    renderImageDropZone('detailDropZone', null, BANNER_DROP_DEFAULT);
  }

  function setEventImagesFromRow(row) {
    pendingThumbFile = null;
    pendingBannerFile = null;
    existingThumbUrl = row && row.thumbnail_url ? String(row.thumbnail_url).trim() : null;
    existingBannerUrl =
      row && (row.detail_banner_url || row.banner_url)
        ? String(row.detail_banner_url || row.banner_url).trim()
        : null;
    var thumbInput = document.getElementById('thumbFileInput');
    var bannerInput = document.getElementById('bannerFileInput');
    if (thumbInput) thumbInput.value = '';
    if (bannerInput) bannerInput.value = '';
    renderImageDropZone('thumbDropZone', existingThumbUrl, THUMB_DROP_DEFAULT);
    renderImageDropZone('detailDropZone', existingBannerUrl, BANNER_DROP_DEFAULT);
  }

  async function resolveEventImageUrls() {
    var thumbnailUrl = existingThumbUrl;
    var bannerUrl = existingBannerUrl;
    if (pendingThumbFile) {
      thumbnailUrl = await uploadEventImage(pendingThumbFile, 'thumbnails');
    }
    if (pendingBannerFile) {
      bannerUrl = await uploadEventImage(pendingBannerFile, 'banners');
    }
    return {
      thumbnail_url: thumbnailUrl || null,
      detail_banner_url: bannerUrl || null,
    };
  }

  function validateJoinTypePayload(joinType, payload) {
    if ((joinType === 'vote' || joinType === 'reply') && !payload.target_post_id) {
      throw new Error('특정 불판 투표/댓글 이벤트는 대상 불판 ID(또는 URL)를 입력해 주세요.');
    }
    if (joinType === 'first_come') {
      var maxP = Number(payload.max_participants);
      if (!Number.isFinite(maxP) || maxP < 1) {
        throw new Error('선착순 이벤트는 목표 인원을 1명 이상 입력해 주세요.');
      }
    }
    if (joinType === 'vote_count') {
      var targetV = Number(payload.target_vote_count);
      if (!Number.isFinite(targetV) || targetV < 1) {
        throw new Error('투표 N회 달성 이벤트는 목표 투표 횟수를 1회 이상 입력해 주세요.');
      }
    }
  }

  function getSupabaseClient() {
    if (typeof window.getPickleSupabaseClient === 'function') {
      return window.getPickleSupabaseClient();
    }
    if (window.supabaseClient) {
      return window.supabaseClient;
    }
    throw new Error('Supabase 클라이언트를 초기화할 수 없습니다. supabase-config.js 를 확인해 주세요.');
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatDateRange(start, end) {
    var s = String(start || '').slice(0, 10).replace(/-/g, '.');
    var e = String(end || '').slice(0, 10).replace(/-/g, '.');
    return s + ' ~ ' + e;
  }

  function sumPrizeCount(prizes) {
    var list = Array.isArray(prizes) ? prizes : [];
    return list.reduce(function (sum, p) {
      return sum + (Number(p && p.count) || 0);
    }, 0);
  }

  function formatPrizeSummary(prizes) {
    var list = Array.isArray(prizes) ? prizes : [];
    var total = sumPrizeCount(list);
    if (!list.length) return '—';
    if (list.length > 1) return '총 ' + total + '명 (다중경품)';
    return total + '명';
  }

  function friendlyError(code, fallback) {
    var map = {
      not_admin: '관리자 권한이 필요합니다. 관리자 계정으로 다시 로그인해 주세요.',
      event_not_ended: '아직 종료되지 않은 이벤트입니다. 종료일 다음 날부터 추첨할 수 있습니다.',
      event_not_found: '이벤트를 찾을 수 없습니다.',
      already_finalized: '이미 확정된 이벤트입니다.',
      no_candidates: '추첨 결과(후보)가 없습니다. 먼저 추첨을 실행해 주세요.',
    };
    return map[code] || fallback || String(code || '처리 실패');
  }

  function friendlyFinalizeError(data) {
    if (data && data.error === 'not_enough_pins') {
      return (
        '쿠폰 핀이 부족합니다. (필요 ' +
        data.needed +
        '개 / 남은 핀 ' +
        data.available +
        '개)\n[쿠폰 핀 등록]으로 핀을 추가한 뒤 다시 확정해 주세요. 아무 것도 변경되지 않았습니다.'
      );
    }
    if (data && data.error === 'candidates_changed') {
      return (
        '추첨 이후 자격을 잃은 후보가 있어 확정을 중단했습니다.\n' +
        (Array.isArray(data.invalid) ? data.invalid.join(', ') : '') +
        '\n[추첨하기]로 다시 추첨한 뒤 확정해 주세요. 아무 것도 변경되지 않았습니다.'
      );
    }
    return friendlyError(data && data.error, '확정 실패');
  }

  async function loadFinalizeOverview(eventId, row, candCount) {
    var box = document.getElementById('notifyOverviewBox');
    var btn = document.getElementById('btnConfirmFinalize');
    if (!box) return;
    box.innerHTML = '확인 사항을 불러오는 중...';
    if (btn) btn.disabled = true;
    try {
      var res = await getSupabaseClient().rpc('pickle_admin_event_draw_overview', { p_event_id: eventId });
      if (res.error) throw res.error;
      var d = res.data || {};
      if (!d.ok) throw new Error(friendlyError(d.error, '현황 조회 실패'));

      var problems = [];
      var lines = [];
      lines.push('· 응모자 <strong style="color:#fff;">' + d.entry_count + '명</strong>' +
        (d.verification_required ? ' (본인인증 완료 ' + d.verified_entry_count + '명)' : ''));
      lines.push('· 당첨 후보 <strong style="color:#fff;">' + d.candidate_count + '명</strong>' +
        (d.verification_required
          ? ' — 본인인증 스위치 ON (인증 완료자만 추첨됨)'
          : ' — ⚠ 본인인증 스위치 OFF (미인증자도 추첨 대상)'));

      if (Number(d.candidates_now_ineligible) > 0) {
        problems.push('추첨 이후 자격을 잃은 후보가 ' + d.candidates_now_ineligible + '명 있습니다. 재추첨이 필요합니다.');
      }

      if (Number(d.pins_total) > 0) {
        lines.push('· 쿠폰 핀 남은 수량 <strong style="color:#fff;">' + d.pins_available + '개</strong> (필요 ' + d.candidate_count + '개, 이미 지급 ' + d.pins_assigned + '개)');
        if (Number(d.pins_available) < Number(d.candidate_count)) {
          problems.push('핀이 ' + (d.candidate_count - d.pins_available) + '개 부족합니다. [쿠폰 핀 등록]으로 추가해 주세요.');
        }
        lines.push('· 확정하면 당첨자 보관함에 쿠폰이 지급되고 알림이 발송됩니다.');
      } else {
        lines.push('· 등록된 쿠폰 핀 없음 → 기존 방식(구글 폼 안내 알림)으로 확정됩니다.');
      }

      var html = lines.join('<br>');
      if (problems.length) {
        html += '<div style="margin-top:10px;color:var(--neon-pink);font-weight:700;">⚠ ' + problems.join('<br>⚠ ') + '</div>';
      }
      box.innerHTML = html;

      var preview = document.getElementById('notifyPreviewText');
      if (preview) preview.value = buildNotifyPreview(row, candCount, Number(d.pins_total) > 0);
      if (btn) btn.disabled = problems.length > 0;
    } catch (err) {
      console.error('[Admin Events] overview', err);
      box.innerHTML = '<span style="color:var(--neon-pink);">확인 사항을 불러오지 못했습니다: ' + escapeHtml(err.message || String(err)) + '</span>';
      if (btn) btn.disabled = true;
    }
  }

  function closePinModal() {
    var el = document.getElementById('pinModal');
    if (el) el.style.display = 'none';
  }

  function openPinModal(eventId) {
    var row = findEvent(eventId);
    if (!row) {
      alert('이벤트를 찾을 수 없습니다.');
      return;
    }
    var el = document.getElementById('pinModal');
    if (!el) {
      el = document.createElement('div');
      el.className = 'modal-overlay';
      el.id = 'pinModal';
      el.innerHTML =
        '<div class="modal-container">' +
        '<div class="modal-header"><h3 class="modal-title">🎟 쿠폰 핀 등록</h3>' +
        '<button class="btn-close" type="button" id="pinModalClose">✕</button></div>' +
        '<div class="modal-body">' +
        '<div id="pinModalEvent" style="background:rgba(0,240,255,0.1);border:1px solid var(--neon-blue);padding:12px 15px;border-radius:8px;margin-bottom:16px;color:#fff;font-weight:700;"></div>' +
        '<div class="form-group"><label class="form-label">쿠폰 이름 (당첨자 보관함에 표시됩니다)</label>' +
        '<input type="text" class="form-input" id="pinTitleInput" placeholder="예: 스타벅스 아메리카노 기프티콘"></div>' +
        '<div class="form-group"><label class="form-label">유효기간 (선택)</label>' +
        '<input type="date" class="form-input" id="pinExpiresInput"></div>' +
        '<div class="form-group"><label class="form-label">핀번호 — 한 줄에 하나씩 붙여넣기</label>' +
        '<textarea class="form-input form-textarea" id="pinListInput" style="height:200px;" placeholder="업체에서 받은 핀번호를 한 줄에 하나씩 붙여넣으세요."></textarea>' +
        '<span style="font-size:0.75rem;color:var(--text-sub);line-height:1.4;">같은 이벤트에는 같은 종류의 쿠폰만 등록하세요. 중복 핀은 자동으로 제외됩니다. 핀번호는 화면에 다시 표시되지 않으니 원본 파일은 안전하게 보관하세요.</span></div>' +
        '<div style="display:flex;justify-content:flex-end;gap:10px;margin-top:20px;">' +
        '<button class="btn-action-sm" type="button" id="pinModalCancel" style="padding:12px 20px;">취소</button>' +
        '<button class="btn-action-sm btn-primary" type="button" id="pinModalSave" style="padding:12px 24px;">등록하기</button>' +
        '</div></div></div>';
      document.body.appendChild(el);
      document.getElementById('pinModalClose').addEventListener('click', closePinModal);
      document.getElementById('pinModalCancel').addEventListener('click', closePinModal);
      document.getElementById('pinModalSave').addEventListener('click', submitPins);
    }
    el.setAttribute('data-event-id', eventId);
    document.getElementById('pinModalEvent').textContent = row.title;
    document.getElementById('pinListInput').value = '';
    el.style.display = 'flex';
  }

  async function submitPins() {
    var el = document.getElementById('pinModal');
    var eventId = el ? el.getAttribute('data-event-id') : null;
    if (!eventId) return;
    var title = (document.getElementById('pinTitleInput').value || '').trim();
    var pins = (document.getElementById('pinListInput').value || '')
      .split(/\r?\n/)
      .map(function (v) {
        return v.trim();
      })
      .filter(Boolean);
    var expires = document.getElementById('pinExpiresInput').value || null;
    if (!title) {
      alert('쿠폰 이름을 입력해 주세요.');
      return;
    }
    if (!pins.length) {
      alert('핀번호를 한 줄에 하나씩 입력해 주세요.');
      return;
    }
    if (!confirm(pins.length + '개의 핀을 등록할까요?')) return;

    var btn = document.getElementById('pinModalSave');
    btn.disabled = true;
    try {
      var res = await getSupabaseClient().rpc('pickle_admin_add_event_coupon_pins', {
        p_event_id: eventId,
        p_title: title,
        // 유효기간은 해당 날짜 끝(한국시간)까지
        p_expires_at: expires ? expires + 'T23:59:59+09:00' : null,
        p_pins: pins,
      });
      if (res.error) throw res.error;
      var data = res.data || {};
      if (!data.ok) {
        var msg = { title_required: '쿠폰 이름을 입력해 주세요.', no_pins: '등록할 핀이 없습니다.' }[data.error];
        throw new Error(msg || friendlyError(data.error, '핀 등록 실패'));
      }
      alert('✅ 핀 등록 완료\n입력 ' + data.received + '개 / 새로 등록 ' + data.added + '개 / 중복 제외 ' + data.duplicated + '개');
      document.getElementById('pinListInput').value = '';
      closePinModal();
    } catch (err) {
      console.error('[Admin Events] submitPins', err);
      alert('핀 등록 실패: ' + (err.message || String(err)));
    } finally {
      btn.disabled = false;
    }
  }

  function buildNotifyPreview(eventRow, winnerCount, hasPins) {
    if (hasPins) {
      var t = eventRow && eventRow.title ? eventRow.title : '이벤트';
      return (
        '🎉 축하합니다! [' +
        t +
        '] 이벤트에 당첨되셨습니다.\n' +
        '쿠폰이 마이페이지 보관함에 도착했어요. 유효기간 내에 사용해 주세요.\n\n' +
        '(대상 당첨자: ' +
        winnerCount +
        '명 / 확정 시 보관함 쿠폰 지급과 앱 알림이 한꺼번에 처리됩니다.)'
      );
    }
    return buildFormNotifyPreview(eventRow, winnerCount);
  }

  function buildFormNotifyPreview(eventRow, winnerCount) {
    var formUrl =
      eventRow && eventRow.google_form_url ? String(eventRow.google_form_url).trim() : 'https://forms.gle/...';
    var title = eventRow && eventRow.title ? eventRow.title : '이벤트';
    return (
      '🎉 축하합니다! 참여하신 [' +
      title +
      '] 이벤트에 당첨되셨습니다!\n\n' +
      '모바일 쿠폰 발송을 위해 아래 링크(구글 폼)를 눌러 경품을 수령할 정보를 정확히 입력해 주세요.\n\n' +
      '⚠️ [필독] 경품은 마이페이지 [보관함]에 노출되지 않습니다.\n' +
      '⚠️ [필독] 당첨일로부터 7일 이내 구글 폼 미입력 시 당첨이 자동 취소됩니다.\n\n' +
      '👉 입력 기한: 당첨 알림 수신 후 7일 이내\n' +
      '👉 구글 폼 링크: ' +
      formUrl +
      '\n\n' +
      '(대상 당첨자: ' +
      winnerCount +
      '명 / 최종 확정 시 앱 푸시 알림이 일괄 발송됩니다.)'
    );
  }

  function todayKst() {
    // 'YYYY-MM-DD' (한국 날짜)
    return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
  }

  function renderEventList(rows) {
    var tbody = document.getElementById('eventListTableBody');
    if (!tbody) return;

    if (!rows.length) {
      tbody.innerHTML =
        '<tr><td colspan="6" style="text-align:center;color:var(--text-sub);padding:40px;">등록된 이벤트가 없습니다.</td></tr>';
      return;
    }

    tbody.innerHTML = rows
      .map(function (row) {
        var isEnded = row.status === 'ended';
        // 기간이 지났는데 DB 상태가 아직 'ongoing' 인 이벤트 (자동 정리 전) — 화면에서는 기간 종료로 표시
        var isExpired = !isEnded && row.end_date && String(row.end_date).slice(0, 10) < todayKst();
        var statusHtml = isEnded
          ? '<span class="status-tag status-end">종료됨</span>'
          : isExpired
            ? '<span class="status-tag status-end">기간 종료</span>'
            : '<span class="status-tag status-ing">진행 중</span>';
        var actionHtml = isEnded
          ? '<span style="font-size:0.8rem;color:var(--text-sub);">수정 불가</span>'
          : '<button class="btn-action-sm" onclick="AdminEvents.loadEventEdit(\'' +
            row.id +
            '\')">✏️ 수정</button>';

        return (
          '<tr' +
          (isEnded || isExpired ? ' style="opacity:0.7;"' : '') +
          '>' +
          '<td><strong style="color:' +
          (isEnded || isExpired ? 'var(--text-sub)' : '#fff') +
          ';cursor:pointer;" onclick="AdminEvents.loadEventEdit(\'' +
          row.id +
          '\')">' +
          escapeHtml(row.title) +
          '</strong></td>' +
          '<td>' +
          escapeHtml(formatDateRange(row.start_date, row.end_date)) +
          '</td>' +
          '<td><span style="color:var(--theme-gold);">' +
          escapeHtml(formatPrizeSummary(row.prizes)) +
          '</span></td>' +
          '<td id="entryCount-' +
          row.id +
          '">—</td>' +
          '<td>' +
          statusHtml +
          '</td>' +
          '<td style="text-align:center;">' +
          actionHtml +
          '</td>' +
          '</tr>'
        );
      })
      .join('');

    loadEntryCounts(rows);
  }

  async function loadEntryCounts(rows) {
    var sb = getSupabaseClient();
    await Promise.all(
      rows.map(async function (row) {
        var el = document.getElementById('entryCount-' + row.id);
        if (!el) return;
        var res = await sb
          .from('event_entries')
          .select('id', { count: 'exact', head: true })
          .eq('event_id', row.id);
        if (res.error) {
          el.textContent = '—';
          return;
        }
        el.textContent = (res.count || 0).toLocaleString('ko-KR') + '명';
      })
    );
  }

  function buildWinnerActionHtml(row) {
    var pinBtn =
      '<button class="btn-action-sm" style="margin-left:6px;" onclick="AdminEvents.openPinModal(\'' +
      row.id +
      '\')">🎟 쿠폰 핀 등록</button>';
    if (row.draw_status === 'finalized') {
      var count = Array.isArray(row.winners) ? row.winners.length : sumPrizeCount(row.prizes);
      var issued =
        row.draw_meta && row.draw_meta.coupons_issued != null ? Number(row.draw_meta.coupons_issued) : 0;
      return (
        '<span style="font-size:0.8rem;color:var(--text-sub);margin-right:10px;">확정 완료 (' +
        count +
        '명)</span>' +
        '<span style="font-size:0.75rem;color:var(--neon-green);">' +
        (issued > 0 ? '쿠폰 ' + issued + '건 지급 · 알림 발송됨' : '알림 발송됨') +
        '</span>'
      );
    }
    if (row.draw_status === 'candidates_ready') {
      var candCount = Array.isArray(row.draw_candidates) ? row.draw_candidates.length : 0;
      return (
        '<span style="font-size:0.8rem;color:var(--theme-gold);margin-right:10px;">추첨 완료 (' +
        candCount +
        '명)</span>' +
        '<button class="btn-action-sm btn-primary" onclick="AdminEvents.openFinalizeModal(\'' +
        row.id +
        '\')">🔎 확인 후 확정·지급</button>' +
        pinBtn
      );
    }
    return (
      '<button class="btn-action-sm" onclick="AdminEvents.runDraw(\'' +
      row.id +
      '\', this)">🎲 추첨하기</button>' +
      pinBtn
    );
  }

  function renderWinnerTable(endedRows) {
    var tbody = document.getElementById('winnerTableBody');
    if (!tbody) return;

    var rows = (endedRows || []).filter(function (r) {
      return r.status === 'ended';
    });

    if (!rows.length) {
      tbody.innerHTML =
        '<tr><td colspan="4" style="text-align:center;color:var(--text-sub);padding:40px;">종료된 이벤트가 없습니다.<br><span style="font-size:0.8rem;">이벤트 종료일이 지난 캠페인은 등록 탭에서 저장 시 자동으로 종료 처리됩니다.</span></td></tr>';
      return;
    }

    tbody.innerHTML = rows
      .map(function (row) {
        var drawMeta = row.draw_meta && typeof row.draw_meta === 'object' ? row.draw_meta : {};
        var metaHint =
          drawMeta.eligible_count != null
            ? '<div style="font-size:0.72rem;color:var(--text-sub);margin-top:4px;">추첨 풀 ' +
              drawMeta.eligible_count +
              '명 (유령제외 ' +
              (drawMeta.excluded_ghost || 0) +
              ' / 벌점제외 ' +
              (drawMeta.excluded_penalty || 0) +
              (drawMeta.verification_required ? ' / 미인증제외 ' + (drawMeta.excluded_unverified || 0) : '') +
              ')' +
              (drawMeta.auto_drawn ? ' · 자동 추첨됨' : '') +
              '</div>'
            : '';

        return (
          '<tr data-event-id="' +
          row.id +
          '">' +
          '<td><strong style="color:#fff;">' +
          escapeHtml(row.title) +
          '</strong>' +
          metaHint +
          '</td>' +
          '<td id="winnerEntryCount-' +
          row.id +
          '">—</td>' +
          '<td>' +
          escapeHtml(formatPrizeSummary(row.prizes)) +
          '</td>' +
          '<td style="text-align:center;" id="winnerAction-' +
          row.id +
          '">' +
          buildWinnerActionHtml(row) +
          '</td>' +
          '</tr>'
        );
      })
      .join('');

    loadWinnerEntryCounts(rows);
  }

  async function loadWinnerEntryCounts(rows) {
    var sb = getSupabaseClient();
    await Promise.all(
      rows.map(async function (row) {
        var el = document.getElementById('winnerEntryCount-' + row.id);
        if (!el) return;
        var res = await sb
          .from('event_entries')
          .select('id', { count: 'exact', head: true })
          .eq('event_id', row.id);
        if (res.error) {
          el.textContent = '—';
          return;
        }
        el.textContent = (res.count || 0).toLocaleString('ko-KR') + '명';
      })
    );
  }

  async function loadWinnerTab() {
    var tbody = document.getElementById('winnerTableBody');
    if (tbody) {
      tbody.innerHTML =
        '<tr><td colspan="4" style="text-align:center;color:var(--text-sub);padding:40px;">종료된 이벤트를 불러오는 중...</td></tr>';
    }

    var sb = getSupabaseClient();
    var res = await sb
      .from('events')
      .select(
        'id, title, start_date, end_date, status, prizes, winners, draw_status, draw_candidates, draw_meta, google_form_url'
      )
      .eq('status', 'ended')
      .order('end_date', { ascending: false });

    if (res.error) throw res.error;

    var endedRows = res.data || [];
    endedRows.forEach(function (row) {
      var idx = eventsCache.findIndex(function (e) {
        return e.id === row.id;
      });
      if (idx >= 0) {
        eventsCache[idx] = Object.assign({}, eventsCache[idx], row);
      } else {
        eventsCache.push(row);
      }
    });

    renderWinnerTable(endedRows);
    return endedRows;
  }

  async function loadEvents() {
    var sb = getSupabaseClient();
    var res = await sb
      .from('events')
      .select(
        'id, title, start_date, end_date, status, prizes, winners, draw_status, draw_candidates, draw_meta, google_form_url, join_type, target_post_id, max_participants, target_vote_count, thumbnail_url, detail_banner_url, description, push_enabled, push_text'
      )
      .order('sort_order', { ascending: false })
      .order('end_date', { ascending: false });

    if (res.error) throw res.error;
    eventsCache = res.data || [];
    renderEventList(eventsCache);
  }

  function findEvent(id) {
    return eventsCache.find(function (r) {
      return r.id === id;
    });
  }

  window.AdminEvents = {
    loadEvents: loadEvents,
    loadWinnerTab: loadWinnerTab,

    collectPrizeTiers: function () {
      var rows = document.querySelectorAll('#prizeContainer .prize-row');
      var prizes = [];
      rows.forEach(function (row, index) {
        var inputs = row.querySelectorAll('.form-input');
        var name = inputs[0] ? inputs[0].value.trim() : '';
        var count = inputs[1] ? parseInt(inputs[1].value, 10) : 0;
        if (!name && !count) return;
        prizes.push({
          name: name || '경품 ' + (index + 1),
          count: Number.isFinite(count) && count > 0 ? count : 1,
          rank: String(index + 1),
        });
      });
      return prizes;
    },

    loadEventEdit: function (eventId) {
      var row = findEvent(eventId);
      if (!row) return;
      if (typeof window.loadEventFromRow === 'function') {
        window.loadEventFromRow(row);
      }
    },

    runDraw: async function (eventId, btn) {
      if (
        !confirm(
          '유령·벌점·정지 계정(본인인증 필수 이벤트는 미인증자 포함)을 제외하고 무작위 추첨을 실행할까요?\n(후보로만 저장되며, 최종 확정 전까지 쿠폰 지급·알림이 나가지 않습니다.)'
        )
      ) {
        return;
      }
      var original = btn ? btn.innerHTML : '';
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = '⏳ 추첨 중...';
      }
      try {
        var sb = getSupabaseClient();
        var res = await sb.rpc('pickle_draw_event_winners', {
          p_event_id: eventId,
          p_save_candidates: true,
        });
        if (res.error) throw res.error;
        var data = res.data || {};
        if (!data.ok) throw new Error(friendlyError(data.error, '추첨 실패'));

        alert(
          '✅ 추첨 완료!\n\n자격 충족: ' +
            (data.eligible_count || 0) +
            '명\n유령 제외: ' +
            (data.excluded_ghost || 0) +
            '명\n벌점·정지 제외: ' +
            (data.excluded_penalty || 0) +
            '명\n본인인증 미완료 제외: ' +
            (data.excluded_unverified || 0) +
            '명\n당첨 추출: ' +
            (data.total_drawn || 0) +
            '명\n\n다음 화면에서 핀 잔량 등을 확인한 뒤 최종 확정해 주세요.'
        );
        await loadEvents();
        await loadWinnerTab();
        window.AdminEvents.openFinalizeModal(eventId);
      } catch (err) {
        console.error('[Admin Events] runDraw', err);
        alert('추첨 실패: ' + (err.message || String(err)));
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = original;
        }
      }
    },

    openFinalizeModal: function (eventId) {
      var row = findEvent(eventId);
      if (!row) {
        alert('이벤트를 찾을 수 없습니다.');
        return;
      }
      currentNotifyEventId = eventId;
      var candCount = Array.isArray(row.draw_candidates) ? row.draw_candidates.length : 0;
      document.getElementById('modalEventName').innerText = row.title;
      document.getElementById('modalWinnerCount').innerText = candCount + '명';
      var preview = document.getElementById('notifyPreviewText');
      if (preview) preview.value = buildNotifyPreview(row, candCount);
      document.getElementById('notifyModal').style.display = 'flex';
      loadFinalizeOverview(eventId, row, candCount);
    },

    openPinModal: function (eventId) {
      openPinModal(eventId);
    },

    confirmFinalize: async function () {
      if (!currentNotifyEventId) return;
      if (
        !confirm(
          '당첨자를 최종 확정하고 쿠폰 지급·앱 알림을 일괄 처리합니다.\n(이 작업은 되돌릴 수 없습니다.)'
        )
      ) {
        return;
      }
      try {
        var sb = getSupabaseClient();
        var res = await sb.rpc('pickle_finalize_event_winners', {
          p_event_id: currentNotifyEventId,
        });
        if (res.error) throw res.error;
        var data = res.data || {};
        if (!data.ok) throw new Error(friendlyFinalizeError(data));

        alert(
          '✅ 최종 확정 완료!\n당첨자 ' +
            (data.winner_count || 0) +
            '명 / 쿠폰 ' +
            (data.coupons_issued || 0) +
            '건 지급 / 알림 ' +
            (data.notified_count || 0) +
            '건 발송'
        );
        window.closeNotifyModal();
        currentNotifyEventId = null;
        await loadEvents();
        await loadWinnerTab();
      } catch (err) {
        console.error('[Admin Events] confirmFinalize', err);
        alert('최종 확정 실패: ' + (err.message || String(err)));
      }
    },

    saveEvent: async function (payload, mode, eventId) {
      validateJoinTypePayload(payload.join_type, payload);
      var imageUrls = await resolveEventImageUrls();
      Object.assign(payload, imageUrls);

      var sb = getSupabaseClient();
      if (mode === 'edit' && eventId) {
        var updateRes = await sb.from('events').update(payload).eq('id', eventId).select('id').maybeSingle();
        if (updateRes.error) throw updateRes.error;
        pendingThumbFile = null;
        pendingBannerFile = null;
        existingThumbUrl = payload.thumbnail_url;
        existingBannerUrl = payload.detail_banner_url;
        return updateRes.data;
      }
      var insertRes = await sb.from('events').insert(payload).select('id').maybeSingle();
      if (insertRes.error) throw insertRes.error;
      pendingThumbFile = null;
      pendingBannerFile = null;
      existingThumbUrl = payload.thumbnail_url;
      existingBannerUrl = payload.detail_banner_url;
      return insertRes.data;
    },

    resetEventImageState: resetEventImageState,
    setEventImagesFromRow: setEventImagesFromRow,
    bindEventImageInputs: bindEventImageInputs,
  };

  document.addEventListener('DOMContentLoaded', function () {
    bindEventImageInputs();
    loadEvents().catch(function (err) {
      console.error('[Admin Events] loadEvents', err);
    });
  });
})();
