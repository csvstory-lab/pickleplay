/**
 * 마이페이지·설정 화면의 슬라이드 패널(공지/고객센터/약관/권리침해)을
 * 새로고침해도 같은 화면으로 유지하는 스크립트.
 * - 패널을 열면 주소 끝에 #support 처럼 표시(기록은 쌓지 않음), 닫으면 지움
 * - 새로고침 시 #support 를 읽어 같은 패널을 다시 열어 줌
 */
(function () {
  'use strict';

  // 해시 이름 → 패널 id (설정 패널 위에 열리는 2단계 패널)
  var DEPTH2 = {
    notice: 'noticePanel',
    support: 'supportPanel',
    policy: 'policyPanel',
    legal: 'legalPanel',
  };
  // 패널 안쪽 탭 (해시 예: #support-inquiry)
  var INNER_TABS = {
    support: ['faq', 'inquiry'],
    policy: ['terms', 'privacy'],
  };

  function byId(id) {
    return document.getElementById(id);
  }

  function setHash(key) {
    if (!window.history || !window.history.replaceState) return;
    var url = window.location.pathname + window.location.search + (key ? '#' + key : '');
    try {
      window.history.replaceState(window.history.state, '', url);
    } catch (e) {
      /* 일부 브라우저 제한 — 무시 */
    }
  }

  function keyForPanel(panelId) {
    for (var k in DEPTH2) {
      if (DEPTH2[k] === panelId) return k;
    }
    return null;
  }

  function activeInnerTab(base) {
    var tabs = INNER_TABS[base];
    if (!tabs) return '';
    for (var i = 1; i < tabs.length; i++) {
      var btn = byId('tab' + tabs[i].charAt(0).toUpperCase() + tabs[i].slice(1));
      if (btn && btn.classList.contains('active')) return tabs[i];
    }
    return '';
  }

  function init() {
    var openFn = window.openPanel || window.openSubPanel;
    var closeFn = window.closePanel || window.closeSubPanel;
    if (typeof openFn !== 'function' || typeof closeFn !== 'function') return;
    var openName = window.openPanel ? 'openPanel' : 'openSubPanel';
    var closeName = window.closePanel ? 'closePanel' : 'closeSubPanel';
    var origSwitch = window.switchInnerTab;
    var restoring = false;

    function settingsOpen() {
      var p = byId('settingsPanel');
      return !!(p && p.classList.contains('open'));
    }

    function currentKeyForPanel(panelId) {
      var base = keyForPanel(panelId);
      if (!base) return null;
      var inner = activeInnerTab(base);
      return inner ? base + '-' + inner : base;
    }

    window[openName] = function (panelId) {
      var r = openFn.apply(this, arguments);
      if (!restoring) {
        if (panelId === 'settingsPanel') setHash('settings');
        else if (keyForPanel(panelId)) setHash(currentKeyForPanel(panelId));
      }
      return r;
    };

    window[closeName] = function (panelId) {
      var r = closeFn.apply(this, arguments);
      if (!restoring) {
        if (panelId === 'settingsPanel') setHash('');
        else if (keyForPanel(panelId)) setHash(settingsOpen() ? 'settings' : '');
      }
      return r;
    };

    if (typeof origSwitch === 'function') {
      window.switchInnerTab = function (name, group) {
        var r = origSwitch.apply(this, arguments);
        if (!restoring && INNER_TABS[group]) {
          var panel = byId(DEPTH2[group]);
          if (panel && panel.classList.contains('open')) {
            setHash(name === INNER_TABS[group][0] ? group : group + '-' + name);
          }
        }
        return r;
      };
    }

    // 새로고침 복원
    var raw = (window.location.hash || '').replace(/^#/, '');
    if (!raw) return;
    var parts = raw.split('-');
    var base = parts[0];
    var inner = parts[1] || '';
    if (base !== 'settings' && !DEPTH2[base]) return;

    restoring = true;
    try {
      if (byId('settingsPanel')) openFn('settingsPanel');
      if (DEPTH2[base] && byId(DEPTH2[base])) {
        openFn(DEPTH2[base]);
        if (inner && INNER_TABS[base] && INNER_TABS[base].indexOf(inner) !== -1 && typeof origSwitch === 'function') {
          origSwitch(inner, base);
        }
      }
    } catch (e) {
      console.warn('[PanelRestore] 복원 실패', e);
    } finally {
      restoring = false;
    }
    setHash(raw);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
