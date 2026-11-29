/**
 * P!CKLE — 홍보 영역 (관리자 편집)
 *   1) PC 화면(폭 1000px 이상) 앱 화면 좌우 여백 패널   : pc_left / pc_right
 *   2) 폰 가로 모드 안내 화면의 홍보 영역               : landscape
 *   3) 메인 화면 "앱처럼 설치하기" 안내 배너            : install_banner
 *
 * 문구·이미지·링크는 DB 테이블 pickle_promo_slots (관리자 > 이벤트 관리 > 홍보 영역)에서 가져옵니다.
 * 테이블이 없거나 불러오지 못하면 아무 것도 보여주지 않고 조용히 넘어갑니다. (앱 동작에 영향 없음)
 * 서비스 워커(/sw.js)는 "앱 설치"가 가능하도록 등록만 하며, 화면을 캐시하지 않습니다.
 */
(function () {
  'use strict';

  if (window.__PICKLE_PROMO_LOADED__) return;
  window.__PICKLE_PROMO_LOADED__ = true;

  var CACHE_KEY = 'pickle_promo_slots_v1';
  var CACHE_MS = 5 * 60 * 1000; // 관리자가 바꾼 내용은 최대 5분 안에 반영
  var INSTALL_DISMISS_KEY = 'pickle_install_dismiss_until';
  var INSTALL_DISMISS_DAYS = 7;

  var deferredInstallPrompt = null;
  var slotsLoaded = null; // { slot_key: row }
  var installShown = false;

  /* ───────── 유틸 ───────── */

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeImageUrl(u) {
    var s = String(u || '').trim();
    return /^https:\/\//i.test(s) ? s : '';
  }

  // 링크: https/http 또는 사이트 안 경로만 허용 (javascript: 등 차단)
  function safeLink(u) {
    var s = String(u || '').trim();
    if (!s) return null;
    if (/^https?:\/\//i.test(s)) {
      var external = false;
      try {
        external = new URL(s).origin !== location.origin;
      } catch (e) {
        return null;
      }
      return { href: s, external: external };
    }
    if (s.charAt(0) === '/') return { href: s, external: false };
    if (/^user_app\//i.test(s)) return { href: '/' + s, external: false };
    return null;
  }

  function readJsonStorage(storage, key) {
    try {
      var raw = storage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function writeJsonStorage(storage, key, value) {
    try {
      storage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* noop */
    }
  }

  function isStandalone() {
    try {
      return (
        (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
        window.navigator.standalone === true
      );
    } catch (e) {
      return false;
    }
  }

  function isInAppBrowser() {
    return /KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|Line\/|DaumApps|; wv\)/i.test(
      navigator.userAgent || ''
    );
  }

  function isIOS() {
    var ua = navigator.userAgent || '';
    return (
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1)
    );
  }

  function isHomePage() {
    var p = location.pathname || '/';
    return p === '/' || /\/index\.html$/i.test(p);
  }

  /* ───────── 데이터 ───────── */

  function loadSlots() {
    var cached = readJsonStorage(window.sessionStorage, CACHE_KEY);
    if (cached && cached.t && Date.now() - cached.t < CACHE_MS && cached.slots) {
      return Promise.resolve(cached.slots);
    }

    var cfg = window.PICKLE_SUPABASE_CONFIG;
    if (!cfg || !cfg.url || !cfg.anonKey) return Promise.resolve(null);

    var base = String(cfg.url).replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
    var url =
      base +
      '/rest/v1/pickle_promo_slots?select=slot_key,is_active,headline,body,image_url,link_url,link_label';

    return fetch(url, {
      headers: { apikey: cfg.anonKey, Authorization: 'Bearer ' + cfg.anonKey },
    })
      .then(function (res) {
        if (!res.ok) throw new Error('promo http ' + res.status);
        return res.json();
      })
      .then(function (rows) {
        var map = {};
        (rows || []).forEach(function (r) {
          if (r && r.slot_key) map[r.slot_key] = r;
        });
        writeJsonStorage(window.sessionStorage, CACHE_KEY, { t: Date.now(), slots: map });
        return map;
      })
      .catch(function () {
        return null;
      });
  }

  /* ───────── 스타일 ───────── */

  function injectStyle() {
    if (document.getElementById('pickle-promo-style')) return;
    var css =
      /* PC 좌우 패널 */
      '.pickle-side{display:none;position:fixed;top:0;bottom:0;width:calc(50% - var(--pickle-shell-max,480px)/2);' +
      'box-sizing:border-box;padding:24px;align-items:center;justify-content:center;z-index:1;pointer-events:none;}' +
      '.pickle-side--left{left:0;}.pickle-side--right{right:0;}' +
      '@media screen and (min-width:1000px){.pickle-side{display:flex;}}' +
      '.pickle-promo{pointer-events:auto;display:block;width:100%;max-width:300px;box-sizing:border-box;' +
      'padding:22px 20px;border:1px solid #333;border-radius:20px;background:#111;color:#fcfcfc;text-decoration:none;' +
      "font-family:'Pretendard',-apple-system,sans-serif;word-break:keep-all;text-align:center;}" +
      'a.pickle-promo:hover{border-color:#39ff14;}' +
      '.pickle-promo__img{display:block;width:100%;height:auto;max-height:260px;object-fit:cover;border-radius:12px;margin:0 0 14px;background:#000;}' +
      '.pickle-promo__headline{font-size:1.25rem;font-weight:800;line-height:1.35;letter-spacing:-0.5px;color:#39ff14;margin:0 0 10px;}' +
      '.pickle-promo__body{font-size:0.92rem;line-height:1.6;color:#b9b9c2;margin:0;white-space:pre-line;}' +
      '.pickle-promo__cta{display:inline-block;margin-top:16px;padding:9px 18px;border-radius:999px;background:#ff007f;color:#fff;font-size:0.85rem;font-weight:700;}' +
      /* 가로 안내 화면 */
      '.landscape-warning.has-promo{flex-direction:row;gap:36px;}' +
      '.landscape-warning__main{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;flex:0 1 44%;}' +
      '.landscape-warning .pickle-promo{max-width:340px;max-height:82vh;overflow:hidden;padding:14px 16px;flex:0 1 44%;}' +
      '.landscape-warning .pickle-promo__img{max-height:34vh;margin-bottom:8px;}' +
      '.landscape-warning .pickle-promo__headline{font-size:1.05rem;margin-bottom:6px;}' +
      '.landscape-warning .pickle-promo__body{font-size:0.82rem;line-height:1.45;}' +
      '.landscape-warning .pickle-promo__cta{margin-top:8px;padding:6px 14px;font-size:0.78rem;}' +
      /* 설치 안내 배너 */
      '.pickle-install{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(76px + env(safe-area-inset-bottom,0px));' +
      'width:calc(100% - 24px);max-width:456px;box-sizing:border-box;z-index:1200;display:flex;align-items:center;gap:12px;' +
      "padding:12px 14px;border:1px solid #39ff14;border-radius:16px;background:#111;color:#fcfcfc;font-family:'Pretendard',-apple-system,sans-serif;" +
      'box-shadow:0 6px 24px rgba(0,0,0,.6);word-break:keep-all;}' +
      '.pickle-install__txt{flex:1;min-width:0;}' +
      '.pickle-install__title{font-size:0.92rem;font-weight:800;line-height:1.3;}' +
      '.pickle-install__sub{font-size:0.78rem;color:#b9b9c2;line-height:1.4;margin-top:2px;}' +
      '.pickle-install__btn{flex:none;border:0;border-radius:999px;background:#39ff14;color:#000;font-weight:800;font-size:0.82rem;padding:9px 14px;cursor:pointer;}' +
      '.pickle-install__close{flex:none;border:0;background:transparent;color:#8d8d96;font-size:1.1rem;padding:4px 6px;cursor:pointer;}' +
      '.pickle-install__guide{margin-top:8px;padding-top:8px;border-top:1px solid #333;font-size:0.8rem;line-height:1.55;color:#e8e8ee;}';

    var style = document.createElement('style');
    style.id = 'pickle-promo-style';
    style.textContent = css;
    document.head.appendChild(style);
  }

  /* ───────── 카드 HTML ───────── */

  function cardHtml(slot) {
    var img = safeImageUrl(slot.image_url);
    var link = safeLink(slot.link_url);
    var headline = String(slot.headline || '').trim();
    var body = String(slot.body || '').trim();
    var label = String(slot.link_label || '').trim() || '자세히 보기';
    if (!img && !headline && !body) return '';

    var inner =
      (img ? '<img class="pickle-promo__img" src="' + esc(img) + '" alt="" loading="lazy">' : '') +
      (headline ? '<p class="pickle-promo__headline">' + esc(headline) + '</p>' : '') +
      (body ? '<p class="pickle-promo__body">' + esc(body) + '</p>' : '') +
      (link ? '<span class="pickle-promo__cta">' + esc(label) + '</span>' : '');

    if (link) {
      return (
        '<a class="pickle-promo" href="' +
        esc(link.href) +
        '"' +
        (link.external ? ' target="_blank" rel="noopener noreferrer"' : '') +
        '>' +
        inner +
        '</a>'
      );
    }
    return '<div class="pickle-promo">' + inner + '</div>';
  }

  /* ───────── 1) PC 좌우 패널 ───────── */

  function renderSidePanels(slots) {
    [
      ['pc_left', 'pickle-side--left'],
      ['pc_right', 'pickle-side--right'],
    ].forEach(function (pair) {
      var slot = slots[pair[0]];
      var existing = document.querySelector('.pickle-side[data-slot="' + pair[0] + '"]');
      if (existing) existing.parentNode.removeChild(existing);
      if (!slot || !slot.is_active) return;
      var html = cardHtml(slot);
      if (!html) return;
      var el = document.createElement('aside');
      el.className = 'pickle-side ' + pair[1];
      el.setAttribute('data-slot', pair[0]);
      el.innerHTML = html;
      document.body.appendChild(el);
    });
  }

  /* ───────── 2) 가로 모드 안내 화면 ───────── */

  function renderLandscape(slots) {
    var slot = slots.landscape;
    var html = slot && slot.is_active ? cardHtml(slot) : '';
    var warnings = document.querySelectorAll('.landscape-warning');
    Array.prototype.forEach.call(warnings, function (el) {
      var oldPromo = el.querySelector('.pickle-promo');
      if (oldPromo) oldPromo.parentNode.removeChild(oldPromo);
      if (!html) {
        el.classList.remove('has-promo');
        return;
      }
      if (!el.querySelector('.landscape-warning__main')) {
        var main = document.createElement('div');
        main.className = 'landscape-warning__main';
        while (el.firstChild) main.appendChild(el.firstChild);
        el.appendChild(main);
      }
      var holder = document.createElement('div');
      holder.innerHTML = html;
      el.appendChild(holder.firstChild);
      el.classList.add('has-promo');
    });
  }

  /* ───────── 3) 설치 안내 배너 ───────── */

  function installDismissed() {
    try {
      var until = Number(localStorage.getItem(INSTALL_DISMISS_KEY) || 0);
      return Number.isFinite(until) && Date.now() < until;
    } catch (e) {
      return false;
    }
  }

  function dismissInstall(days) {
    try {
      localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now() + days * 24 * 60 * 60 * 1000));
    } catch (e) {
      /* noop */
    }
    var el = document.getElementById('pickle-install-banner');
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function showInstallBanner(slot, mode) {
    if (installShown || document.getElementById('pickle-install-banner')) return;
    installShown = true;

    var title = String(slot.headline || '').trim() || '픽클을 앱처럼 설치해 보세요';
    var sub = String(slot.body || '').trim();
    var btnLabel = mode === 'ios' ? '설치 방법' : String(slot.link_label || '').trim() || '설치하기';

    var el = document.createElement('div');
    el.id = 'pickle-install-banner';
    el.className = 'pickle-install';
    el.innerHTML =
      '<div class="pickle-install__txt">' +
      '<div class="pickle-install__title">' + esc(title) + '</div>' +
      (sub ? '<div class="pickle-install__sub">' + esc(sub) + '</div>' : '') +
      '<div class="pickle-install__guide" hidden>' +
      "① 화면의 <strong>공유 버튼</strong>(□ 위쪽 화살표)을 누르세요.<br>" +
      "② <strong>'홈 화면에 추가'</strong>를 선택하세요.<br>" +
      "③ 오른쪽 위 <strong>'추가'</strong>를 누르면 끝!" +
      '</div>' +
      '</div>' +
      '<button type="button" class="pickle-install__btn">' + esc(btnLabel) + '</button>' +
      '<button type="button" class="pickle-install__close" aria-label="닫기">✕</button>';

    document.body.appendChild(el);

    el.querySelector('.pickle-install__close').addEventListener('click', function () {
      dismissInstall(INSTALL_DISMISS_DAYS);
    });

    el.querySelector('.pickle-install__btn').addEventListener('click', function () {
      if (mode === 'ios') {
        var guide = el.querySelector('.pickle-install__guide');
        if (guide) guide.hidden = !guide.hidden;
        return;
      }
      if (!deferredInstallPrompt) return;
      var promptEvent = deferredInstallPrompt;
      deferredInstallPrompt = null;
      promptEvent.prompt();
      if (promptEvent.userChoice && promptEvent.userChoice.then) {
        promptEvent.userChoice.then(function (choice) {
          if (choice && choice.outcome === 'accepted') {
            dismissInstall(365);
          } else {
            dismissInstall(INSTALL_DISMISS_DAYS);
          }
        });
      }
    });
  }

  function onboardingGateOpen() {
    try {
      return (
        localStorage.getItem('pickle_onboarding_done') === '1' ||
        sessionStorage.getItem('pickle_onboarding_none') === '1'
      );
    } catch (e) {
      return false;
    }
  }

  function maybeShowInstall() {
    if (!slotsLoaded || installShown) return;
    var slot = slotsLoaded.install_banner;
    if (!slot || !slot.is_active) return;
    if (!isHomePage() || isStandalone() || installDismissed() || isInAppBrowser()) return;
    // 첫 방문 이용 가이드(pickle-onboarding.js)가 있으면, 가이드를 본 뒤 다음 방문부터 설치 안내를 보여줍니다.
    if (window.__PICKLE_ONBOARDING_LOADED__ && !onboardingGateOpen()) return;

    if (isIOS()) {
      showInstallBanner(slot, 'ios');
    } else if (deferredInstallPrompt) {
      showInstallBanner(slot, 'android');
    }
  }

  /* ───────── 시작 ───────── */

  // 설치 가능 신호는 빨리 올 수 있으므로 스크립트 시작 즉시 받아 둔다 (메인 화면에서만)
  if (isHomePage()) {
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredInstallPrompt = e;
      maybeShowInstall();
    });
  }

  // 보여줄 가이드 카드가 없다고 확인되면(관리자가 모두 끈 경우) 설치 안내를 바로 진행
  window.addEventListener('pickle-onboarding-none', function () {
    maybeShowInstall();
  });

  window.addEventListener('appinstalled', function () {
    deferredInstallPrompt = null;
    dismissInstall(365);
  });

  function boot() {
    injectStyle();
    loadSlots().then(function (slots) {
      if (!slots) return;
      slotsLoaded = slots;
      renderSidePanels(slots);
      renderLandscape(slots);
      maybeShowInstall();
    });

    // 서비스 워커: "앱 설치" 가능하게 하는 용도. 화면은 캐시하지 않고 항상 최신을 사용합니다.
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('/sw.js').catch(function () {
          /* noop */
        });
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
