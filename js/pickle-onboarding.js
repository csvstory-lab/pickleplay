/**
 * P!CKLE — 첫 방문 이용 가이드(온보딩)
 *  - 메인 화면에서 "이 기기에서 처음"이면 한 번 자동으로 뜹니다. (건너뛰기·끝까지 보기 모두 "봤음"으로 기록)
 *  - 설정 화면 등에서 window.PickleOnboarding.open() 으로 언제든 다시 열 수 있습니다.
 *  - 카드 내용은 DB 테이블 pickle_onboarding_slides (관리자 > 이벤트 관리 > 홍보 영역)에서 가져옵니다.
 *    테이블이 없거나 불러오지 못하면 아무 것도 보여주지 않고 조용히 넘어갑니다.
 */
(function () {
  'use strict';

  if (window.__PICKLE_ONBOARDING_LOADED__) return;
  window.__PICKLE_ONBOARDING_LOADED__ = true;

  var DONE_KEY = 'pickle_onboarding_done';
  var NONE_KEY = 'pickle_onboarding_none'; // 이번 방문에 보여줄 카드가 없음 (설치 안내 배너 순서 조정용)
  var CACHE_KEY = 'pickle_onboarding_slides_v1';
  var CACHE_MS = 5 * 60 * 1000;

  var overlay = null;
  var slides = [];
  var index = 0;
  var lastFocus = null;

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isHomePage() {
    var p = location.pathname || '/';
    return p === '/' || /\/index\.html$/i.test(p);
  }

  function isDone() {
    try {
      return localStorage.getItem(DONE_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function markDone() {
    try {
      localStorage.setItem(DONE_KEY, '1');
    } catch (e) {
      /* noop */
    }
  }

  function signalNone() {
    try {
      sessionStorage.setItem(NONE_KEY, '1');
    } catch (e) {
      /* noop */
    }
    try {
      window.dispatchEvent(new Event('pickle-onboarding-none'));
    } catch (e) {
      /* noop */
    }
  }

  function safeImage(u) {
    var s = String(u || '').trim();
    return /^https:\/\//i.test(s) ? s : '';
  }

  function loadSlides() {
    try {
      var raw = sessionStorage.getItem(CACHE_KEY);
      var c = raw ? JSON.parse(raw) : null;
      if (c && c.t && Date.now() - c.t < CACHE_MS && c.slides) return Promise.resolve(c.slides);
    } catch (e) {
      /* noop */
    }

    var cfg = window.PICKLE_SUPABASE_CONFIG;
    if (!cfg || !cfg.url || !cfg.anonKey) return Promise.resolve(null);
    var base = String(cfg.url).replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
    var url =
      base +
      '/rest/v1/pickle_onboarding_slides?select=id,sort_order,emoji,title,body,image_url' +
      '&is_active=eq.true&order=sort_order.asc,updated_at.asc&limit=10';

    return fetch(url, { headers: { apikey: cfg.anonKey, Authorization: 'Bearer ' + cfg.anonKey } })
      .then(function (res) {
        if (!res.ok) throw new Error('onboarding http ' + res.status);
        return res.json();
      })
      .then(function (rows) {
        var list = (rows || []).filter(function (r) {
          return r && (String(r.title || '').trim() || String(r.body || '').trim() || safeImage(r.image_url));
        });
        try {
          sessionStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), slides: list }));
        } catch (e) {
          /* noop */
        }
        return list;
      })
      .catch(function () {
        return null;
      });
  }

  function injectStyle() {
    if (document.getElementById('pickle-onb-style')) return;
    var css =
      '.pickle-onb{position:fixed;inset:0;z-index:99995;display:flex;align-items:center;justify-content:center;' +
      'background:rgba(0,0,0,.9);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);padding:16px;box-sizing:border-box;font-family:\'Pretendard\',-apple-system,sans-serif;word-break:keep-all;}' +
      '.pickle-onb__card{position:relative;width:100%;max-width:400px;max-height:100%;display:flex;flex-direction:column;overflow:hidden;' +
      'background:#25252b;color:#fcfcfc;border:2px solid rgba(74,222,128,.65);border-radius:24px;box-shadow:0 0 0 1px rgba(255,255,255,.06),0 0 36px rgba(74,222,128,.28),0 16px 48px rgba(0,0,0,.7);}' +
      '.pickle-onb__skip{position:absolute;top:12px;right:12px;z-index:2;border:0;background:rgba(0,0,0,.55);color:#e8e8ee;font-size:.82rem;font-weight:700;padding:7px 12px;border-radius:999px;cursor:pointer;}' +
      '.pickle-onb__viewport{overflow:hidden;touch-action:pan-y;}' +
      '.pickle-onb__track{display:flex;transition:transform .3s ease;will-change:transform;}' +
      '.pickle-onb__slide{flex:0 0 100%;box-sizing:border-box;padding:0 24px 8px;text-align:center;display:flex;flex-direction:column;align-items:center;}' +
      '.pickle-onb__media{width:calc(100% + 48px);margin:0 -24px 18px;aspect-ratio:4/3;max-height:42vh;display:flex;align-items:center;justify-content:center;overflow:hidden;background:#0a0a0c;}' +
      '.pickle-onb__media--emoji{aspect-ratio:auto;height:190px;padding-top:30px;box-sizing:border-box;background:transparent;}' +
      '.pickle-onb__media img{width:100%;height:100%;object-fit:cover;display:block;}' +
      '.pickle-onb__emoji{font-size:4.6rem;line-height:1;}' +
      '.pickle-onb__title{margin:0 0 10px;font-size:1.3rem;font-weight:800;line-height:1.35;letter-spacing:-.5px;color:var(--point-green,#4ADE80);}' +
      '.pickle-onb__body{margin:0;font-size:.95rem;line-height:1.6;color:#c4c4cc;min-height:4.8em;}' +
      '.pickle-onb__foot{padding:14px 24px 22px;display:flex;flex-direction:column;align-items:center;gap:14px;}' +
      '.pickle-onb__dots{display:flex;gap:7px;}' +
      '.pickle-onb__dot{width:7px;height:7px;border-radius:50%;background:#444;transition:.2s;}' +
      '.pickle-onb__dot.is-on{width:20px;border-radius:4px;background:var(--point-green,#4ADE80);}' +
      '.pickle-onb__btns{display:flex;justify-content:center;gap:10px;width:100%;}' +
      '.pickle-onb__btn{flex:none;min-width:112px;border:0;border-radius:999px;padding:10px 26px;font-size:.92rem;font-weight:800;cursor:pointer;font-family:inherit;}' +
      '.pickle-onb__btn--ghost{background:#38383f;color:#e8e8ee;}' +
      '.pickle-onb__btn--main{background:var(--point-green,#4ADE80);color:#000;}' +
      '@media (max-height:520px){.pickle-onb__media{max-height:34vh}.pickle-onb__media--emoji{height:90px;padding-top:10px}.pickle-onb__emoji{font-size:3rem}}';
    var style = document.createElement('style');
    style.id = 'pickle-onb-style';
    style.textContent = css;
    document.head.appendChild(style);
  }

  function slideHtml(s) {
    var img = safeImage(s.image_url);
    var media = img
      ? '<img src="' + esc(img) + '" alt="" loading="lazy">'
      : '<span class="pickle-onb__emoji" aria-hidden="true">' + esc(s.emoji || '🥒') + '</span>';
    return (
      '<div class="pickle-onb__slide">' +
      '<div class="pickle-onb__media' + (img ? '' : ' pickle-onb__media--emoji') + '">' + media + '</div>' +
      '<h2 class="pickle-onb__title">' + esc(s.title) + '</h2>' +
      '<p class="pickle-onb__body">' + esc(s.body) + '</p>' +
      '</div>'
    );
  }

  function close() {
    if (!overlay) return;
    markDone();
    document.removeEventListener('keydown', onKey);
    document.documentElement.style.overflow = overlay.__prevOverflow || '';
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
    if (lastFocus && lastFocus.focus) {
      try {
        lastFocus.focus();
      } catch (e) {
        /* noop */
      }
    }
  }

  function go(i) {
    if (!overlay) return;
    index = Math.max(0, Math.min(slides.length - 1, i));
    overlay.querySelector('.pickle-onb__track').style.transform = 'translateX(' + -100 * index + '%)';
    var dots = overlay.querySelectorAll('.pickle-onb__dot');
    Array.prototype.forEach.call(dots, function (d, n) {
      d.classList.toggle('is-on', n === index);
    });
    var last = index === slides.length - 1;
    overlay.querySelector('.pickle-onb__btn--main').textContent = last ? '시작하기' : '다음';
    overlay.querySelector('.pickle-onb__btn--ghost').style.display = index === 0 ? 'none' : '';
  }

  function onKey(e) {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight') go(index + 1);
    else if (e.key === 'ArrowLeft') go(index - 1);
  }

  function render(list) {
    slides = list;
    index = 0;
    injectStyle();
    lastFocus = document.activeElement;

    overlay = document.createElement('div');
    overlay.className = 'pickle-onb';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '픽클 이용 가이드');
    overlay.innerHTML =
      '<div class="pickle-onb__card">' +
      '<button type="button" class="pickle-onb__skip">건너뛰기</button>' +
      '<div class="pickle-onb__viewport"><div class="pickle-onb__track">' +
      list.map(slideHtml).join('') +
      '</div></div>' +
      '<div class="pickle-onb__foot">' +
      '<div class="pickle-onb__dots">' +
      list.map(function () { return '<span class="pickle-onb__dot"></span>'; }).join('') +
      '</div>' +
      '<div class="pickle-onb__btns">' +
      '<button type="button" class="pickle-onb__btn pickle-onb__btn--ghost">이전</button>' +
      '<button type="button" class="pickle-onb__btn pickle-onb__btn--main">다음</button>' +
      '</div></div></div>';

    overlay.__prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.appendChild(overlay);

    overlay.querySelector('.pickle-onb__skip').addEventListener('click', close);
    overlay.querySelector('.pickle-onb__btn--ghost').addEventListener('click', function () {
      go(index - 1);
    });
    overlay.querySelector('.pickle-onb__btn--main').addEventListener('click', function () {
      if (index >= slides.length - 1) close();
      else go(index + 1);
    });
    // 바깥(어두운 부분)을 눌러도 닫히지 않게 둡니다. 실수로 닫는 것을 방지

    // 좌우 스와이프
    var vp = overlay.querySelector('.pickle-onb__viewport');
    var sx = null;
    var sy = null;
    vp.addEventListener(
      'touchstart',
      function (e) {
        var t = e.touches[0];
        sx = t.clientX;
        sy = t.clientY;
      },
      { passive: true }
    );
    vp.addEventListener(
      'touchend',
      function (e) {
        if (sx == null) return;
        var t = e.changedTouches[0];
        var dx = t.clientX - sx;
        var dy = t.clientY - sy;
        sx = null;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) go(index + (dx < 0 ? 1 : -1));
      },
      { passive: true }
    );

    document.addEventListener('keydown', onKey);
    go(0);
    overlay.querySelector('.pickle-onb__btn--main').focus();
  }

  /**
   * force=true : 이미 본 사람도 다시 열기 (설정 > 이용 가이드)
   * 반환: Promise<boolean> 열렸는지 여부
   */
  function open(force) {
    if (overlay) return Promise.resolve(true);
    if (!force && isDone()) return Promise.resolve(false);
    return loadSlides().then(function (list) {
      if (!list) return false; // 불러오기 실패: 조용히 넘어감
      if (!list.length) {
        if (!force) signalNone();
        return false;
      }
      render(list);
      return true;
    });
  }

  window.PickleOnboarding = { open: open };

  function boot() {
    if (isHomePage() && !isDone()) open(false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
