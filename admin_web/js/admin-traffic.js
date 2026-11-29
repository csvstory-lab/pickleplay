/**
 * P!CKLE Admin — 접속 경로(유입)
 * 서버 함수(SQL 160): admin_traffic_overview(p_days)
 *  · 방문자 = 처음 들어온 브라우저 수, 가입 = 그 방문 직후 가입해 회원과 연결된 수 (SQL 156 의 pickle_attribution)
 *  · 개인 식별 정보는 서버가 돌려주지 않으며, 이 화면은 읽기 전용입니다.
 */
(function () {
  'use strict';

  var state = { data: null, days: 30, bound: false };

  var REASON_TEXT = {
    forbidden: '이 화면을 볼 권한이 없습니다. (최고관리자·마케터만 볼 수 있습니다)',
  };

  var CHANNEL_LABEL = {
    instagram: '인스타그램',
    tiktok: '틱톡',
    youtube: '유튜브',
    threads: '스레드',
    x: 'X(트위터)',
    kakao: '카카오톡',
    naver: '네이버',
    community: '커뮤니티',
    search: '검색(구글·다음 등)',
    direct: '직접 방문 / 출처 없음',
    other: '기타',
  };
  var KNOWN_SOURCES = ['instagram', 'tiktok', 'youtube', 'threads', 'x', 'kakao', 'naver', 'community'];
  var SMALL_N = 30;
  var NAME_RE = /^[a-z0-9_.가-힣-]{1,64}$/;

  function $(id) {
    return document.getElementById(id);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function client() {
    return window.getPickleSupabaseClient ? window.getPickleSupabaseClient() : null;
  }
  function n0(v) {
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }
  function fmtInt(v) {
    return n0(v).toLocaleString('ko-KR');
  }
  /** a/b 비율(%) 문자열. b 가 0 이면 — */
  function pct(a, b) {
    var d = n0(b);
    if (d <= 0) return '—';
    return (Math.round((n0(a) / d) * 1000) / 10).toFixed(1) + '%';
  }
  function smallTag(visitors) {
    return n0(visitors) < SMALL_N ? '<span class="tr-small">표본 적음</span>' : '';
  }
  function chLabel(ch) {
    return CHANNEL_LABEL[ch] || ch || '기타';
  }
  function toast(msg) {
    var el = $('trToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('show'); }, 3200);
  }
  function showSqlMissing(on) {
    var el = $('trSqlMissing');
    if (el) el.style.display = on ? 'block' : 'none';
  }
  function isMissingFn(err) {
    var m = String((err && err.message) || '').toLowerCase();
    return !!err && (err.code === 'PGRST202' || m.indexOf('could not find the function') !== -1);
  }

  async function load() {
    var sb = client();
    if (!sb) {
      toast('연결을 준비하지 못했습니다. 새로고침해 주세요.');
      return null;
    }
    var res;
    try {
      res = await sb.rpc('admin_traffic_overview', { p_days: state.days });
    } catch (e) {
      toast('네트워크 오류가 발생했습니다.');
      return null;
    }
    if (res.error) {
      if (isMissingFn(res.error)) showSqlMissing(true);
      else toast('오류: ' + (res.error.message || '알 수 없는 오류'));
      return null;
    }
    var d = res.data;
    if (!d || d.ok !== true) {
      toast(REASON_TEXT[d && d.reason] || '처리하지 못했습니다.');
      return null;
    }
    showSqlMissing(false);
    state.data = d;
    render();
    return d;
  }

  /* ───────── 그리기 ───────── */
  function renderKpis(d) {
    var t = d.totals || {};
    $('kpiVisitors').textContent = fmtInt(t.visitors);
    $('kpiSignups').textContent = fmtInt(t.signups);
    $('kpiSignupRate').textContent = pct(t.signups, t.visitors);
    $('kpiVoters').textContent = fmtInt(t.voters);
  }

  function renderMeta(d) {
    var m = d.meta || {};
    var total = n0(m.total_rows);
    var empty = $('trEmpty');
    if (empty) empty.style.display = total === 0 ? 'block' : 'none';
    var el = $('trMeta');
    if (!el) return;
    if (total === 0 || !m.first_seen_at) {
      el.textContent = '수집된 기록 없음';
      return;
    }
    var dt = new Date(m.first_seen_at);
    var day = isNaN(dt.getTime())
      ? '—'
      : dt.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
    el.textContent = '수집 시작 ' + day + ' · 전체 ' + fmtInt(total) + '건';
  }

  function renderChart(d) {
    var rows = d.by_day || [];
    var chart = $('trChart');
    var axis = $('trAxis');
    if (!chart || !axis) return;
    var max = 0;
    rows.forEach(function (r) { max = Math.max(max, n0(r.visitors)); });
    chart.innerHTML = rows
      .map(function (r) {
        var v = n0(r.visitors);
        var s = Math.min(n0(r.signups), v);
        var tip = String(r.day || '') + ' · 방문 ' + v + '명, 가입 ' + s + '명';
        if (!max || v === 0) return '<div class="tr-col zero" title="' + esc(tip) + '"><div class="v"></div></div>';
        var hv = ((v - s) / max) * 100;
        var hs = (s / max) * 100;
        return (
          '<div class="tr-col" title="' + esc(tip) + '">' +
          '<div class="v" style="height:' + hv.toFixed(2) + '%"></div>' +
          '<div class="s" style="height:' + hs.toFixed(2) + '%"></div></div>'
        );
      })
      .join('');
    function md(r) {
      return r && r.day ? String(r.day).slice(5) : '';
    }
    if (!rows.length) {
      axis.innerHTML = '';
      return;
    }
    axis.innerHTML =
      '<span>' + esc(md(rows[0])) + '</span><span>' + esc(md(rows[Math.floor((rows.length - 1) / 2)])) + '</span><span>' + esc(md(rows[rows.length - 1])) + '</span>';
  }

  function renderChannels(d) {
    var rows = d.by_channel || [];
    var body = $('trChannelBody');
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="7" class="tr-empty-row">이 기간에 들어온 기록이 없습니다.</td></tr>';
      return;
    }
    var max = 0;
    rows.forEach(function (r) { max = Math.max(max, n0(r.visitors)); });
    body.innerHTML = rows
      .map(function (r) {
        var w = max ? (n0(r.visitors) / max) * 100 : 0;
        return (
          '<tr><td>' + esc(chLabel(r.channel)) + '<span class="tr-raw">' + esc(r.channel) + '</span></td>' +
          '<td><div class="tr-bar"><i style="width:' + w.toFixed(1) + '%"></i></div></td>' +
          '<td class="tr-num">' + fmtInt(r.visitors) + '</td>' +
          '<td class="tr-num">' + fmtInt(r.signups) + '</td>' +
          '<td class="tr-num">' + pct(r.signups, r.visitors) + smallTag(r.visitors) + '</td>' +
          '<td class="tr-num">' + fmtInt(r.voters) + '</td>' +
          '<td class="tr-num">' + pct(r.voters, r.signups) + '</td></tr>'
        );
      })
      .join('');
  }

  function renderCampaigns(d) {
    var rows = d.by_campaign || [];
    var body = $('trCampaignBody');
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="8" class="tr-empty-row">이 기간에 들어온 기록이 없습니다.</td></tr>';
      return;
    }
    body.innerHTML = rows
      .map(function (r) {
        return (
          '<tr><td>' + esc(chLabel(r.channel)) + '</td>' +
          '<td>' + esc(r.source) + '</td><td>' + esc(r.medium) + '</td><td>' + esc(r.campaign) + '</td>' +
          '<td class="tr-num">' + fmtInt(r.visitors) + '</td>' +
          '<td class="tr-num">' + fmtInt(r.signups) + '</td>' +
          '<td class="tr-num">' + pct(r.signups, r.visitors) + smallTag(r.visitors) + '</td>' +
          '<td class="tr-num">' + fmtInt(r.voters) + '</td></tr>'
        );
      })
      .join('');
  }

  function renderLanding(d) {
    var rows = d.by_landing || [];
    var body = $('trLandingBody');
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="4" class="tr-empty-row">이 기간에 들어온 기록이 없습니다.</td></tr>';
      return;
    }
    body.innerHTML = rows
      .map(function (r) {
        return (
          '<tr><td style="font-family:monospace;">' + esc(r.landing) + '</td>' +
          '<td class="tr-num">' + fmtInt(r.visitors) + '</td>' +
          '<td class="tr-num">' + fmtInt(r.signups) + '</td>' +
          '<td class="tr-num">' + pct(r.signups, r.visitors) + smallTag(r.visitors) + '</td></tr>'
        );
      })
      .join('');
  }

  function render() {
    var d = state.data;
    if (!d) return;
    renderKpis(d);
    renderMeta(d);
    renderChart(d);
    renderChannels(d);
    renderCampaigns(d);
    renderLanding(d);
  }

  /* ───────── CSV ───────── */
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // 엑셀 수식 실행 방지
    if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function csvText() {
    var d = state.data;
    if (!d) return '';
    var lines = [];
    function row(arr) { lines.push(arr.map(csvCell).join(',')); }
    var t = d.totals || {};
    row(['접속 경로(유입) 집계', '최근 ' + d.days + '일', '방문자=처음 들어온 브라우저 수']);
    row(['방문자', t.visitors, '가입', t.signups, '투표한 가입 회원', t.voters]);
    lines.push('');
    row(['[채널별]']);
    row(['채널', '채널 이름', '방문자', '가입', '가입 비율', '투표한 가입 회원']);
    (d.by_channel || []).forEach(function (r) {
      row([chLabel(r.channel), r.channel, r.visitors, r.signups, pct(r.signups, r.visitors), r.voters]);
    });
    lines.push('');
    row(['[캠페인별 상위 30]']);
    row(['채널', 'source', 'medium', '캠페인', '방문자', '가입', '가입 비율', '투표한 가입 회원']);
    (d.by_campaign || []).forEach(function (r) {
      row([r.channel, r.source, r.medium, r.campaign, r.visitors, r.signups, pct(r.signups, r.visitors), r.voters]);
    });
    lines.push('');
    row(['[일별]']);
    row(['날짜', '방문자', '그중 가입']);
    (d.by_day || []).forEach(function (r) { row([r.day, r.visitors, r.signups]); });
    return '﻿' + lines.join('\r\n');
  }
  function downloadCsv() {
    if (!state.data) {
      toast('먼저 데이터를 불러와 주세요.');
      return;
    }
    var blob = new Blob([csvText()], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'pickle_traffic_' + state.days + 'd.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  /* ───────── 추적 링크 만들기 ───────── */
  function normName(v) {
    return String(v == null ? '' : v).trim().toLowerCase();
  }
  /** 입력값으로 링크를 만든다. 반환: { ok, url, error, warn } */
  function buildLink(o) {
    o = o || {};
    var base = String(o.base || '');
    if (!/^https:\/\/pickleplay\.kr(\/|$)/.test(base)) return { ok: false, error: '연결할 주소가 올바르지 않습니다.' };
    var source = normName(o.source === '__custom' ? o.sourceCustom : o.source);
    var medium = normName(o.medium);
    var campaign = normName(o.campaign);
    var content = normName(o.content);
    if (!source) return { ok: false, error: '채널 이름을 입력해 주세요.' };
    if (!campaign) return { ok: false, error: '캠페인 이름을 입력하면 링크가 만들어집니다.' };
    var fields = [['채널', source], ['매체', medium], ['캠페인', campaign], ['소재', content]];
    for (var i = 0; i < fields.length; i++) {
      if (fields[i][1] && !NAME_RE.test(fields[i][1])) {
        return { ok: false, error: fields[i][0] + ' 이름은 영문 소문자·숫자·한글과 - _ . 만 쓸 수 있고 64자까지입니다.' };
      }
    }
    var q = ['utm_source=' + encodeURIComponent(source)];
    if (medium) q.push('utm_medium=' + encodeURIComponent(medium));
    q.push('utm_campaign=' + encodeURIComponent(campaign));
    if (content) q.push('utm_content=' + encodeURIComponent(content));
    var url = base + (base.indexOf('?') === -1 ? '?' : '&') + q.join('&');
    var warn = KNOWN_SOURCES.indexOf(source) === -1 ? "목록에 없는 채널은 '기타'로 묶입니다. (이름은 출처 열에 그대로 남습니다)" : '';
    return { ok: true, url: url, warn: warn };
  }
  function readLinkForm() {
    return {
      base: $('lkBase').value,
      source: $('lkSource').value,
      sourceCustom: $('lkSourceCustom').value,
      medium: $('lkMedium').value,
      campaign: $('lkCampaign').value,
      content: $('lkContent').value,
    };
  }
  function updateLink() {
    var custom = $('lkSource').value === '__custom';
    $('lkSourceCustomWrap').style.display = custom ? '' : 'none';
    var r = buildLink(readLinkForm());
    var out = $('lkOut');
    var msg = $('lkMsg');
    if (!r.ok) {
      out.value = '';
      msg.className = 'tr-link-msg' + (readLinkForm().campaign.trim() ? ' err' : '');
      msg.textContent = r.error;
      return r;
    }
    out.value = r.url;
    msg.className = 'tr-link-msg ' + (r.warn ? 'warn' : 'ok');
    msg.textContent = r.warn || '링크가 만들어졌습니다. 복사해서 쓰세요.';
    return r;
  }
  async function copyLink() {
    var v = $('lkOut').value;
    if (!v) {
      toast('먼저 캠페인 이름을 입력해 주세요.');
      return;
    }
    var done = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(v);
        done = true;
      }
    } catch (e) { /* 아래 대체 방법 */ }
    if (!done) {
      try {
        $('lkOut').select();
        done = document.execCommand('copy');
      } catch (e) { done = false; }
    }
    toast(done ? '링크를 복사했습니다.' : '복사하지 못했습니다. 링크를 직접 선택해 복사해 주세요.');
  }

  /* ───────── 시작 ───────── */
  function bind() {
    if (state.bound) return;
    state.bound = true;
    $('trDays').addEventListener('change', function () {
      state.days = Number($('trDays').value) || 30;
      load();
    });
    $('trReload').addEventListener('click', function () { load(); });
    $('trCsv').addEventListener('click', downloadCsv);
    ['lkBase', 'lkSource', 'lkSourceCustom', 'lkMedium', 'lkCampaign', 'lkContent'].forEach(function (id) {
      var el = $(id);
      el.addEventListener('input', updateLink);
      el.addEventListener('change', updateLink);
    });
    $('lkCopy').addEventListener('click', copyLink);
  }

  function init() {
    bind();
    updateLink();
    load();
  }

  window.PickleTraffic = { init: init, load: load, render: render, buildLink: buildLink, csvText: csvText, state: state, pct: pct };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
