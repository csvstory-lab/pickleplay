/**
 * P!CKLE Admin — 데이터 보고서 (주간 픽클 지수)
 * 서버 함수(SQL 159): admin_weekly_overview / admin_weekly_preview / admin_weekly_seal /
 *                     admin_report_list / admin_report_get / admin_report_deliver / admin_report_log_export
 */
(function () {
  'use strict';

  var state = {
    weeks: [],
    canSeal: false,
    week: null,        // 미리보기 중인 주(월요일 날짜 문자열)
    exclude: {},       // 미리보기에서 뺀 불판 { post_id: true }
    payload: null,     // 미리보기 내용
    viewing: null,     // 봉인된 보고서 보는 중 { report, deliveries }
    reports: [],
  };

  var REASON_TEXT = {
    forbidden: '이 작업을 할 권한이 없습니다.',
    bad_week: '주 시작일(월요일)이 올바르지 않습니다.',
    future_week: '아직 시작되지 않은 주입니다.',
    week_not_finished: '주가 끝난 뒤(다음 주 월요일 0시 이후)에 봉인할 수 있습니다.',
    nothing_to_seal: '이 주에는 집계할 불판이 없어 봉인할 수 없습니다.',
    note_required_for_reissue: '이미 봉인된 주입니다. 새 버전을 만들려면 사유를 메모에 적어 주세요.',
    note_too_long: '메모는 300자 이내로 적어 주세요.',
    too_many_excluded: '한 번에 뺄 수 있는 불판은 200개까지입니다.',
    not_found: '보고서를 찾을 수 없습니다.',
    bad_recipient: '받는 곳을 1~100자로 적어 주세요.',
    bad_channel: '전달 방식이 올바르지 않습니다.',
    bad_format: '내보내기 형식이 올바르지 않습니다.',
  };
  var CHANNEL_TEXT = { email: '이메일', file: '파일 전달', link: '링크', other: '기타' };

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
  function fmtDateTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  function num(v, d) {
    var n = Number(v);
    if (!isFinite(n)) return '—';
    return n.toFixed(d == null ? 0 : d).replace(/\.0+$/, '');
  }
  function toast(msg) {
    var el = $('wrToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('show'); }, 3200);
  }
  function showSqlMissing(on) {
    var el = $('wrSqlMissing');
    if (el) el.style.display = on ? 'block' : 'none';
  }
  function isMissingFn(err) {
    var m = String((err && err.message) || '').toLowerCase();
    return !!err && (err.code === 'PGRST202' || m.indexOf('could not find the function') !== -1);
  }

  async function call(fn, args) {
    var sb = client();
    if (!sb) {
      toast('연결을 준비하지 못했습니다. 새로고침해 주세요.');
      return null;
    }
    var res;
    try {
      res = await sb.rpc(fn, args || {});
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
    return d;
  }

  /* ───────── 보고서 그리기 ───────── */
  function abBar(pctA) {
    var a = Math.max(0, Math.min(100, Number(pctA) || 0));
    return '<div class="wr-ab"><span class="a" style="width:' + a + '%"></span><span class="b" style="width:' + (100 - a) + '%"></span></div>';
  }
  function exBtn(o, id) {
    return o.allowExclude
      ? ' <button type="button" class="btn-sm btn-exclude wr-noprint" data-act="wr-ex" data-id="' + esc(id) + '">이 불판 빼기</button>'
      : '';
  }

  function topicsHtml(p) {
    var rows = p.topics || [];
    if (!rows.length) return '<div class="wr-empty">이 기간에 집계 대상 불판이 없습니다.</div>';
    var max = Math.max.apply(null, rows.map(function (t) { return Number(t.share_pct) || 0; })) || 1;
    return rows.map(function (t, i) {
      var ch = t.change_pp;
      var chTxt = ch == null ? '<span class="wr-sub">전주 비교 없음</span>'
        : (Number(ch) > 0 ? '<span class="wr-up">▲ ' + num(ch, 1) + '%p</span>'
          : Number(ch) < 0 ? '<span class="wr-dn">▼ ' + num(Math.abs(ch), 1) + '%p</span>'
            : '<span class="wr-sub">변화 없음</span>');
      return '<div class="wr-row"><span>' + (i + 1) + '. ' + esc(t.name) + '</span>' +
        '<div class="wr-bar"><i style="width:' + ((Number(t.share_pct) || 0) / max * 100) + '%"></i></div>' +
        '<span>' + num(t.share_pct, 1) + '% ' + chTxt + '</span></div>' +
        '<div class="wr-sub wr-row-sub">불판 ' + num(t.n_posts) + '개 · 투표 ' + num(t.n_votes) + '표</div>';
    }).join('') + '<div class="wr-sub">관심 점유 = 주제의 투표 수 ÷ 그 주 전체 투표 수</div>';
  }

  function postList(items, o, emptyMsg, lineFn, withBar) {
    if (!items || !items.length) return '<div class="wr-empty">' + esc(emptyMsg) + '</div>';
    return items.map(function (x) {
      return '<div class="wr-card"><div class="wr-card-title"><b>' + esc(x.title) + '</b>' + exBtn(o, x.post_id) + '</div>' +
        (withBar ? abBar(x.pct_a) : '') +
        '<div class="wr-sub">' + lineFn(x) + '</div></div>';
    }).join('');
  }

  function segmentsHtml(p) {
    var items = p.segments || [];
    if (!items.length) {
      return '<div class="wr-empty">이 기간에는 표본 기준(구간별 응답 100명 이상, 본인인증 확인)을 채운 비교가 없습니다.</div>';
    }
    return items.map(function (s) {
      return '<div class="wr-card"><div class="wr-card-title"><b>' + esc(s.title) + '</b></div>' +
        '<div class="wr-row wr-row-seg"><span>' + esc(s.high.label) + '</span><div class="wr-bar"><i style="width:' + (Number(s.high.pct_a) || 0) + '%"></i></div><span>A ' + num(s.high.pct_a, 1) + '% <span class="wr-sub">(n=' + num(s.high.n) + ')</span></span></div>' +
        '<div class="wr-row wr-row-seg"><span>' + esc(s.low.label) + '</span><div class="wr-bar"><i style="width:' + (Number(s.low.pct_a) || 0) + '%"></i></div><span>A ' + num(s.low.pct_a, 1) + '% <span class="wr-sub">(n=' + num(s.low.n) + ')</span></span></div>' +
        '<div class="wr-sub">' + esc(s.topic) + ' · 격차 ' + num(s.gap_pp, 1) + '%p · 본인인증으로 확인된 응답만 사용</div></div>';
    }).join('');
  }

  function methodSentence(p) {
    var b = p.base || {};
    return '픽클 이용자의 자발적 투표(' + p.period_start + '~' + p.period_end + ') 중 일반 불판 ' + num(b.n_posts) +
      '개, 유효 투표 ' + num(b.n_votes) + '표를 기준으로 했습니다. 스폰서 불판, 정치·선거 주제, 주제 미확정 불판, 작성자 본인의 투표와 비정상 투표(' +
      num(b.n_excluded_abuse) + '건)는 제외했습니다. 이 결과는 픽클 이용자의 투표이며 전체 국민이나 특정 연령대 전체의 의견이 아닙니다. ' +
      '연령대 비교는 본인인증으로 확인된 응답이 충분한 경우에만 싣습니다. 변동 범위는 참고값이며 통계적 오차한계가 아닙니다.';
  }

  /** o: { allowExclude, methodNote } */
  function reportHtml(p, o) {
    o = o || {};
    var surg = function (x) { return esc(x.topic) + ' · 유효 투표 ' + num(x.n_votes) + '표 · 마감 직전 24시간 ' + num(x.last24_votes) + '표 · 급상승 지수 <b>' + num(x.surge_index, 2) + '</b>'; };
    var split = function (x) { return esc(x.topic) + ' · A ' + num(x.pct_a, 1) + '% : B ' + num(100 - Number(x.pct_a), 1) + '% · 논쟁도 <b>' + num(x.conflict_score, 1) + '</b> · 투표 ' + num(x.n_votes) + '표 · 댓글 ' + num(x.n_comments) + '개'; };
    var one = function (x) { return esc(x.topic) + ' · A ' + num(x.pct_a, 1) + '% : B ' + num(100 - Number(x.pct_a), 1) + '% · 쏠림도 <b>' + num(x.consensus_score, 1) + '</b> · 투표 ' + num(x.n_votes) + '표'; };
    return '<div class="wr-doc" id="wrDoc">' +
      '<div class="wr-doc-head"><div><div class="wr-doc-title">주간 픽클 지수</div>' +
      '<div class="wr-sub">' + esc(p.period_start) + ' ~ ' + esc(p.period_end) + '</div></div></div>' +
      '<h3><span class="wr-no">1</span>이번 주 관심 주제 TOP5</h3>' + topicsHtml(p) +
      '<h3><span class="wr-no">2</span>급상승 불판</h3>' + postList(p.surging, o, '급상승 기준(유효 투표 30표 이상, 마감 직전 24시간 10표 이상)을 넘은 불판이 없습니다.', surg, false) +
      '<h3><span class="wr-no">3</span>의견이 갈린 불판</h3>' + postList(p.split, o, '기준을 넘은 불판이 없습니다.', split, true) +
      '<h3><span class="wr-no">4</span>한쪽으로 쏠린 불판</h3>' + postList(p.one_sided, o, '기준을 넘은 불판이 없습니다.', one, true) +
      '<h3><span class="wr-no">5</span>세그먼트 차이</h3>' + segmentsHtml(p) +
      '<h3><span class="wr-no">6</span>산출 방법</h3>' +
      '<div class="wr-method">' + esc(o.methodNote || methodSentence(p)) + '</div></div>';
  }

  /* ───────── CSV ───────── */
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;     // 엑셀 수식 실행 방지
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function csvOf(p, methodNote) {
    var out = [];
    function line(arr) { out.push(arr.map(csvCell).join(',')); }
    line(['주간 픽클 지수', p.period_start + ' ~ ' + p.period_end]);
    out.push('');
    line(['[관심 주제]']);
    line(['순위', '주제', '불판 수', '투표 수', '점유율(%)', '전주 점유율(%)', '변화(%p)']);
    (p.topics || []).forEach(function (t, i) { line([i + 1, t.name, t.n_posts, t.n_votes, t.share_pct, t.prev_share_pct, t.change_pp]); });
    out.push('');
    line(['[급상승 불판]']);
    line(['순위', '불판 제목', '주제', '유효 투표', '마감 직전 24시간 투표', '급상승 지수']);
    (p.surging || []).forEach(function (x, i) { line([i + 1, x.title, x.topic, x.n_votes, x.last24_votes, x.surge_index]); });
    out.push('');
    line(['[의견이 갈린 불판]']);
    line(['순위', '불판 제목', '주제', '유효 투표', 'A 비율(%)', '논쟁도', '댓글 수']);
    (p.split || []).forEach(function (x, i) { line([i + 1, x.title, x.topic, x.n_votes, x.pct_a, x.conflict_score, x.n_comments]); });
    out.push('');
    line(['[한쪽으로 쏠린 불판]']);
    line(['순위', '불판 제목', '주제', '유효 투표', 'A 비율(%)', '쏠림도']);
    (p.one_sided || []).forEach(function (x, i) { line([i + 1, x.title, x.topic, x.n_votes, x.pct_a, x.consensus_score]); });
    out.push('');
    line(['[세그먼트 차이]']);
    line(['불판 제목', '주제', '높은 쪽', 'A 비율(%)', '표본', '낮은 쪽', 'A 비율(%)', '표본', '격차(%p)']);
    (p.segments || []).forEach(function (s) { line([s.title, s.topic, s.high.label, s.high.pct_a, s.high.n, s.low.label, s.low.pct_a, s.low.n, s.gap_pp]); });
    out.push('');
    line(['[산출 방법]']);
    line([methodNote || methodSentence(p)]);
    return '﻿' + out.join('\r\n');
  }
  function downloadCsv(name, text) {
    var blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  /* ───────── 주간 목록 ───────── */
  function renderWeeks() {
    var body = $('wrWeekBody');
    if (!state.weeks.length) {
      body.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:30px;color:#71717a;">표시할 주가 없습니다.</td></tr>';
      return;
    }
    body.innerHTML = state.weeks.map(function (w) {
      var sealed = (w.sealed || []).map(function (s) {
        return '<button type="button" class="wr-chip conf" data-act="wr-open" data-id="' + esc(s.report_id) + '">v' + esc(s.version) + ' 보기</button>';
      }).join(' ') || '<span class="wr-sub">—</span>';
      var warn = Number(w.n_unconfirmed) > 0
        ? '<a class="wr-chip warn" href="admin_topics.html">미확정 ' + num(w.n_unconfirmed) + '개</a>'
        : '<span class="wr-sub">없음</span>';
      var status = w.is_complete ? '<span class="wr-chip conf">종료</span>' : '<span class="wr-chip sug">진행 중</span>';
      var active = state.week === w.week_start ? ' wr-active' : '';
      return '<tr class="' + active + '"><td><b>' + esc(w.week_start) + '</b> ~ ' + esc(w.week_end) + '</td>' +
        '<td>' + status + '</td><td>' + num(w.n_closed) + '</td><td>' + num(w.n_eligible) + '</td>' +
        '<td>' + warn + '</td><td>' + sealed + '</td>' +
        '<td><button type="button" class="btn-sm btn-confirm" data-act="wr-preview" data-week="' + esc(w.week_start) + '">미리보기</button></td></tr>';
    }).join('');
  }

  async function loadWeeks() {
    var d = await call('admin_weekly_overview', {});
    if (!d) {
      $('wrWeekBody').innerHTML = '<tr><td colspan="7" style="text-align:center;padding:30px;color:#71717a;">불러오지 못했습니다. SQL 159가 적용됐는지 확인해 주세요.</td></tr>';
      return false;
    }
    state.weeks = d.weeks || [];
    state.canSeal = !!d.can_seal;
    renderWeeks();
    return true;
  }

  /* ───────── 미리보기 / 봉인 ───────── */
  function excludedIds() {
    return Object.keys(state.exclude);
  }

  function renderPreview() {
    var p = state.payload;
    var area = $('wrDocArea');
    if (!p) {
      area.innerHTML = '';
      return;
    }
    var b = p.base || {};
    var week = state.weeks.filter(function (w) { return w.week_start === state.week; })[0] || {};
    var warns = [];
    if (Number(b.n_unconfirmed) > 0) warns.push('주제를 확정하지 않은 불판 ' + num(b.n_unconfirmed) + '개가 빠져 있습니다. <a href="admin_topics.html">주제 분류</a>에서 확정하면 보고서에 들어갑니다.');
    if (!p.is_complete) warns.push('아직 끝나지 않은 주입니다. 미리보기만 가능하고 봉인할 수 없습니다.');
    if (Number(b.n_posts) === 0) warns.push('이 주에는 집계 대상 불판이 없습니다.');
    var info = '<div class="wr-info wr-noprint">집계 대상 불판 <b>' + num(b.n_posts) + '</b>개 · 유효 투표 <b>' + num(b.n_votes) + '</b>표' +
      ' · 제외: 스폰서 ' + num(b.n_sponsor) + '개, 정치·선거 ' + num(b.n_political) + '개, 주제 미확정 ' + num(b.n_unconfirmed) + '개, 비공개 ' + num(b.n_hidden) + '개, 직접 뺀 불판 ' + num(b.n_manual_excluded) + '개' +
      ' · 비정상 투표 제외 ' + num(b.n_excluded_abuse) + '건</div>';
    var warnHtml = warns.map(function (w) { return '<div class="wr-warn wr-noprint">' + w + '</div>'; }).join('');
    var excl = (p.excluded_posts || []).map(function (x) {
      return '<span class="wr-chip warn">' + esc(x.title) + ' <button type="button" class="wr-x" data-act="wr-unex" data-id="' + esc(x.post_id) + '" title="되돌리기">되돌리기</button></span>';
    }).join(' ');
    var exclHtml = excl ? '<div class="wr-info wr-noprint">직접 뺀 불판: ' + excl + '</div>' : '';
    var hasSealed = (week.sealed || []).length > 0;
    var sealPanel = '';
    if (state.canSeal) {
      sealPanel = '<div class="wr-seal wr-noprint">' +
        '<div class="input-group" style="flex:1;min-width:260px;"><span class="input-label">메모 ' + (hasSealed ? '(재발행 사유 — 필수)' : '(선택)') + '</span>' +
        '<input type="text" class="admin-input" id="wrSealNote" maxlength="300" style="width:100%;box-sizing:border-box;" placeholder="' + (hasSealed ? '예: 빠졌던 불판을 포함해 재발행' : '예: 시범 고객 1차 납품용') + '"></div>' +
        '<button type="button" class="btn-search" id="wrBtnSeal">이 내용으로 봉인</button></div>' +
        '<div class="wr-sub wr-noprint" style="margin:6px 0 0;">봉인하면 수정·삭제할 수 없습니다. 고치려면 같은 주의 새 버전을 만들며, 이전 버전은 그대로 남습니다.</div>';
    }
    area.innerHTML = '<div class="wr-panel"><div class="wr-panel-head wr-noprint"><h3 style="margin:0;">미리보기 · ' + esc(p.period_start) + ' ~ ' + esc(p.period_end) + '</h3>' +
      '<button type="button" class="btn-reset" id="wrBtnClosePreview">닫기</button></div>' +
      warnHtml + info + exclHtml + reportHtml(p, { allowExclude: true }) + sealPanel + '</div>';
  }

  async function previewWeek(week) {
    var d = await call('admin_weekly_preview', { p_week_start: week, p_exclude: excludedIds() });
    if (!d) return;
    state.week = week;
    state.payload = d.payload;
    state.viewing = null;
    renderWeeks();
    renderPreview();
  }

  async function sealWeek() {
    if (!state.week) return;
    var p = state.payload || {};
    var b = p.base || {};
    var noteEl = $('wrSealNote');
    var note = noteEl ? noteEl.value.trim() : '';
    var msg = '이 내용으로 ' + state.week + ' 주 보고서를 봉인할까요?\n봉인 후에는 수정·삭제할 수 없습니다.';
    if (Number(b.n_unconfirmed) > 0) msg += '\n\n※ 주제를 확정하지 않은 불판 ' + b.n_unconfirmed + '개가 빠진 상태입니다.';
    if (!window.confirm(msg)) return;
    var d = await call('admin_weekly_seal', { p_week_start: state.week, p_exclude: excludedIds(), p_note: note || null });
    if (!d) return;
    toast('봉인했습니다. (v' + d.version + ')');
    state.payload = null;
    state.exclude = {};
    renderPreview();
    await loadWeeks();
    await loadReports();
    await openReport(d.report_id);
  }

  /* ───────── 봉인된 보고서 ───────── */
  async function loadReports() {
    var d = await call('admin_report_list', { p_limit: 50 });
    if (!d) return;
    state.reports = d.reports || [];
    var body = $('wrReportBody');
    if (!state.reports.length) {
      body.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:30px;color:#71717a;">아직 봉인된 보고서가 없습니다.</td></tr>';
      return;
    }
    body.innerHTML = state.reports.map(function (r) {
      return '<tr><td><b>' + esc(r.period_start) + '</b> ~ ' + esc(r.period_end) + '</td><td>v' + esc(r.version) + '</td>' +
        '<td>' + num(r.n_posts) + '개</td><td>' + num(r.n_base) + '표</td>' +
        '<td>' + esc(r.created_by || '—') + '<span class="wr-sub" style="display:block;">' + esc(fmtDateTime(r.created_at)) + '</span></td>' +
        '<td>' + num(r.n_deliveries) + '건</td>' +
        '<td><button type="button" class="btn-sm btn-detail" data-act="wr-open" data-id="' + esc(r.report_id) + '">열기</button></td></tr>';
    }).join('');
  }

  function renderViewing() {
    var v = state.viewing;
    var area = $('wrDocArea');
    if (!v) return;
    var r = v.report;
    var dels = (v.deliveries || []).map(function (d) {
      return '<tr><td>' + esc(d.recipient) + '</td><td>' + esc(CHANNEL_TEXT[d.channel] || d.channel) + '</td><td>' + esc(d.note || '') + '</td><td>' + esc(d.delivered_by || '') + '</td><td>' + esc(fmtDateTime(d.delivered_at)) + '</td></tr>';
    }).join('') || '<tr><td colspan="5" style="text-align:center;padding:16px;color:#71717a;">아직 납품 기록이 없습니다.</td></tr>';
    var exportBtns = state.canSeal
      ? '<button type="button" class="btn-sm btn-approve" data-act="wr-pdf">PDF로 저장(인쇄)</button> <button type="button" class="btn-sm btn-detail" data-act="wr-csv">CSV 내려받기</button>'
      : '<span class="wr-sub">내보내기는 최고관리자만 할 수 있습니다.</span>';
    var form = state.canSeal
      ? '<div class="wr-form wr-noprint"><div class="input-group"><span class="input-label">받는 곳</span><input type="text" class="admin-input" id="wrDelRecipient" maxlength="100" placeholder="예: ○○일보 편집부"></div>' +
        '<div class="input-group"><span class="input-label">전달 방식</span><select class="admin-select" id="wrDelChannel" style="width:150px;"><option value="email">이메일</option><option value="file">파일 전달</option><option value="link">링크</option><option value="other">기타</option></select></div>' +
        '<div class="input-group" style="flex:1;min-width:200px;"><span class="input-label">메모</span><input type="text" class="admin-input" id="wrDelNote" maxlength="300" style="width:100%;box-sizing:border-box;"></div>' +
        '<button type="button" class="btn-search" id="wrBtnDeliver">납품 기록 남기기</button></div>'
      : '';
    area.innerHTML = '<div class="wr-panel"><div class="wr-panel-head wr-noprint"><h3 style="margin:0;">봉인된 보고서 · v' + esc(r.version) + ' <span class="wr-chip conf">봉인됨</span></h3>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">' + exportBtns + ' <button type="button" class="btn-reset" id="wrBtnCloseView">닫기</button></div></div>' +
      '<div class="wr-info wr-noprint">봉인: ' + esc(r.created_by || '—') + ' · ' + esc(fmtDateTime(r.created_at)) + ' · 유효 투표 ' + num(r.n_base) + '표' + (r.note ? ' · 메모: ' + esc(r.note) : '') + '</div>' +
      reportHtml(r.payload, { allowExclude: false, methodNote: r.method_note }) +
      '<div class="wr-noprint"><h3 style="margin:1.4rem 0 .6rem;">납품 기록</h3>' +
      '<div class="table-container"><table><thead><tr><th>받는 곳</th><th>방식</th><th>메모</th><th>기록한 사람</th><th>일시</th></tr></thead><tbody>' + dels + '</tbody></table></div>' + form + '</div></div>';
  }

  async function openReport(id) {
    var d = await call('admin_report_get', { p_report_id: id });
    if (!d) return;
    state.viewing = { report: d.report, deliveries: d.deliveries || [] };
    state.canSeal = !!d.can_seal;
    state.payload = null;
    state.week = null;
    renderWeeks();
    renderViewing();
    var area = $('wrDocArea');
    if (area && area.scrollIntoView) area.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function logExport(fmt) {
    if (!state.viewing) return false;
    var d = await call('admin_report_log_export', { p_report_id: state.viewing.report.report_id, p_format: fmt });
    return !!d;
  }

  async function exportPdf() {
    if (!(await logExport('pdf'))) return;
    window.print();
  }
  async function exportCsv() {
    if (!(await logExport('csv'))) return;
    var r = state.viewing.report;
    downloadCsv('picle-weekly-index-' + r.period_start + '-v' + r.version + '.csv', csvOf(r.payload, r.method_note));
  }

  async function deliver() {
    if (!state.viewing) return;
    var recipient = $('wrDelRecipient').value.trim();
    if (!recipient) {
      toast('받는 곳을 적어 주세요.');
      return;
    }
    var d = await call('admin_report_deliver', {
      p_report_id: state.viewing.report.report_id,
      p_recipient: recipient,
      p_channel: $('wrDelChannel').value,
      p_note: $('wrDelNote').value.trim() || null,
    });
    if (!d) return;
    toast('납품 기록을 남겼습니다.');
    await openReport(state.viewing.report.report_id);
    await loadReports();
  }

  /* ───────── 이벤트 ───────── */
  function bind() {
    if (state.bound) return;
    state.bound = true;
    $('wrWeekBody').addEventListener('click', function (e) {
      var pv = e.target.closest('button[data-act="wr-preview"]');
      if (pv) {
        state.exclude = {};
        previewWeek(pv.getAttribute('data-week'));
        return;
      }
      var op = e.target.closest('button[data-act="wr-open"]');
      if (op) openReport(op.getAttribute('data-id'));
    });
    $('wrReportBody').addEventListener('click', function (e) {
      var op = e.target.closest('button[data-act="wr-open"]');
      if (op) openReport(op.getAttribute('data-id'));
    });
    $('wrDocArea').addEventListener('click', function (e) {
      var t = e.target;
      var ex = t.closest('button[data-act="wr-ex"]');
      if (ex) {
        state.exclude[ex.getAttribute('data-id')] = true;
        previewWeek(state.week);
        return;
      }
      var un = t.closest('button[data-act="wr-unex"]');
      if (un) {
        delete state.exclude[un.getAttribute('data-id')];
        previewWeek(state.week);
        return;
      }
      if (t.closest('#wrBtnSeal')) { sealWeek(); return; }
      if (t.closest('#wrBtnDeliver')) { deliver(); return; }
      if (t.closest('button[data-act="wr-pdf"]')) { exportPdf(); return; }
      if (t.closest('button[data-act="wr-csv"]')) { exportCsv(); return; }
      if (t.closest('#wrBtnClosePreview') || t.closest('#wrBtnCloseView')) {
        state.payload = null;
        state.viewing = null;
        state.week = null;
        state.exclude = {};
        $('wrDocArea').innerHTML = '';
        renderWeeks();
      }
    });
  }

  function init() {
    bind();
    return loadWeeks().then(function (ok) {
      if (ok === false) return;
      return loadReports();
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    var nav = window.PickleAdminNav;
    if (nav && nav.safeInit) nav.safeInit('WeeklyReport', init);
    else init();
  });

  window.PickleWeeklyReport = { _state: state, _csvOf: csvOf, _reportHtml: reportHtml };
})();
