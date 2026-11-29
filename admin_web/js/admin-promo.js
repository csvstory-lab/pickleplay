/**
 * P!CKLE Admin — 홍보 영역 관리 (PC 좌우 패널 · 폰 가로 화면 · 설치 안내 배너)
 * 테이블: pickle_promo_slots (163번 SQL)
 */
(function () {
  'use strict';

  var SLOTS = [
    {
      key: 'pc_left',
      title: '💻 PC 화면 · 왼쪽 여백',
      desc: 'PC(가로 1000px 이상)에서 앱 화면 왼쪽 회색 여백에 표시됩니다.',
      hasLink: true,
    },
    {
      key: 'pc_right',
      title: '💻 PC 화면 · 오른쪽 여백',
      desc: 'PC에서 앱 화면 오른쪽 여백에 표시됩니다.',
      hasLink: true,
    },
    {
      key: 'landscape',
      title: '📱 폰 가로 모드 안내 화면',
      desc: '폰을 가로로 돌렸을 때 "세로로 즐겨주세요" 안내 옆에 표시됩니다. 화면이 낮아 짧은 문구가 좋아요.',
      hasLink: true,
    },
    {
      key: 'install_banner',
      title: '⬇️ 앱 설치 안내 배너 (메인 화면)',
      desc: '메인 화면 하단에 "앱처럼 설치하기" 배너로 표시됩니다. 이미 설치했거나 닫은 사용자(7일)에게는 안 보입니다. 이미지·링크는 사용하지 않아요. 버튼 문구만 바꿀 수 있어요.',
      hasLink: false,
      hasImage: false,
      labelOnly: true,
    },
  ];

  var IMAGE_BUCKET = 'event_images';
  var MAX_BYTES = 2 * 1024 * 1024;

  var dbClient = null;
  var inited = false;
  var rows = {};
  var pendingFiles = {};
  var dirty = {}; // slot_key -> true (입력했지만 아직 저장 안 한 영역)

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getClient() {
    if (dbClient) return dbClient;
    if (window.PickleSupabase && window.PickleSupabase.getClient) {
      dbClient = window.PickleSupabase.getClient();
      return dbClient;
    }
    if (window.supabase && window.PICKLE_SUPABASE_CONFIG) {
      dbClient = window.supabase.createClient(
        window.PICKLE_SUPABASE_CONFIG.url,
        window.PICKLE_SUPABASE_CONFIG.anonKey
      );
      return dbClient;
    }
    throw new Error('Supabase 클라이언트를 초기화할 수 없습니다.');
  }

  function el(id) {
    return document.getElementById(id);
  }

  function friendly(err) {
    var m = String((err && err.message) || err || '');
    if (/pickle_promo_slots/.test(m) && /(does not exist|not find|schema cache)/i.test(m)) {
      return '홍보 영역 테이블이 아직 없습니다. 개발자에게 163번 SQL 적용을 요청해 주세요.';
    }
    if (/row-level security|permission denied|42501/i.test(m)) {
      return '저장 권한이 없습니다. 픽클 내부 직원 계정으로 로그인했는지 확인해 주세요.';
    }
    if (/image_url_ok/.test(m)) return '이미지 주소는 https:// 로 시작해야 합니다.';
    if (/link_url_ok/.test(m)) return '링크는 https://, http:// 또는 / 로 시작해야 합니다.';
    if (/len_ok/.test(m)) return '글자 수 제한을 넘었습니다. (제목 80자 · 내용 300자 · 버튼 20자)';
    return m || '알 수 없는 오류';
  }


  function injectMediaStyle() {
    if (document.getElementById('admin-media-style')) return;
    var st = document.createElement('style');
    st.id = 'admin-media-style';
    st.textContent =
      '.admin-media-grid{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:24px;align-items:start;}' +
      '@media(max-width:820px){.admin-media-grid{grid-template-columns:1fr;}}' +
      '.admin-media-box{position:relative;width:100%;aspect-ratio:4/3;background:#000;border:1px dashed #3f3f46;border-radius:10px;overflow:hidden;display:flex;align-items:center;justify-content:center;}' +
      '.admin-media-box img{width:100%;height:100%;object-fit:contain;display:block;}' +
      '.admin-media-ph{color:#71717a;font-size:.8rem;text-align:center;padding:10px;line-height:1.5;}' +
      '.admin-media-side input[type=file]{width:100%;margin-top:8px;font-size:.8rem;}' +
      '.admin-media-side .btn-action-sm{margin-top:8px;}';
    document.head.appendChild(st);
  }

  function setPreview(prefix, id, url) {
    var img = document.getElementById(prefix + 'Img_' + id);
    var ph = document.getElementById(prefix + 'Ph_' + id);
    if (!img) return;
    if (url) {
      img.src = url;
      img.style.display = 'block';
      if (ph) ph.style.display = 'none';
    } else {
      img.removeAttribute('src');
      img.style.display = 'none';
      if (ph) ph.style.display = 'block';
    }
  }

  function slotHtml(def) {
    var r = rows[def.key] || {};
    var showImage = def.hasImage !== false;
    var k = def.key;
    var preview =
      '<img id="promoImg_' + k + '" alt="" ' + (r.image_url ? 'src="' + esc(r.image_url) + '"' : 'style="display:none;"') + '>' +
      '<span class="admin-media-ph" id="promoPh_' + k + '"' + (r.image_url ? ' style="display:none;"' : '') + '>이미지 없음</span>';
    return (
      '<div class="form-card" data-slot="' + k + '">' +
      '<div class="form-section-title">' + esc(def.title) +
      ' <span id="promoDirty_' + k + '" style="display:none;font-size:.8rem;color:#FCD34D;">● 저장 안 됨</span></div>' +
      '<p class="hint" style="font-size:0.85rem;line-height:1.5;margin:0 0 14px;">' + esc(def.desc) + '</p>' +
      (showImage ? '<div class="admin-media-grid"><div>' : '<div>') +
      '<div class="form-group"><label class="form-label">노출</label>' +
      '<label style="display:flex;align-items:center;gap:8px;font-weight:700;">' +
      '<input type="checkbox" id="promoActive_' + k + '"' + (r.is_active !== false ? ' checked' : '') + '> 이 영역을 사용자에게 보여주기</label></div>' +
      '<div class="form-group"><label class="form-label">제목 (최대 80자)</label>' +
      '<input class="form-input" id="promoHeadline_' + k + '" maxlength="80" value="' + esc(r.headline) + '"></div>' +
      '<div class="form-group"><label class="form-label">내용 (최대 300자)</label>' +
      '<textarea class="form-input form-textarea" id="promoBody_' + k + '" maxlength="300" style="min-height:80px;">' + esc(r.body) + '</textarea></div>' +

      (def.hasLink
        ? '<div class="form-row"><div class="form-group"><label class="form-label">클릭 시 이동 주소 (선택)</label>' +
          '<input class="form-input" id="promoLink_' + k + '" placeholder="https://... 또는 /user_app/event.html" value="' + esc(r.link_url) + '"></div>' +
          '<div class="form-group"><label class="form-label">버튼 문구 (최대 20자)</label>' +
          '<input class="form-input" id="promoLabel_' + k + '" maxlength="20" placeholder="자세히 보기" value="' + esc(r.link_label) + '"></div></div>'
        : '') +
      (def.labelOnly
        ? '<div class="form-group"><label class="form-label">설치 버튼 문구 (최대 20자)</label>' +
          '<input class="form-input" id="promoLabel_' + k + '" maxlength="20" placeholder="설치하기" value="' + esc(r.link_label) + '"></div>'
        : '') +
      '</div>' +
      (showImage
        ? '<div class="admin-media-side"><label class="form-label">이미지 (선택 · JPG/PNG/WEBP/GIF · 2MB 이하)</label>' +
          '<div class="admin-media-box">' + preview + '</div>' +
          '<input type="file" id="promoFile_' + k + '" accept="image/jpeg,image/png,image/webp,image/gif">' +
          '<button type="button" class="btn-action-sm" id="promoImgClear_' + k + '">이미지 삭제</button></div>'
        : '') +
      (showImage ? '</div>' : '') +
      '<button type="button" class="btn-submit-main" id="promoSave_' + k + '">💾 저장</button>' +
      '<p id="promoMsg_' + k + '" style="margin:8px 0 0;font-size:0.85rem;min-height:1.2em;"></p>' +
      '</div>'
    );
  }

  function setMsg(key, text, ok) {
    var m = el('promoMsg_' + key);
    if (!m) return;
    m.textContent = text || '';
    m.style.color = ok ? '#39ff14' : '#ff4d6d';
  }

  async function uploadImage(file) {
    var allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (file.type && allowed.indexOf(file.type) === -1) {
      throw new Error('JPG, PNG, WEBP, GIF 이미지만 올릴 수 있습니다.');
    }
    if (file.size > MAX_BYTES) throw new Error('이미지는 2MB 이하만 올릴 수 있습니다.');
    var m = String(file.name || '').match(/\.([a-zA-Z0-9]+)$/);
    var ext = (m && m[1] ? m[1] : 'jpg').toLowerCase();
    if (['jpg', 'jpeg', 'png', 'webp', 'gif'].indexOf(ext) === -1) ext = 'jpg';
    var path = 'promo/' + Date.now() + '_' + Math.random().toString(36).slice(2, 10) + '.' + ext;
    var sb = getClient();
    var up = await sb.storage.from(IMAGE_BUCKET).upload(path, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type || 'image/jpeg',
    });
    if (up.error) throw up.error;
    return sb.storage.from(IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;
  }

  async function save(def) {
    var k = def.key;
    var btn = el('promoSave_' + k);
    btn.disabled = true;
    setMsg(k, '저장 중...', true);
    try {
      var imageUrl = (rows[k] && rows[k].image_url) || null;
      if (def.hasImage !== false) {
        if (pendingFiles[k]) imageUrl = await uploadImage(pendingFiles[k]);
      } else {
        imageUrl = null;
      }

      var linkEl = el('promoLink_' + k);
      var labelEl = el('promoLabel_' + k);
      var payload = {
        slot_key: k,
        is_active: !!el('promoActive_' + k).checked,
        headline: el('promoHeadline_' + k).value.trim(),
        body: el('promoBody_' + k).value.trim(),
        image_url: imageUrl,
        link_url: linkEl ? linkEl.value.trim() || null : null,
        link_label: labelEl ? labelEl.value.trim() || null : null,
      };

      if (payload.link_url && !/^(https?:\/\/|\/|user_app\/)/i.test(payload.link_url)) {
        throw new Error('링크는 https://, http:// 또는 / 로 시작해야 합니다.');
      }
      if (payload.is_active && !payload.headline && !payload.body && !payload.image_url) {
        throw new Error('제목·내용·이미지 중 하나는 입력해 주세요. (보여주지 않으려면 "노출"을 끄세요)');
      }

      var res = await getClient()
        .from('pickle_promo_slots')
        .upsert(payload, { onConflict: 'slot_key' })
        .select()
        .single();
      if (res.error) throw res.error;

      rows[k] = res.data;
      delete pendingFiles[k];
      try { sessionStorage.removeItem('pickle_promo_slots_v1'); } catch (e) { /* noop */ }
      delete dirty[k];
      var dEl = el('promoDirty_' + k);
      if (dEl) dEl.style.display = 'none';
      setMsg(k, '✅ 저장했습니다. 사용자 화면에는 최대 5분 안에 반영됩니다.', true);
      return true;
    } catch (err) {
      setMsg(k, '❌ ' + friendly(err), false);
      return false;
    } finally {
      btn.disabled = false;
    }
  }

  function markDirty(k) {
    dirty[k] = true;
    var d = el('promoDirty_' + k);
    if (d) d.style.display = '';
  }

  // 변경된 영역을 한 번에 저장
  async function saveAll() {
    var top = el('promoTopMsg');
    var defs = SLOTS.filter(function (d) { return dirty[d.key]; });
    if (!defs.length) {
      if (top) { top.textContent = '저장할 변경 내용이 없습니다.'; top.style.color = '#9a9aa3'; }
      return;
    }
    var ok = 0;
    var fail = 0;
    for (var i = 0; i < defs.length; i++) {
      if (await save(defs[i])) ok++; else fail++;
    }
    if (top) {
      top.textContent = fail
        ? '⚠️ ' + ok + '개 저장, ' + fail + '개 실패 — 실패한 영역 아래의 빨간 메시지를 확인해 주세요.'
        : '✅ ' + ok + '개 영역을 저장했습니다. 사용자 화면에는 최대 5분 안에 반영됩니다.';
      top.style.color = fail ? '#ff4d6d' : '#39ff14';
    }
  }

  function bind(def) {
    var k = def.key;
    el('promoSave_' + k).addEventListener('click', function () { save(def); });

    var file = el('promoFile_' + k);
    if (file) {
      file.addEventListener('change', function () {
        var f = file.files && file.files[0];
        if (!f) return;
        if (f.size > MAX_BYTES) {
          setMsg(k, '❌ 이미지는 2MB 이하만 올릴 수 있습니다.', false);
          file.value = '';
          return;
        }
        pendingFiles[k] = f;
        markDirty(k);
        setPreview('promo', k, URL.createObjectURL(f));
        setMsg(k, '이미지를 골랐습니다. 저장을 눌러야 반영됩니다.', true);
      });
    }

    var clear = el('promoImgClear_' + k);
    if (clear) {
      clear.addEventListener('click', function () {
        delete pendingFiles[k];
        if (file) file.value = '';
        if (rows[k]) rows[k].image_url = null;
        markDirty(k);
        setPreview('promo', k, null);
        setMsg(k, '이미지를 비웠습니다. 저장을 눌러야 반영됩니다.', true);
      });
    }
  }

  async function ensureInit() {
    if (window.AdminOnboarding && window.AdminOnboarding.ensureInit) window.AdminOnboarding.ensureInit();
    if (inited) return;
    var host = el('promoSlotsHost');
    if (!host) return;
    inited = true;
    injectMediaStyle();
    host.innerHTML = '<p class="hint">불러오는 중...</p>';
    try {
      var res = await getClient().from('pickle_promo_slots').select('*');
      if (res.error) throw res.error;
      (res.data || []).forEach(function (r) { rows[r.slot_key] = r; });
    } catch (err) {
      host.innerHTML = '<p style="color:#ff4d6d;font-weight:700;">❌ ' + esc(friendly(err)) + '</p>';
      inited = false;
      return;
    }
    host.innerHTML =
      '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px;">' +
      '<button type="button" class="btn-action-sm btn-primary" id="promoSaveAll">💾 변경된 영역 모두 저장</button>' +
      '<span id="promoTopMsg" style="font-size:.85rem;"></span></div>' +
      SLOTS.map(slotHtml).join('');
    SLOTS.forEach(bind);
    el('promoSaveAll').addEventListener('click', saveAll);
    ['input', 'change'].forEach(function (evt) {
      host.addEventListener(evt, function (e) {
        var card = e.target && e.target.closest ? e.target.closest('.form-card') : null;
        if (!card || (e.target && e.target.type === 'file')) return;
        var k = card.getAttribute('data-slot');
        if (k) markDirty(k);
      });
    });
    window.addEventListener('beforeunload', function (e) {
      if (Object.keys(dirty).length) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  window.AdminPromo = { ensureInit: ensureInit };

  // 주소에 #promo 로 바로 들어온 경우(이 스크립트가 늦게 로드되므로) 직접 한 번 시작
  function autoStart() {
    var sec = document.getElementById('sectionPromo');
    if (sec && sec.classList.contains('active')) ensureInit();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoStart);
  else autoStart();
})();
