/**
 * P!CKLE Admin — 맞춤 리포트 (키워드 리포트 / 캠페인 최종 리포트)
 * 서버 함수(SQL 161): admin_keyword_preview / admin_keyword_seal /
 *   admin_campaign_final_overview / admin_campaign_final_preview / admin_campaign_final_seal /
 *   admin_report_list(p_limit, p_kind) / admin_report_get / admin_report_deliver / admin_report_log_export
 */
(function () {
  'use strict';

  var state = {
    tab: 'keyword',
    canSeal: false,
    kw: { keywords: [], from: '', to: '', excludeWords: [], exclude: {}, payload: null, meta: null },
    camp: { id: null, payload: null, rows: [] },
    viewing: null,
    bound: false,
  };

  var REASON_TEXT = {
    forbidden: '이 작업을 할 권한이 없습니다.',
    bad_keywords: '키워드를 확인해 주세요. (2~30자, 최대 5개)',
    bad_exclude_words: '제외어를 확인해 주세요. (2~30자, 최대 10개)',
    bad_period: '기간을 확인해 주세요. (시작일이 끝일보다 늦거나, 186일을 넘었습니다)',
    future_period: '아직 시작되지 않은 기간입니다.',
    too_many_excluded: '한 번에 뺄 수 있는 불판은 200개까지입니다.',
    bad_customer: '고객(회사) 이름을 1~100자로 적어 주세요.',
    bad_relation: '키워드와 고객의 관계를 선택해 주세요.',
    own_confirm_required: '“고객 자사 키워드가 맞습니다” 확인란에 체크해 주세요.',
    period_not_finished: '기간의 끝일은 어제 이전이어야 봉인할 수 있습니다.',
    too_few_posts: '불판 수가 기준(3개)에 못 미쳐 봉인할 수 없습니다.',
    too_few_votes: '유효 투표 수가 기준(100표)에 못 미쳐 봉인할 수 없습니다.',
    keyword_owned_by_other: '이 키워드는 이미 다른 고객의 자사 키워드로 리포트가 발행되어 있어 만들 수 없습니다. (경쟁사 정보 보호)',
    note_required_for_reissue: '이미 봉인된 조건입니다. 새 버전을 만들려면 사유를 메모에 적어 주세요.',
    note_too_long: '메모는 300자 이내로 적어 주세요.',
    not_ready: '아직 끝나지 않았거나 집계 결과가 없는 캠페인입니다.',
    not_found: '리포트를 찾을 수 없습니다.',
    bad_recipient: '받는 곳을 1~100자로 적어 주세요.',
    recipient_mismatch: '키워드 리포트는 요청한 고객에게만 납품 기록을 남길 수 있습니다. (경쟁사 정보 보호)',
    bad_channel: '전달 방식이 올바르지 않습니다.',
    bad_format: '내보내기 형식이 올바르지 않습니다.',
  };
  var CHANNEL_TEXT = { email: '이메일', file: '파일 전달', link: '링크', other: '기타' };
  var REL_TEXT = { own_brand: '고객 자사 브랜드', own_product: '고객 자사 제품', category_general: '일반 카테고리 키워드' };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function client() { return window.getPickleSupabaseClient ? window.getPickleSupabaseClient() : null; }
  function fmtDateTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  function fmtDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso).slice(0, 10);
    return d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
  }
  function num(v, d) {
    var n = Number(v);
    if (!isFinite(n)) return '—';
    return n.toFixed(d == null ? 0 : d).replace(/\.0+$/, '');
  }
  function toast(msg) {
    var el = $('crToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('show'); }, 3600);
  }
  function showSqlMissing(on) {
    var el = $('crSqlMissing');
    if (el) el.style.display = on ? 'block' : 'none';
  }
  function isMissingFn(err) {
    var m = String((err && err.message) || '').toLowerCase();
    return !!err && (err.code === 'PGRST202' || m.indexOf('could not find the function') !== -1);
  }
  function splitWords(s) {
    var seen = {}, out = [];
    String(s || '').split(/[,\n，、]/).forEach(function (w) {
      w = w.replace(/\s+/g, ' ').trim();
      var k = w.toLowerCase();
      if (w && !seen[k]) { seen[k] = true; out.push(w); }
    });
    return out;
  }

  async function call(fn, args) {
    var sb = client();
    if (!sb) { toast('연결을 준비하지 못했습니다. 새로고침해 주세요.'); return null; }
    var res;
    try { res = await sb.rpc(fn, args || {}); } catch (e) { toast('네트워크 오류가 발생했습니다.'); return null; }
    if (res.error) {
      if (isMissingFn(res.error)) showSqlMissing(true);
      else toast('오류: ' + (res.error.message || '알 수 없는 오류'));
      return null;
    }
    var d = res.data;
    if (!d || d.ok !== true) { toast(REASON_TEXT[d && d.reason] || '처리하지 못했습니다.'); return null; }
    showSqlMissing(false);
    return d;
  }

  /* ───────── 공통 그리기 ───────── */
  function abBar(pctA) {
    var a = Math.max(0, Math.min(100, Number(pctA) || 0));
    return '<div class="wr-ab"><span class="a" style="width:' + a + '%"></span><span class="b" style="width:' + (100 - a) + '%"></span></div>';
  }
  function kpi(label, value, sub) {
    return '<div class="cr-kpi"><b>' + value + '</b><span>' + esc(label) + '</span>' + (sub ? '<div class="wr-sub">' + sub + '</div>' : '') + '</div>';
  }
  function dailyChart(rows) {
    if (!rows || !rows.length) return '<div class="wr-empty">일별 데이터가 없습니다.</div>';
    var max = Math.max.apply(null, rows.map(function (r) { return Number(r.votes) || 0; })) || 1;
    var cols = rows.map(function (r) {
      var h = (Number(r.votes) || 0) / max * 100;
      return '<div class="cr-col" title="' + esc(r.day) + ' · ' + num(r.votes) + '표"><div class="v" style="height:' + h + '%"></div></div>';
    }).join('');
    return '<div class="cr-chart">' + cols + '</div><div class="cr-axis"><span>' + esc(rows[0].day) + '</span><span>최대 ' + num(max) + '표/일</span><span>' + esc(rows[rows.length - 1].day) + '</span></div>';
  }
  function shareRows(rows, emptyMsg) {
    if (!rows || !rows.length) return '<div class="wr-empty">' + esc(emptyMsg) + '</div>';
    var max = Math.max.apply(null, rows.map(function (t) { return Number(t.share_pct) || 0; })) || 1;
    return rows.map(function (t) {
      return '<div class="wr-row"><span>' + esc(t.name || t.label) + '</span><div class="wr-bar"><i style="width:' + ((Number(t.share_pct) || 0) / max * 100) + '%"></i></div>' +
        '<span>' + num(t.share_pct, 1) + '% <span class="wr-sub">(' + (t.n_votes != null ? num(t.n_votes) + '표' : 'n=' + num(t.n)) + ')</span></span></div>';
    }).join('');
  }

  /* ───────── 키워드 보고서 ───────── */
  function keywordMethod(p) {
    var b = p.base || {};
    var kws = ((p.request || {}).keywords || []).join(', ');
    return '픽클 이용자의 자발적 투표(' + p.period_start + '~' + p.period_end + ') 중, 제목 또는 선택지에 키워드(' + kws + ')가 들어간 일반 불판 ' + num(b.n_posts) +
      '개, 유효 투표 ' + num(b.n_votes) + '표를 집계했습니다. 스폰서 불판, 정치·선거 주제, 주제 미확정 불판, 작성자 본인의 투표와 비정상 투표는 제외했습니다. ' +
      '이 보고서는 요청 고객 자사 키워드의 집계이며 다른 기업의 정보는 포함하지 않습니다. 결과는 픽클 이용자의 투표이며 전체 국민의 의견이 아닙니다.';
  }

  function keywordHtml(p, methodNote) {
    var b = p.base || {};
    var kws = ((p.request || {}).keywords || []).join(', ');
    var chg = (b.prev_share_pct == null || b.share_pct == null) ? null : Number(b.share_pct) - Number(b.prev_share_pct);
    var chgTxt = chg == null ? '직전 기간 비교 없음'
      : (chg > 0 ? '<span class="wr-up">▲ ' + num(chg, 1) + '%p</span>' : chg < 0 ? '<span class="wr-dn">▼ ' + num(Math.abs(chg), 1) + '%p</span>' : '변화 없음') + ' (직전 같은 길이 기간 대비)';
    var posts = (p.posts || []).map(function (x) {
      return '<div class="wr-card"><div class="wr-card-title"><b>' + esc(x.title) + '</b></div>' + abBar(x.pct_a) +
        '<div class="wr-sub">' + esc(x.topic || '주제 없음') + ' · A(' + esc(x.option_a) + ') ' + num(x.pct_a, 1) + '% : B(' + esc(x.option_b) + ') ' + num(100 - Number(x.pct_a), 1) + '% · 투표 ' + num(x.n_votes) + '표 · 댓글 ' + num(x.n_comments) + '개</div></div>';
    }).join('') || '<div class="wr-empty">표시할 불판이 없습니다.</div>';
    var ageNote = '본인인증으로 확인된 응답이 구간별 100명 이상인 경우만 표시합니다. 인증 응답 비율 ' + num(b.verified_coverage_pct, 1) + '%';
    return '<div class="wr-doc" id="wrDoc">' +
      '<div class="wr-doc-head"><div><div class="wr-doc-title">키워드 리포트 · ' + esc(kws) + '</div><div class="wr-sub">' + esc(p.period_start) + ' ~ ' + esc(p.period_end) + '</div></div></div>' +
      '<div class="cr-kpis">' + kpi('관련 불판', num(b.n_posts) + '개') + kpi('유효 투표', num(b.n_votes) + '표') + kpi('댓글', num(b.n_comments) + '개') +
      kpi('픽클 전체 투표 중 비중', num(b.share_pct, 1) + '%', chgTxt) + '</div>' +
      '<h3><span class="wr-no">1</span>일별 투표 추이</h3>' + dailyChart(p.daily) +
      '<h3><span class="wr-no">2</span>관련 주제</h3>' + shareRows(p.topics, '주제 분포가 없습니다.') +
      '<h3><span class="wr-no">3</span>참여자 구성 (본인인증 기준)</h3>' +
      '<div class="wr-sub" style="margin-bottom:6px;">연령대</div>' + shareRows(p.age, '표본 기준(100명)을 채운 구간이 없어 표시하지 않습니다.') +
      '<div class="wr-sub" style="margin:10px 0 6px;">성별</div>' + shareRows(p.gender, '표본 기준(100명)을 채운 구간이 없어 표시하지 않습니다.') +
      '<div class="wr-sub">' + esc(ageNote) + '</div>' +
      '<h3><span class="wr-no">4</span>관련 불판 (투표 많은 순)</h3>' + posts +
      '<h3><span class="wr-no">5</span>산출 방법</h3><div class="wr-method">' + esc(methodNote || keywordMethod(p)) + '</div></div>';
  }

  /* ───────── 캠페인 최종 리포트 ───────── */
  function campaignMethod(p) {
    var r = p.result || {};
    return '스폰서 불판의 마감까지 유효 투표 ' + num(r.n_votes) + '표를 기준으로 합니다. 작성자 본인 투표, 마감 이후 투표, 비정상 투표(' + num(r.n_excluded_abuse) +
      '건)는 제외했습니다. 연령·성별은 본인인증으로 확인된 응답이 구간별 100명 이상일 때만 표시합니다. 관리자 화면의 실시간 숫자와 다를 수 있으며 이 최종 리포트가 공식 기준입니다.';
  }
  function campaignHtml(p, methodNote) {
    var c = p.campaign || {}, r = p.result || {}, v = p.verified || {}, e = p.engagement || {};
    var seg = function (rows, empty) {
      if (!rows || !rows.length) return '<div class="wr-empty">' + esc(empty) + '</div>';
      return rows.map(function (x) {
        return '<div class="wr-row wr-row-seg"><span>' + esc(x.label) + '</span><div class="wr-bar"><i style="width:' + (Number(x.pct_a) || 0) + '%"></i></div><span>A ' + num(x.pct_a, 1) + '% <span class="wr-sub">(n=' + num(x.n) + ')</span></span></div>';
      }).join('');
    };
    var couponRate = Number(e.coupon_issued) > 0 ? num(100 * Number(e.coupon_used) / Number(e.coupon_issued), 1) + '%' : '—';
    return '<div class="wr-doc" id="wrDoc">' +
      '<div class="wr-doc-head"><div><div class="wr-doc-title">캠페인 최종 리포트 · ' + esc(c.brand_name || c.company_name) + '</div>' +
      '<div class="wr-sub">' + esc(c.company_name) + ' · ' + esc(fmtDate(c.started_at)) + ' ~ ' + esc(fmtDate(c.closed_at)) + '</div></div></div>' +
      '<h3><span class="wr-no">1</span>투표 결과</h3><div class="wr-card"><div class="wr-card-title"><b>' + esc(c.title) + '</b></div>' + abBar(r.pct_a) +
      '<div class="wr-sub">A(' + esc(c.option_a) + ') ' + num(r.pct_a, 1) + '% : B(' + esc(c.option_b) + ') ' + num(r.pct_b, 1) + '%' + (r.ref_range_pp != null ? ' · 변동 범위(참고) ±' + num(r.ref_range_pp, 1) + '%p' : '') + '</div></div>' +
      '<div class="cr-kpis">' + kpi('유효 투표', num(r.n_votes) + '표') + kpi('노출(조회자)', num(r.n_viewers) + '명') + kpi('투표 전환율', num(r.vote_conversion_pct, 1) + '%') +
      kpi('댓글', num(r.n_comments) + '개') + kpi('공유', num(r.n_shares) + '회') + '</div>' +
      '<h3><span class="wr-no">2</span>일별 투표 추이</h3>' + dailyChart(p.daily) +
      '<h3><span class="wr-no">3</span>참여자 구성 (본인인증 기준)</h3>' +
      '<div class="wr-sub" style="margin-bottom:6px;">연령대별 A 선택 비율</div>' + seg(p.age, '인증 응답이 구간별 100명 미만이라 표시하지 않습니다.') +
      '<div class="wr-sub" style="margin:10px 0 6px;">성별 A 선택 비율</div>' + seg(p.gender, '인증 응답이 구간별 100명 미만이라 표시하지 않습니다.') +
      '<div class="wr-sub">인증 응답 ' + num(v.n_votes_verified) + '표 (' + num(v.coverage_pct, 1) + '%)</div>' +
      '<h3><span class="wr-no">4</span>광고 반응</h3><div class="cr-kpis">' + kpi('배너 클릭', num(e.banner_clicks) + '회') + kpi('카카오 공유', num(e.kakao_shares) + '회') +
      kpi('쿠폰 발급', num(e.coupon_issued) + ' / ' + num(e.coupon_total)) + kpi('쿠폰 사용', num(e.coupon_used) + '건', '발급 대비 ' + couponRate) + '</div>' +
      '<h3><span class="wr-no">5</span>산출 방법</h3><div class="wr-method">' + esc(methodNote || campaignMethod(p)) + '</div></div>';
  }

  /* ───────── CSV ───────── */
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function csvOfKeyword(p, note) {
    var b = p.base || {}, out = [];
    function line(a) { out.push(a.map(csvCell).join(',')); }
    line(['키워드 리포트', ((p.request || {}).keywords || []).join(', '), p.period_start + ' ~ ' + p.period_end]);
    out.push('');
    line(['[요약]']);
    line(['관련 불판', '유효 투표', '댓글', '전체 대비 비중(%)', '직전 기간 비중(%)', '인증 응답 비율(%)']);
    line([b.n_posts, b.n_votes, b.n_comments, b.share_pct, b.prev_share_pct, b.verified_coverage_pct]);
    out.push(''); line(['[일별 투표]']); line(['날짜', '투표 수']);
    (p.daily || []).forEach(function (d) { line([d.day, d.votes]); });
    out.push(''); line(['[관련 주제]']); line(['주제', '불판 수', '투표 수', '비중(%)']);
    (p.topics || []).forEach(function (t) { line([t.name, t.n_posts, t.n_votes, t.share_pct]); });
    out.push(''); line(['[연령대(본인인증)]']); line(['구간', '인원', '비중(%)']);
    (p.age || []).forEach(function (t) { line([t.label, t.n, t.share_pct]); });
    out.push(''); line(['[성별(본인인증)]']); line(['구간', '인원', '비중(%)']);
    (p.gender || []).forEach(function (t) { line([t.label, t.n, t.share_pct]); });
    out.push(''); line(['[관련 불판]']); line(['제목', '주제', 'A 선택지', 'B 선택지', '투표', 'A 비율(%)', '댓글']);
    (p.posts || []).forEach(function (x) { line([x.title, x.topic, x.option_a, x.option_b, x.n_votes, x.pct_a, x.n_comments]); });
    out.push(''); line(['[산출 방법]']); line([note || keywordMethod(p)]);
    return '﻿' + out.join('\r\n');
  }
  function csvOfCampaign(p, note) {
    var c = p.campaign || {}, r = p.result || {}, e = p.engagement || {}, out = [];
    function line(a) { out.push(a.map(csvCell).join(',')); }
    line(['캠페인 최종 리포트', c.company_name, c.brand_name, fmtDate(c.started_at) + ' ~ ' + fmtDate(c.closed_at)]);
    out.push(''); line(['[결과]']);
    line(['불판', 'A 선택지', 'B 선택지', '유효 투표', 'A(%)', 'B(%)', '조회자', '전환율(%)', '댓글', '공유']);
    line([c.title, c.option_a, c.option_b, r.n_votes, r.pct_a, r.pct_b, r.n_viewers, r.vote_conversion_pct, r.n_comments, r.n_shares]);
    out.push(''); line(['[일별 투표]']); line(['날짜', '투표 수']);
    (p.daily || []).forEach(function (d) { line([d.day, d.votes]); });
    out.push(''); line(['[연령대 A 비율(본인인증)]']); line(['구간', '인원', 'A(%)']);
    (p.age || []).forEach(function (t) { line([t.label, t.n, t.pct_a]); });
    out.push(''); line(['[성별 A 비율(본인인증)]']); line(['구간', '인원', 'A(%)']);
    (p.gender || []).forEach(function (t) { line([t.label, t.n, t.pct_a]); });
    out.push(''); line(['[광고 반응]']); line(['배너 클릭', '카카오 공유', '쿠폰 총량', '쿠폰 발급', '쿠폰 사용']);
    line([e.banner_clicks, e.kakao_shares, e.coupon_total, e.coupon_issued, e.coupon_used]);
    out.push(''); line(['[산출 방법]']); line([note || campaignMethod(p)]);
    return '﻿' + out.join('\r\n');
  }
  function downloadCsv(name, text) {
    var blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  /* ───────── 탭 ───────── */
  function setTab(tab) {
    state.tab = tab;
    var k = $('crKeyword'), c = $('crCampaign');
    if (k) k.style.display = tab === 'keyword' ? '' : 'none';
    if (c) c.style.display = tab === 'campaign' ? '' : 'none';
    Array.prototype.forEach.call(document.querySelectorAll('.tp-view-btn[data-act="cr-tab"]'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === tab);
    });
    $('crViewArea').innerHTML = '';
    state.viewing = null;
  }

  /* ───────── 키워드: 미리보기·봉인 ───────── */
  function readKeywordForm() {
    state.kw.keywords = splitWords($('kwWords').value);
    state.kw.excludeWords = splitWords($('kwExclude').value);
    state.kw.from = $('kwFrom').value;
    state.kw.to = $('kwTo').value;
  }
  function kwExcludedIds() { return Object.keys(state.kw.exclude); }

  async function previewKeyword() {
    readKeywordForm();
    var k = state.kw;
    if (!k.keywords.length) { toast('키워드를 한 개 이상 적어 주세요.'); return; }
    if (!k.from || !k.to) { toast('시작일과 끝일을 선택해 주세요.'); return; }
    var d = await call('admin_keyword_preview', {
      p_keywords: k.keywords, p_from: k.from, p_to: k.to,
      p_exclude_words: k.excludeWords, p_exclude: kwExcludedIds(),
    });
    if (!d) return;
    k.payload = d.payload;
    k.meta = d;
    state.canSeal = !!d.can_seal;
    renderKeywordPreview();
  }

  function renderKeywordPreview() {
    var area = $('kwPreviewArea');
    var k = state.kw, p = k.payload, m = k.meta || {};
    if (!p) { area.innerHTML = ''; return; }
    var b = p.base || {};
    var warns = [];
    if (!p.is_complete) warns.push('끝일이 어제 이전이어야 봉인할 수 있습니다. (지금은 미리보기만 가능)');
    if (!m.meets || !m.meets.posts) warns.push('관련 불판이 ' + num(b.n_posts) + '개입니다. 3개 이상이어야 봉인할 수 있습니다.');
    if (!m.meets || !m.meets.votes) warns.push('유효 투표가 ' + num(b.n_votes) + '표입니다. 100표 이상이어야 봉인할 수 있습니다.');
    if (Number(b.n_unconfirmed) > 0) warns.push('주제를 확정하지 않은 불판 ' + num(b.n_unconfirmed) + '개가 빠져 있습니다. <a href="admin_topics.html">주제 분류</a>에서 확정하면 들어갑니다.');
    var warnHtml = warns.map(function (w) { return '<div class="wr-warn wr-noprint">' + w + '</div>'; }).join('');
    var info = '<div class="wr-info wr-noprint">제외된 불판: 스폰서 ' + num(b.n_sponsor_matched) + '개, 정치·선거 ' + num(b.n_political) + '개, 주제 미확정 ' + num(b.n_unconfirmed) +
      '개, 비공개 ' + num(b.n_hidden) + '개, 제외어 해당 ' + num(b.n_excluded_by_words) + '개, 직접 뺀 불판 ' + num(b.n_manual_excluded) + '개</div>';
    var ex = (m.excluded_posts || []).map(function (x) {
      return '<span class="wr-chip warn">' + esc(x.title) + ' <button type="button" class="wr-x" data-act="kw-unex" data-id="' + esc(x.post_id) + '">되돌리기</button></span>';
    }).join(' ');
    var exHtml = ex ? '<div class="wr-info wr-noprint">직접 뺀 불판: ' + ex + '</div>' : '';
    var existing = (m.existing_customers || []);
    var existHtml = existing.length
      ? '<div class="wr-warn wr-noprint">⚠️ 이 키워드는 이미 <b>' + existing.map(esc).join(', ') + '</b>의 자사 키워드로 리포트가 발행되어 있습니다. 다른 고객 앞으로는 봉인되지 않습니다.</div>' : '';
    // 불판 목록에 "이 불판 빼기" 버튼 붙이기
    var docHtml = keywordHtml(p);
    var postBtns = (p.posts || []).map(function (x) {
      return '<button type="button" class="btn-sm btn-exclude" data-act="kw-ex" data-id="' + esc(x.post_id) + '" title="' + esc(x.title) + '">빼기: ' + esc(x.title.length > 18 ? x.title.slice(0, 18) + '…' : x.title) + '</button>';
    }).join(' ');
    var exBox = postBtns ? '<div class="wr-info wr-noprint">이 불판은 관련 없어 보인다면 빼세요: <div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap;">' + postBtns + '</div>' +
      '<div class="wr-sub">보고서에는 투표가 많은 상위 10개 불판만 나옵니다. 숫자 집계에는 조건에 맞는 모든 불판이 들어갑니다.</div></div>' : '';
    var seal = '';
    if (state.canSeal) {
      seal = '<div class="wr-noprint"><h3 style="margin:1.2rem 0 .6rem;">봉인 (고객 정보)</h3>' +
        '<div class="cr-grid">' +
        '<div class="input-group"><label class="input-label" for="kwCustomer">고객(회사) 이름</label><input class="admin-input" id="kwCustomer" type="text" maxlength="100" placeholder="예: ○○식품"></div>' +
        '<div class="input-group"><label class="input-label" for="kwRelation">키워드와 고객의 관계</label><select class="admin-select" id="kwRelation">' +
        '<option value="own_brand">고객 자사 브랜드</option><option value="own_product">고객 자사 제품</option><option value="category_general">일반 카테고리 키워드</option></select></div>' +
        '<div class="input-group"><label class="input-label" for="kwNote">메모 (재발행이면 사유 필수)</label><input class="admin-input" id="kwNote" type="text" maxlength="300"></div></div>' +
        '<label class="cr-own"><input type="checkbox" id="kwOwnConfirm"> <span>이 키워드는 위 고객의 <b>자사</b> 브랜드·제품(또는 일반 카테고리)이며, <b>경쟁사 정보를 알아내려는 요청이 아님</b>을 확인했습니다.</span></label>' +
        '<button type="button" class="btn-search" id="kwBtnSeal">이 내용으로 봉인</button>' +
        '<div class="wr-sub" style="margin-top:6px;">봉인하면 수정·삭제할 수 없고, 고치려면 새 버전을 만듭니다. 제외어와 고객 이름은 보고서 본문에 나오지 않고 내부 기록에만 남습니다.</div></div>';
    } else {
      seal = '<div class="wr-sub wr-noprint" style="margin-top:12px;">봉인·내보내기는 최고관리자만 할 수 있습니다.</div>';
    }
    area.innerHTML = '<div class="wr-panel"><div class="wr-panel-head wr-noprint"><h3 style="margin:0;">미리보기 · ' + esc(p.period_start) + ' ~ ' + esc(p.period_end) + '</h3>' +
      '<button type="button" class="btn-reset" id="kwBtnClosePreview">닫기</button></div>' +
      warnHtml + existHtml + info + exHtml + exBox + docHtml + seal + '</div>';
  }

  async function sealKeyword() {
    var k = state.kw;
    var customer = $('kwCustomer').value.trim();
    var rel = $('kwRelation').value;
    var own = $('kwOwnConfirm').checked;
    var note = $('kwNote').value.trim();
    if (!customer) { toast('고객(회사) 이름을 적어 주세요.'); return; }
    if (!own) { toast(REASON_TEXT.own_confirm_required); return; }
    var b = (k.payload || {}).base || {};
    if (!window.confirm('고객 “' + customer + '” 앞으로 키워드 리포트를 봉인할까요?\n(관련 불판 ' + num(b.n_posts) + '개, 유효 투표 ' + num(b.n_votes) + '표)\n봉인 후에는 수정·삭제할 수 없습니다.')) return;
    var d = await call('admin_keyword_seal', {
      p_keywords: k.keywords, p_from: k.from, p_to: k.to, p_customer: customer, p_relation: rel,
      p_confirm_own: true, p_exclude_words: k.excludeWords, p_exclude: kwExcludedIds(), p_note: note || null,
    });
    if (!d) return;
    toast('봉인했습니다. (v' + d.version + ')');
    k.payload = null; k.meta = null; k.exclude = {};
    renderKeywordPreview();
    await loadSealed();
    await openReport(d.report_id);
  }

  /* ───────── 캠페인 ───────── */
  async function loadCampaigns() {
    var d = await call('admin_campaign_final_overview', {});
    var body = $('campBody');
    if (!d) {
      body.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:30px;color:#71717a;">불러오지 못했습니다. SQL 161이 적용됐는지 확인해 주세요.</td></tr>';
      return false;
    }
    state.canSeal = !!d.can_seal;
    state.camp.rows = d.campaigns || [];
    var nf = $('campNotFinished');
    if (nf) nf.textContent = Number(d.n_not_finished) > 0 ? '진행 중인 캠페인 ' + num(d.n_not_finished) + '건은 마감 후 표시됩니다.' : '';
    if (!state.camp.rows.length) {
      body.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:30px;color:#71717a;">집계가 끝난 스폰서 캠페인이 아직 없습니다.</td></tr>';
      return true;
    }
    body.innerHTML = state.camp.rows.map(function (c) {
      var sealed = (c.sealed || []).map(function (s) {
        return '<button type="button" class="wr-chip conf" data-act="cr-open" data-id="' + esc(s.report_id) + '">v' + esc(s.version) + ' 보기</button>';
      }).join(' ') || '<span class="wr-sub">—</span>';
      return '<tr><td><b>' + esc(c.company_name) + '</b></td><td>' + esc(c.brand_name || '—') + '</td><td>' + esc(c.title) + '</td>' +
        '<td>' + esc(fmtDateTime(c.closed_at)) + '</td><td>' + num(c.n_votes) + '표</td><td>' + sealed + '</td>' +
        '<td><button type="button" class="btn-sm btn-confirm" data-act="camp-preview" data-id="' + esc(c.campaign_id) + '">미리보기</button></td></tr>';
    }).join('');
    return true;
  }

  async function previewCampaign(id) {
    var d = await call('admin_campaign_final_preview', { p_campaign_id: id });
    if (!d) return;
    state.camp.id = id;
    state.camp.payload = d.payload;
    state.canSeal = !!d.can_seal;
    renderCampaignPreview();
  }

  function renderCampaignPreview() {
    var area = $('campPreviewArea');
    var p = state.camp.payload;
    if (!p) { area.innerHTML = ''; return; }
    var row = state.camp.rows.filter(function (c) { return c.campaign_id === state.camp.id; })[0] || {};
    var has = (row.sealed || []).length > 0;
    var seal = state.canSeal
      ? '<div class="wr-seal wr-noprint"><div class="input-group" style="flex:1;min-width:260px;"><span class="input-label">메모 ' + (has ? '(재발행 사유 — 필수)' : '(선택)') + '</span>' +
        '<input type="text" class="admin-input" id="campNote" maxlength="300" style="width:100%;box-sizing:border-box;"></div>' +
        '<button type="button" class="btn-search" id="campBtnSeal">이 내용으로 봉인</button></div>' +
        '<div class="wr-sub wr-noprint" style="margin:6px 0 0;">봉인하면 수정·삭제할 수 없습니다. 기존 실시간 스폰서 리포트와 숫자가 다를 수 있으며, 봉인본이 공식 기준입니다.</div>'
      : '<div class="wr-sub wr-noprint">봉인·내보내기는 최고관리자만 할 수 있습니다.</div>';
    area.innerHTML = '<div class="wr-panel"><div class="wr-panel-head wr-noprint"><h3 style="margin:0;">미리보기</h3><button type="button" class="btn-reset" id="campBtnClose">닫기</button></div>' +
      campaignHtml(p) + seal + '</div>';
  }

  async function sealCampaign() {
    var id = state.camp.id;
    if (!id) return;
    var note = ($('campNote') || {}).value || '';
    if (!window.confirm('이 캠페인의 최종 리포트를 봉인할까요?\n봉인 후에는 수정·삭제할 수 없습니다.')) return;
    var d = await call('admin_campaign_final_seal', { p_campaign_id: id, p_note: note.trim() || null });
    if (!d) return;
    toast('봉인했습니다. (v' + d.version + ')');
    state.camp.payload = null;
    renderCampaignPreview();
    await loadCampaigns();
    await loadSealed();
    await openReport(d.report_id);
  }

  /* ───────── 봉인 목록 / 열기 / 납품 ───────── */
  async function loadSealed() {
    var kd = await call('admin_report_list', { p_limit: 50, p_kind: 'keyword' });
    var cd = await call('admin_report_list', { p_limit: 50, p_kind: 'campaign' });
    var kb = $('kwSealedBody'), cb = $('campSealedBody');
    if (kd) {
      var rows = kd.reports || [];
      kb.innerHTML = rows.length ? rows.map(function (r) {
        return '<tr><td><b>' + esc(r.customer || '—') + '</b></td><td>' + esc(r.subject_label || '') + '</td><td>' + esc(r.period_start) + ' ~ ' + esc(r.period_end) + '</td><td>v' + esc(r.version) + '</td>' +
          '<td>' + num(r.n_posts) + '개</td><td>' + num(r.n_base) + '표</td><td>' + num(r.n_deliveries) + '건</td>' +
          '<td><button type="button" class="btn-sm btn-detail" data-act="cr-open" data-id="' + esc(r.report_id) + '">열기</button></td></tr>';
      }).join('') : '<tr><td colspan="8" style="text-align:center;padding:30px;color:#71717a;">아직 봉인된 키워드 리포트가 없습니다.</td></tr>';
    } else if (kb) {
      kb.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:30px;color:#71717a;">불러오지 못했습니다.</td></tr>';
    }
    if (cd) {
      var crow = cd.reports || [];
      cb.innerHTML = crow.length ? crow.map(function (r) {
        return '<tr><td><b>' + esc(r.customer || '—') + '</b></td><td>' + esc(r.subject_label || '') + '</td><td>' + esc(r.period_start) + ' ~ ' + esc(r.period_end) + '</td><td>v' + esc(r.version) + '</td>' +
          '<td>' + num(r.n_base) + '표</td><td>' + num(r.n_deliveries) + '건</td>' +
          '<td><button type="button" class="btn-sm btn-detail" data-act="cr-open" data-id="' + esc(r.report_id) + '">열기</button></td></tr>';
      }).join('') : '<tr><td colspan="7" style="text-align:center;padding:30px;color:#71717a;">아직 봉인된 캠페인 최종 리포트가 없습니다.</td></tr>';
    } else if (cb) {
      cb.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:30px;color:#71717a;">불러오지 못했습니다.</td></tr>';
    }
  }

  function renderViewing() {
    var v = state.viewing;
    var area = $('crViewArea');
    if (!v) { area.innerHTML = ''; return; }
    var r = v.report, isKw = r.kind === 'keyword';
    var inner = r.internal || {};
    var dels = (v.deliveries || []).map(function (d) {
      return '<tr><td>' + esc(d.recipient) + '</td><td>' + esc(CHANNEL_TEXT[d.channel] || d.channel) + '</td><td>' + esc(d.note || '') + '</td><td>' + esc(d.delivered_by || '') + '</td><td>' + esc(fmtDateTime(d.delivered_at)) + '</td></tr>';
    }).join('') || '<tr><td colspan="5" style="text-align:center;padding:16px;color:#71717a;">아직 납품 기록이 없습니다.</td></tr>';
    var exportBtns = state.canSeal
      ? '<button type="button" class="btn-sm btn-approve" data-act="cr-pdf">PDF로 저장(인쇄)</button> <button type="button" class="btn-sm btn-detail" data-act="cr-csv">CSV 내려받기</button>'
      : '<span class="wr-sub">내보내기는 최고관리자만 할 수 있습니다.</span>';
    var hint = isKw ? '키워드 리포트는 요청한 고객(“' + esc(inner.customer || '') + '”)에게만 납품 기록을 남길 수 있습니다.' : '광고주 또는 대행사에 납품 기록을 남길 수 있습니다.';
    var form = state.canSeal
      ? '<div class="wr-form wr-noprint"><div class="input-group"><span class="input-label">받는 곳</span><input type="text" class="admin-input" id="crDelRecipient" maxlength="100" value="' + (isKw ? esc(inner.customer || '') : '') + '" placeholder="예: ○○ 마케팅팀"></div>' +
        '<div class="input-group"><span class="input-label">전달 방식</span><select class="admin-select" id="crDelChannel" style="width:150px;"><option value="email">이메일</option><option value="file">파일 전달</option><option value="link">링크</option><option value="other">기타</option></select></div>' +
        '<div class="input-group" style="flex:1;min-width:200px;"><span class="input-label">메모</span><input type="text" class="admin-input" id="crDelNote" maxlength="300" style="width:100%;box-sizing:border-box;"></div>' +
        '<button type="button" class="btn-search" id="crBtnDeliver">납품 기록 남기기</button></div><div class="wr-sub wr-noprint">' + hint + '</div>'
      : '';
    var internal = isKw
      ? '<div class="cr-internal wr-noprint"><b>내부 기록 (납품본에는 나오지 않음)</b><br>고객: ' + esc(inner.customer || '—') + ' · 관계: ' + esc(REL_TEXT[inner.relation] || inner.relation || '—') +
        ' · 자사 확인: ' + (inner.confirmed_own ? '예' : '아니오') + '<br>제외어: ' + ((inner.exclude_words || []).length ? esc(inner.exclude_words.join(', ')) : '없음') + '</div>'
      : '<div class="cr-internal wr-noprint"><b>내부 기록</b><br>광고주: ' + esc(inner.customer || '—') + '</div>';
    var doc = isKw ? keywordHtml(r.payload, r.method_note) : campaignHtml(r.payload, r.method_note);
    area.innerHTML = '<div class="wr-panel"><div class="wr-panel-head wr-noprint"><h3 style="margin:0;">' + (isKw ? '키워드 리포트' : '캠페인 최종 리포트') + ' · v' + esc(r.version) + ' <span class="wr-chip conf">봉인됨</span></h3>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">' + exportBtns + ' <button type="button" class="btn-reset" id="crBtnCloseView">닫기</button></div></div>' +
      '<div class="wr-info wr-noprint">봉인: ' + esc(r.created_by || '—') + ' · ' + esc(fmtDateTime(r.created_at)) + ' · 유효 투표 ' + num(r.n_base) + '표' + (r.note ? ' · 메모: ' + esc(r.note) : '') + '</div>' +
      doc + internal +
      '<div class="wr-noprint"><h3 style="margin:1.4rem 0 .6rem;">납품 기록</h3><div class="table-container"><table><thead><tr><th>받는 곳</th><th>방식</th><th>메모</th><th>기록한 사람</th><th>일시</th></tr></thead><tbody>' + dels + '</tbody></table></div>' + form + '</div></div>';
  }

  async function openReport(id) {
    var d = await call('admin_report_get', { p_report_id: id });
    if (!d) return;
    state.viewing = { report: d.report, deliveries: d.deliveries || [] };
    state.canSeal = !!d.can_seal;
    renderViewing();
    var area = $('crViewArea');
    if (area && area.scrollIntoView) area.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function logExport(fmt) {
    if (!state.viewing) return false;
    return !!(await call('admin_report_log_export', { p_report_id: state.viewing.report.report_id, p_format: fmt }));
  }
  async function exportPdf() {
    if (!(await logExport('pdf'))) return;
    window.print();
  }
  async function exportCsv() {
    if (!(await logExport('csv'))) return;
    var r = state.viewing.report;
    var isKw = r.kind === 'keyword';
    downloadCsv('picle-' + (isKw ? 'keyword' : 'campaign') + '-' + r.period_start + '-v' + r.version + '.csv',
      isKw ? csvOfKeyword(r.payload, r.method_note) : csvOfCampaign(r.payload, r.method_note));
  }
  async function deliver() {
    if (!state.viewing) return;
    var recipient = $('crDelRecipient').value.trim();
    if (!recipient) { toast('받는 곳을 적어 주세요.'); return; }
    var d = await call('admin_report_deliver', {
      p_report_id: state.viewing.report.report_id, p_recipient: recipient,
      p_channel: $('crDelChannel').value, p_note: $('crDelNote').value.trim() || null,
    });
    if (!d) return;
    toast('납품 기록을 남겼습니다.');
    await openReport(state.viewing.report.report_id);
    await loadSealed();
  }

  function quickFill() {
    var today = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Seoul' }));
    var end = new Date(today); end.setDate(end.getDate() - 1);
    var start = new Date(end); start.setDate(start.getDate() - 27);
    function f(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    $('kwFrom').value = f(start);
    $('kwTo').value = f(end);
  }

  /* ───────── 이벤트 ───────── */
  function bind() {
    if (state.bound) return;
    state.bound = true;
    document.addEventListener('click', function (e) {
      var t = e.target;
      var tab = t.closest && t.closest('button[data-act="cr-tab"]');
      if (tab) { setTab(tab.getAttribute('data-tab')); return; }
      var op = t.closest && t.closest('button[data-act="cr-open"]');
      if (op) { openReport(op.getAttribute('data-id')); return; }
      var cp = t.closest && t.closest('button[data-act="camp-preview"]');
      if (cp) { previewCampaign(cp.getAttribute('data-id')); return; }
      var ex = t.closest && t.closest('button[data-act="kw-ex"]');
      if (ex) { state.kw.exclude[ex.getAttribute('data-id')] = true; previewKeyword(); return; }
      var un = t.closest && t.closest('button[data-act="kw-unex"]');
      if (un) { delete state.kw.exclude[un.getAttribute('data-id')]; previewKeyword(); return; }
      if (t.closest('#kwBtnPreview')) { state.kw.exclude = {}; previewKeyword(); return; }
      if (t.closest('#kwBtnQuick')) { quickFill(); return; }
      if (t.closest('#kwBtnSeal')) { sealKeyword(); return; }
      if (t.closest('#kwBtnClosePreview')) { state.kw.payload = null; state.kw.exclude = {}; renderKeywordPreview(); return; }
      if (t.closest('#campBtnSeal')) { sealCampaign(); return; }
      if (t.closest('#campBtnClose')) { state.camp.payload = null; renderCampaignPreview(); return; }
      if (t.closest('#crBtnDeliver')) { deliver(); return; }
      if (t.closest('button[data-act="cr-pdf"]')) { exportPdf(); return; }
      if (t.closest('button[data-act="cr-csv"]')) { exportCsv(); return; }
      if (t.closest('#crBtnCloseView')) { state.viewing = null; renderViewing(); return; }
    });
  }

  function init() {
    bind();
    return loadCampaigns().then(function (ok) {
      if (ok === false) return;
      return loadSealed();
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    var nav = window.PickleAdminNav;
    if (nav && nav.safeInit) nav.safeInit('CustomReport', init);
    else init();
  });

  window.PickleCustomReport = {
    _state: state, _keywordHtml: keywordHtml, _campaignHtml: campaignHtml,
    _csvOfKeyword: csvOfKeyword, _csvOfCampaign: csvOfCampaign, _splitWords: splitWords,
  };
})();
