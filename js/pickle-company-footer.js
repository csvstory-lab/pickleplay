/**
 * P!CKLE — 사업자 정보 공개 푸터 (로그인 없이 볼 수 있는 화면용)
 * - 홈(index)·로그인(login) 하단에 "이용약관 · 개인정보 처리방침 + 사업자 정보"를 표시
 * - 사업자 정보 값은 관리자 > 시스템 설정(general_config)에서 읽어옴 (코드에 하드코딩하지 않음)
 * - 마이페이지·설정은 자체 사업자 정보 영역(#companyAccordionBody)이 있어 이 스크립트가 건너뜀
 * 선행: pickle-system-settings.js 가 먼저 로드되어 있어야 함
 */
(function () {
  'use strict';

  var DISCLAIMER =
    'P!CKLE은 사용자 간의 투표와 소통을 위한 플랫폼을 제공하며, 회원이 등록한 게시물 내용 및 이로 인해 발생하는 분쟁에 대하여 법적 책임을 지지 않습니다.';

  function injectStyle() {
    if (document.getElementById('pickleCompanyFooterStyle')) return;
    var st = document.createElement('style');
    st.id = 'pickleCompanyFooterStyle';
    st.textContent =
      '.pcf{box-sizing:border-box;margin:24px 0 0;padding:20px 20px 24px;border-top:1px solid var(--border-soft,rgba(255,255,255,.08));' +
      'color:var(--text-sub,#a1a1aa);font-size:.72rem;line-height:1.7;text-align:left;word-break:keep-all}' +
      '.pcf--nav{margin-bottom:calc(65px + env(safe-area-inset-bottom,0px) + 12px)}' +
      '.pcf-links{display:flex;gap:8px;align-items:center;margin-bottom:10px;font-size:.78rem;font-weight:700}' +
      '.pcf-links a{color:inherit;text-decoration:none}.pcf-links a:hover{text-decoration:underline}' +
      '.pcf-name{font-weight:800;color:#d4d4d8;margin-bottom:2px}' +
      '.pcf-disclaimer{margin:10px 0 0;font-size:.68rem;line-height:1.55;opacity:.9}';
    document.head.appendChild(st);
  }

  function build() {
    // 이미 사업자 정보 영역이 있는 화면(마이페이지·설정)은 건너뜀
    if (document.getElementById('companyAccordionBody')) return;
    if (document.getElementById('pickleCompanyFooter')) return;

    injectStyle();

    var host = document.createElement('footer');
    host.id = 'pickleCompanyFooter';
    host.className = 'pcf';
    host.innerHTML =
      '<div class="pcf-links">' +
      '<a href="policy.html?type=terms">이용약관</a><span aria-hidden="true">·</span>' +
      '<a href="policy.html?type=privacy">개인정보 처리방침</a></div>' +
      '<div class="pcf-name" id="companyAccordionTitle"></div>' +
      '<div class="pcf-lines" id="companyAccordionBody"></div>' +
      '<p class="company-disclaimer pcf-disclaimer">' + DISCLAIMER + '</p>';

    var anchor = document.getElementById('common-footer');
    if (anchor && anchor.parentNode) {
      host.className += ' pcf--nav';
      anchor.parentNode.insertBefore(host, anchor);
    } else {
      document.body.appendChild(host);
    }

    var S = window.PickleSystemSettings;
    if (!S || typeof S.init !== 'function' || typeof S.applyCompanyFooter !== 'function') return;
    S.init()
      .then(function (cfg) {
        S.applyCompanyFooter(cfg || S.getGeneralConfig());
      })
      .catch(function () {});
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', build);
  } else {
    build();
  }
})();
