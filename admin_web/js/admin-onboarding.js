/**
 * P!CKLE Admin — 첫 방문 이용 가이드 카드 관리
 * 테이블: pickle_onboarding_slides (164번 SQL)
 */
(function () {
  'use strict';

  var IMAGE_BUCKET = 'event_images';
  var MAX_BYTES = 2 * 1024 * 1024;
  var MAX_SLIDES = 10;

  var dbClient = null;
  var inited = false;
  var rows = [];
  var pendingFiles = {}; // id -> File
  var tmpSeq = 0;

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function el(id) {
    return document.getElementById(id);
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

  function friendly(err) {
    var m = String((err && err.message) || err || '');
    if (/pickle_onboarding_slides/.test(m) && /(does not exist|not find|schema cache)/i.test(m)) {
      return '이용 가이드 테이블이 아직 없습니다. 개발자에게 164번 SQL 적용을 요청해 주세요.';
    }
    if (/row-level security|permission denied|42501/i.test(m)) {
      return '저장 권한이 없습니다. 픽클 내부 직원 계정으로 로그인했는지 확인해 주세요.';
    }
    if (/image_url_ok/.test(m)) return '이미지 주소는 https:// 로 시작해야 합니다.';
    if (/len_ok/.test(m)) return '글자 수 제한을 넘었습니다. (제목 40자 · 설명 200자 · 이모지 8자)';
    return m || '알 수 없는 오류';
  }

  function setMsg(id, text, ok) {
    var m = el('onbMsg_' + id);
    if (!m) return;
    m.textContent = text || '';
    m.style.color = ok ? '#39ff14' : '#ff4d6d';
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

  function cardHtml(r, i) {
    var id = r.id;
    var last = i === rows.length - 1;
    var shownImg = r._preview || r.image_url;
    var img =
      '<img id="onbImg_' + id + '" alt="" ' + (shownImg ? 'src="' + esc(shownImg) + '"' : 'style="display:none;"') + '>' +
      '<span class="admin-media-ph" id="onbPh_' + id + '"' + (shownImg ? ' style="display:none;"' : '') + '>이미지 없음<br>(이모지로 표시돼요)</span>';
    return (
      '<div class="form-card" data-id="' + esc(id) + '">' +
      '<div class="form-section-title">' + (i + 1) + '번째 카드' +
      (r._isNew ? ' <span style="font-size:.75rem;color:var(--neon-pink);">(새 카드 · 저장 전)</span>' : '') +
      ' <span id="onbDirty_' + id + '" style="font-size:.8rem;color:#FCD34D;' + (r._dirty && !r._isNew ? '' : 'display:none;') + '">● 저장 안 됨</span></div>' +
      '<div class="admin-media-grid"><div>' +
      '<div class="form-group"><label style="display:flex;align-items:center;gap:8px;font-weight:700;">' +
      '<input type="checkbox" id="onbActive_' + id + '"' + (r.is_active !== false ? ' checked' : '') + '> 사용자에게 보여주기</label></div>' +
      '<div class="form-row">' +
      '<div class="form-group"><label class="form-label">제목 (최대 40자)</label>' +
      '<input class="form-input" id="onbTitle_' + id + '" maxlength="40" value="' + esc(r.title) + '"></div>' +
      '<div class="form-group"><label class="form-label">이모지 (이미지가 없을 때 크게 표시)</label>' +
      '<input class="form-input" id="onbEmoji_' + id + '" maxlength="8" value="' + esc(r.emoji) + '"></div></div>' +
      '<div class="form-group"><label class="form-label">설명 (최대 200자)</label>' +
      '<textarea class="form-input form-textarea" id="onbBody_' + id + '" maxlength="200" style="min-height:90px;">' + esc(r.body) + '</textarea></div>' +
      '</div>' +
      '<div class="admin-media-side"><label class="form-label">이미지 (선택 · 가로 4:3 권장 · 2MB 이하)</label>' +
      '<div class="admin-media-box">' + img + '</div>' +
      '<input type="file" id="onbFile_' + id + '" accept="image/jpeg,image/png,image/webp,image/gif">' +
      '<button type="button" class="btn-action-sm" id="onbImgClear_' + id + '">이미지 삭제</button></div>' +
      '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
      '<button type="button" class="btn-action-sm" id="onbUp_' + id + '"' + (i === 0 || r._isNew ? ' disabled' : '') + '>↑ 위로</button>' +
      '<button type="button" class="btn-action-sm" id="onbDown_' + id + '"' + (last || r._isNew ? ' disabled' : '') + '>↓ 아래로</button>' +
      '<button type="button" class="btn-action-sm" id="onbDel_' + id + '" style="margin-left:auto;color:var(--neon-pink);">🗑 삭제</button></div>' +
      '<button type="button" class="btn-submit-main" id="onbSave_' + id + '">💾 저장</button>' +
      '<p id="onbMsg_' + id + '" style="margin:8px 0 0;font-size:.85rem;min-height:1.2em;"></p>' +
      '</div>'
    );
  }

  // 화면에 입력만 해 둔(저장 안 한) 내용을 잃지 않도록, 다시 그리기 전에 입력칸 값을 rows 에 옮겨 둡니다.
  function captureDrafts() {
    rows.forEach(function (r) {
      if (r._fresh) return;
      var t = el('onbTitle_' + r.id);
      if (!t) return;
      r.title = t.value;
      r.body = el('onbBody_' + r.id).value;
      r.emoji = el('onbEmoji_' + r.id).value;
      r.is_active = !!el('onbActive_' + r.id).checked;
    });
  }

  function anyDirty() {
    return rows.some(function (r) { return r._dirty || r._isNew; });
  }

  function markDirty(id) {
    var r = findRow(id);
    if (!r) return;
    r._dirty = true;
    var d = el('onbDirty_' + id);
    if (d && !r._isNew) d.style.display = '';
  }

  function render() {
    captureDrafts();
    var host = el('onboardingHost');
    var list = el('onboardingList');
    if (!host || !list) return;
    list.innerHTML = rows.length
      ? rows.map(cardHtml).join('')
      : '<p class="hint">등록된 카드가 없습니다. 카드가 하나도 없거나 모두 꺼져 있으면 첫 방문 가이드는 뜨지 않습니다.</p>';
    rows.forEach(bind);
    var add = el('onbAdd');
    if (add) add.disabled = rows.length >= MAX_SLIDES;
  }

  function clearCache() {
    try { sessionStorage.removeItem('pickle_onboarding_slides_v1'); } catch (e) { /* noop */ }
  }

  async function uploadImage(file) {
    var allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (file.type && allowed.indexOf(file.type) === -1) throw new Error('JPG, PNG, WEBP, GIF 이미지만 올릴 수 있습니다.');
    if (file.size > MAX_BYTES) throw new Error('이미지는 2MB 이하만 올릴 수 있습니다.');
    var m = String(file.name || '').match(/\.([a-zA-Z0-9]+)$/);
    var ext = (m && m[1] ? m[1] : 'jpg').toLowerCase();
    if (['jpg', 'jpeg', 'png', 'webp', 'gif'].indexOf(ext) === -1) ext = 'jpg';
    var path = 'onboarding/' + Date.now() + '_' + Math.random().toString(36).slice(2, 10) + '.' + ext;
    var sb = getClient();
    var up = await sb.storage.from(IMAGE_BUCKET).upload(path, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type || 'image/jpeg',
    });
    if (up.error) throw up.error;
    return sb.storage.from(IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;
  }

  function findRow(id) {
    for (var i = 0; i < rows.length; i++) if (rows[i].id === id) return rows[i];
    return null;
  }

  async function save(id) {
    var r = findRow(id);
    if (!r) return;
    var btn = el('onbSave_' + id);
    btn.disabled = true;
    setMsg(id, '저장 중...', true);
    try {
      var imageUrl = r.image_url || null;
      if (pendingFiles[id]) imageUrl = await uploadImage(pendingFiles[id]);
      var payload = {
        sort_order: rows.indexOf(r) + 1,
        is_active: !!el('onbActive_' + id).checked,
        emoji: el('onbEmoji_' + id).value.trim(),
        title: el('onbTitle_' + id).value.trim(),
        body: el('onbBody_' + id).value.trim(),
        image_url: imageUrl,
      };
      if (payload.is_active && !payload.title && !payload.body && !payload.image_url) {
        throw new Error('제목·설명·이미지 중 하나는 입력해 주세요. (보여주지 않으려면 "보여주기"를 끄세요)');
      }
      var q = getClient().from('pickle_onboarding_slides');
      var res = r._isNew
        ? await q.insert(payload).select().single()
        : await q.update(payload).eq('id', id).select().single();
      if (res.error) throw res.error;
      delete pendingFiles[id];
      clearCache();
      var idx = rows.indexOf(r);
      res.data._fresh = true;
      rows[idx] = res.data;
      render();
      delete res.data._fresh;
      setMsg(res.data.id, '✅ 저장했습니다. 사용자 화면에는 최대 5분 안에 반영됩니다.', true);
      return true;
    } catch (err) {
      setMsg(id, '❌ ' + friendly(err), false);
      btn.disabled = false;
      return false;
    }
  }

  // 변경된 카드(새 카드 포함)를 한 번에 저장
  async function saveAll() {
    var top = el('onbTopMsg');
    var ids = rows.filter(function (r) { return r._dirty || r._isNew; }).map(function (r) { return r.id; });
    if (!ids.length) {
      if (top) { top.textContent = '저장할 변경 내용이 없습니다.'; top.style.color = '#9a9aa3'; }
      return;
    }
    var okCount = 0;
    var failCount = 0;
    for (var i = 0; i < ids.length; i++) {
      var ok = await save(ids[i]);
      if (ok) okCount++; else failCount++;
    }
    top = el('onbTopMsg');
    if (top) {
      top.textContent = failCount
        ? '⚠️ ' + okCount + '개 저장, ' + failCount + '개 실패 — 실패한 카드 아래의 빨간 메시지를 확인해 주세요.'
        : '✅ ' + okCount + '개 카드를 저장했습니다. 사용자 화면에는 최대 5분 안에 반영됩니다.';
      top.style.color = failCount ? '#ff4d6d' : '#39ff14';
    }
  }

  async function remove(id) {
    var r = findRow(id);
    if (!r) return;
    if (!r._isNew && !window.confirm('이 카드를 삭제할까요? 되돌릴 수 없습니다.')) return;
    try {
      if (!r._isNew) {
        var res = await getClient().from('pickle_onboarding_slides').delete().eq('id', id);
        if (res.error) throw res.error;
      }
      delete pendingFiles[id];
      rows.splice(rows.indexOf(r), 1);
      clearCache();
      render();
    } catch (err) {
      setMsg(id, '❌ ' + friendly(err), false);
    }
  }

  // 순서 바꾸기: 저장된 카드끼리만. 바뀐 순서 번호를 바로 저장
  async function move(id, dir) {
    var i = rows.indexOf(findRow(id));
    var j = i + dir;
    if (i < 0 || j < 0 || j >= rows.length || rows[i]._isNew || rows[j]._isNew) return;
    var a = rows[i];
    var b = rows[j];
    try {
      var q = getClient().from('pickle_onboarding_slides');
      var r1 = await q.update({ sort_order: j + 1 }).eq('id', a.id);
      if (r1.error) throw r1.error;
      var r2 = await getClient().from('pickle_onboarding_slides').update({ sort_order: i + 1 }).eq('id', b.id);
      if (r2.error) throw r2.error;
      a.sort_order = j + 1;
      b.sort_order = i + 1;
      rows[i] = b;
      rows[j] = a;
      clearCache();
      render();
    } catch (err) {
      setMsg(id, '❌ ' + friendly(err), false);
    }
  }

  function bind(r) {
    var id = r.id;
    el('onbSave_' + id).addEventListener('click', function () { save(id); });
    el('onbDel_' + id).addEventListener('click', function () { remove(id); });
    el('onbUp_' + id).addEventListener('click', function () { move(id, -1); });
    el('onbDown_' + id).addEventListener('click', function () { move(id, 1); });

    var file = el('onbFile_' + id);
    file.addEventListener('change', function () {
      var f = file.files && file.files[0];
      if (!f) return;
      if (f.size > MAX_BYTES) {
        setMsg(id, '❌ 이미지는 2MB 이하만 올릴 수 있습니다.', false);
        file.value = '';
        return;
      }
      pendingFiles[id] = f;
      r._preview = URL.createObjectURL(f);
      markDirty(id);
      setPreview('onb', id, r._preview);
      setMsg(id, '이미지를 골랐습니다. 저장을 눌러야 반영됩니다.', true);
    });
    el('onbImgClear_' + id).addEventListener('click', function () {
      delete pendingFiles[id];
      file.value = '';
      r.image_url = null;
      r._preview = null;
      markDirty(id);
      setPreview('onb', id, null);
      setMsg(id, '이미지를 비웠습니다. 저장을 눌러야 반영됩니다.', true);
    });
  }

  function addCard() {
    if (rows.length >= MAX_SLIDES) return;
    rows.push({ id: 'new_' + ++tmpSeq, _isNew: true, is_active: true, title: '', body: '', emoji: '🥒', image_url: null });
    render();
  }

  async function ensureInit() {
    if (inited) return;
    var host = el('onboardingHost');
    if (!host) return;
    injectMediaStyle();
    inited = true;
    host.innerHTML =
      '<div class="form-section-title" style="margin-top:10px;">📖 첫 방문 이용 가이드 카드</div>' +
      '<p class="hint" style="font-size:.9rem;line-height:1.5;margin:0 0 12px;">' +
      '처음 접속한 사용자에게 메인 화면에서 한 번 보여주는 단계별 안내입니다. (최대 ' + MAX_SLIDES + '장, 위에서부터 차례로 표시) ' +
      '설정 화면의 "이용 가이드"에서 언제든 다시 볼 수 있어요.</p>' +
      '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px;">' +
      '<button type="button" class="btn-action-sm btn-primary" id="onbSaveAll">💾 변경된 카드 모두 저장</button>' +
      '<span id="onbTopMsg" style="font-size:.85rem;"></span></div>' +
      '<div id="onboardingList"><p class="hint">불러오는 중...</p></div>' +
      '<button type="button" class="btn-action-sm btn-primary" id="onbAdd" style="margin-top:6px;">＋ 카드 추가</button>';
    try {
      var res = await getClient()
        .from('pickle_onboarding_slides')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('updated_at', { ascending: true });
      if (res.error) throw res.error;
      rows = res.data || [];
    } catch (err) {
      host.innerHTML = '<p style="color:#ff4d6d;font-weight:700;">❌ ' + esc(friendly(err)) + '</p>';
      inited = false;
      return;
    }
    el('onbAdd').addEventListener('click', addCard);
    el('onbSaveAll').addEventListener('click', saveAll);
    var listEl = el('onboardingList');
    ['input', 'change'].forEach(function (evt) {
      listEl.addEventListener(evt, function (e) {
        var card = e.target && e.target.closest ? e.target.closest('.form-card') : null;
        if (!card) return;
        if (e.target.type === 'file') return; // 파일 선택은 별도 처리
        markDirty(card.getAttribute('data-id'));
      });
    });
    window.addEventListener('beforeunload', function (e) {
      if (anyDirty()) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
    render();
  }

  window.AdminOnboarding = { ensureInit: ensureInit };
})();
