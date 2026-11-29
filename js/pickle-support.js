/**
 * P!CKLE — 고객센터: 1:1 문의 접수(inquiries 저장) + FAQ(faqs 테이블 연동)
 * 사용: settings.html / mypage.html 의 #faqArea, #inquiryArea
 */
(function () {
  'use strict';

  var TYPE_MAP = {
    account: { type: 'account', label: '계정/로그인' },
    bug: { type: 'other', label: '오류/버그 제보' },
    event: { type: 'point', label: '이벤트/리워드' },
    penalty: { type: 'report', label: '신고/제재 이의제기' },
    suggest: { type: 'other', label: '카테고리 제안' },
  };

  function getClient() {
    var b = window.PickleSupabaseBootstrap;
    if (!b) throw new Error('Supabase 초기화 모듈이 없습니다.');
    return b.getClient();
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function submitInquiry(btn) {
    var area = btn && btn.closest ? btn.closest('#inquiryArea') : document.getElementById('inquiryArea');
    if (!area) return;

    var select = area.querySelector('select');
    var emailInput = area.querySelector('input[type="email"]');
    var textarea = area.querySelector('textarea');
    var content = textarea ? textarea.value.trim() : '';
    var replyEmail = emailInput ? emailInput.value.trim() : '';
    var picked = select && select.value ? TYPE_MAP[select.value] : null;

    if (select && !select.value) {
      alert('문의 유형을 선택해 주세요.');
      return;
    }
    if (content.length < 5) {
      alert('문의 내용을 5자 이상 입력해 주세요.');
      return;
    }
    if (replyEmail && replyEmail.indexOf('@') === -1) {
      alert('답변 받을 이메일 형식을 확인해 주세요.');
      return;
    }

    var original = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '접수 중...';
    }

    try {
      var sb = getClient();
      var sessionRes = await sb.auth.getSession();
      var user = sessionRes && sessionRes.data && sessionRes.data.session
        ? sessionRes.data.session.user
        : null;
      if (!user) {
        alert('로그인이 필요합니다.');
        return;
      }

      var label = picked ? picked.label : '일반';
      var fullContent = content + (replyEmail ? '\n\n[답변 받을 이메일] ' + replyEmail : '');
      var title = '[' + label + '] ' + content.replace(/\s+/g, ' ').slice(0, 30);

      var res = await sb.from('inquiries').insert({
        user_id: user.id,
        inquiry_type: picked ? picked.type : 'general',
        title: title,
        content: fullContent,
      });
      if (res.error) throw res.error;

      alert('문의가 접수되었습니다.\n담당자 확인 후 답변을 보내드립니다.\n답변은 알림으로 알려드리고, 설정 > "내 1:1 문의"에서도 확인할 수 있어요.');
      if (textarea) textarea.value = '';
      if (select) select.selectedIndex = 0;
      if (typeof window.closePanel === 'function' && document.getElementById('supportPanel')) {
        window.closePanel('supportPanel');
      }
    } catch (err) {
      console.error('[PickleSupport] 문의 접수 실패', err);
      alert('문의 접수에 실패했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = original;
      }
    }
  }

  var FAQ_CATEGORIES = [
    ['account', '회원/계정'],
    ['vote', '불판/투표'],
    ['coupon', '쿠폰/이벤트'],
    ['point', '포인트/정산'],
    ['service', '서비스이용'],
    ['etc', '기타'],
  ];

  function injectFaqStyle() {
    if (document.getElementById('pickle-faq-style')) return;
    var st = document.createElement('style');
    st.id = 'pickle-faq-style';
    st.textContent =
      '.pickle-faq-chips{display:flex;flex-wrap:wrap;gap:8px;padding:2px 0 14px;}' +
      '.pickle-faq-chip{flex:none;border:1px solid #3a3a42;background:#1c1c1e;color:#c4c4cc;border-radius:999px;padding:8px 14px;font-size:.85rem;font-weight:700;cursor:pointer;font-family:inherit;white-space:nowrap;}' +
      '.pickle-faq-chip.is-on{background:#4ADE80;border-color:#4ADE80;color:#000;}' +
      '.pickle-faq-empty{padding:44px 16px;text-align:center;color:#71717a;font-size:.9rem;}';
    document.head.appendChild(st);
  }

  // 관리자 [고객센터 > FAQ] 에서 게시한 항목으로 교체 (게시된 FAQ 가 없으면 화면의 기본 문구 유지)
  async function loadFaqs() {
    var area = document.getElementById('faqArea');
    if (!area) return;
    try {
      var sb = getClient();
      var hasCategoryColumn = true;
      var res = await sb
        .from('faqs')
        .select('id, question, answer, category, display_order')
        .eq('is_published', true)
        .order('display_order', { ascending: true })
        .order('created_at', { ascending: true });
      if (res.error) {
        // 카테고리 열이 아직 없는 환경(167번 SQL 적용 전)에서도 FAQ 는 계속 보이게 함
        hasCategoryColumn = false;
        res = await sb
          .from('faqs')
          .select('id, question, answer, display_order')
          .eq('is_published', true)
          .order('display_order', { ascending: true })
          .order('created_at', { ascending: true });
      }
      if (res.error || !res.data || !res.data.length) return;

      var rows = res.data;
      var itemsHtml = rows
        .map(function (f) {
          return (
            '<div class="notice-item" data-faq-cat="' + escapeHtml(f.category || 'etc') + '" onclick="toggleNotice(this)">' +
            '<div class="notice-header-bar">' +
            '<div class="notice-item-title">' + escapeHtml(f.question) + '</div>' +
            '<span class="chevron-icon">▼</span>' +
            '</div>' +
            '<div class="notice-body"><div class="notice-body-inner" style="white-space:pre-wrap;">' +
            escapeHtml(f.answer) +
            '</div></div></div>'
          );
        })
        .join('');

      // 카테고리 열이 없으면 탭 없이 목록만 표시
      if (!hasCategoryColumn) {
        area.innerHTML = itemsHtml;
        return;
      }

      injectFaqStyle();
      var count = {};
      rows.forEach(function (r) {
        var k = r.category || 'etc';
        count[k] = (count[k] || 0) + 1;
      });
      // 6개 탭을 항상 모두 보여주고, 처음에는 질문이 있는 첫 탭을 선택
      var first = FAQ_CATEGORIES.filter(function (c) { return count[c[0]]; })[0];
      var startCat = first ? first[0] : FAQ_CATEGORIES[0][0];

      area.innerHTML =
        '<div class="pickle-faq-chips" role="tablist">' +
        FAQ_CATEGORIES.map(function (c) {
          return (
            '<button type="button" role="tab" class="pickle-faq-chip' + (c[0] === startCat ? ' is-on' : '') +
            '" data-faq-cat="' + c[0] + '">' + c[1] + '</button>'
          );
        }).join('') +
        '</div>' +
        '<div class="pickle-faq-list">' + itemsHtml + '</div>' +
        '<div class="pickle-faq-empty" style="display:none;">이 분류에는 아직 등록된 질문이 없어요.</div>';

      var chips = area.querySelectorAll('.pickle-faq-chip');
      var emptyEl = area.querySelector('.pickle-faq-empty');
      function showCategory(cat) {
        Array.prototype.forEach.call(chips, function (c) {
          var on = c.getAttribute('data-faq-cat') === cat;
          c.classList.toggle('is-on', on);
          c.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        var shown = 0;
        Array.prototype.forEach.call(area.querySelectorAll('.notice-item'), function (item) {
          var match = item.getAttribute('data-faq-cat') === cat;
          item.style.display = match ? '' : 'none';
          if (!match) {
            item.classList.remove('open');
            var body = item.querySelector('.notice-body');
            if (body) body.style.maxHeight = null;
          } else {
            shown += 1;
          }
        });
        if (emptyEl) emptyEl.style.display = shown ? 'none' : '';
      }
      Array.prototype.forEach.call(chips, function (chip) {
        chip.addEventListener('click', function () {
          showCategory(chip.getAttribute('data-faq-cat'));
        });
      });
      showCategory(startCat);
    } catch (err) {
      console.warn('[PickleSupport] FAQ 로드 실패(기본 문구 유지)', err);
    }
  }

  // 관리자 [고객센터 > 공지사항 관리] 에서 게시한 공지 표시
  var NOTICE_CAT = {
    notice: { label: '📢 공지', color: '' },
    update: { label: '✨ 업데이트', color: '' },
    event: { label: '🎁 이벤트', color: 'var(--neon-blue)' },
    maintenance: { label: '🛠 점검', color: 'var(--neon-pink, #ff2d95)' },
  };

  function fmtNoticeDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '. ' + p(d.getMonth() + 1) + '. ' + p(d.getDate());
  }

  async function loadNotices() {
    var area = document.getElementById('noticeArea');
    if (!area) return;
    try {
      var res = await getClient()
        .from('notices')
        .select('id, category, title, body, is_pinned, published_at')
        .eq('is_published', true)
        .lte('published_at', new Date().toISOString())
        .order('is_pinned', { ascending: false })
        .order('published_at', { ascending: false })
        .limit(50);
      if (res.error) throw res.error;
      var rows = res.data || [];
      if (!rows.length) {
        area.innerHTML = '<div class="notice-empty" style="padding:48px 20px;text-align:center;color:#71717a;font-size:0.9rem;">등록된 공지사항이 없습니다.</div>';
        return;
      }
      area.innerHTML = rows
        .map(function (n) {
          var c = NOTICE_CAT[n.category] || NOTICE_CAT.notice;
          var badgeStyle = c.color
            ? ' style="color:' + c.color + ';border-color:' + c.color + ';background:transparent;"'
            : '';
          return (
            '<div class="notice-item" onclick="toggleNotice(this)">' +
            '<div class="notice-header-bar"><div class="notice-info">' +
            '<span class="notice-badge"' + badgeStyle + '>' + (n.is_pinned ? '📌 ' : '') + escapeHtml(c.label) + '</span>' +
            '<div class="notice-item-title">' + escapeHtml(n.title) + '</div>' +
            '<div class="notice-date">' + escapeHtml(fmtNoticeDate(n.published_at)) + '</div>' +
            '</div><span class="chevron-icon">▼</span></div>' +
            '<div class="notice-body"><div class="notice-body-inner" style="white-space:pre-wrap;">' +
            escapeHtml(n.body) +
            '</div></div></div>'
          );
        })
        .join('');
    } catch (err) {
      console.warn('[PickleSupport] 공지 로드 실패', err);
      area.innerHTML = '<div class="notice-empty" style="padding:48px 20px;text-align:center;color:#71717a;font-size:0.9rem;">공지사항을 불러오지 못했습니다.</div>';
    }
  }

  // 관리자 [고객센터 > 카카오톡 연동 설정] 값으로 "카카오톡 상담" 버튼 노출
  async function loadKakaoButton() {
    var host = document.getElementById('faqArea');
    host = host && host.parentElement;
    if (!host || document.getElementById('pickleKakaoCsBtn')) return;
    try {
      var res = await getClient()
        .from('cs_settings')
        .select('kakao_channel_name, kakao_channel_url, is_kakao_enabled')
        .eq('id', 1)
        .maybeSingle();
      var row = res && res.data;
      if (!row || row.is_kakao_enabled !== true) return; // 상담 인력 준비 전까지 기본 숨김
      var url = String(row.kakao_channel_url || '').trim();
      if (!/^https?:\/\//i.test(url) || /_x{4,}/i.test(url)) return;

      var a = document.createElement('a');
      a.id = 'pickleKakaoCsBtn';
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = '🟡 카카오톡 ' + (row.kakao_channel_name || '채널') + ' 로 상담하기';
      a.style.cssText =
        'display:block;margin-top:16px;padding:14px;text-align:center;background:#FEE500;color:#000;' +
        'font-weight:900;border-radius:8px;text-decoration:none;font-size:0.95rem;';
      host.appendChild(a);
    } catch (err) {
      console.warn('[PickleSupport] 카카오 상담 설정 로드 실패', err);
    }
  }

  window.PickleSupport = { submitInquiry: submitInquiry, loadFaqs: loadFaqs, loadNotices: loadNotices, loadKakaoButton: loadKakaoButton };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      loadFaqs();
      loadNotices();
      loadKakaoButton();
    });
  } else {
    loadFaqs();
    loadNotices();
    loadKakaoButton();
  }
})();
