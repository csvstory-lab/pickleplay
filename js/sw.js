/**
 * P!CKLE — 서비스 워커 (앱 설치 지원용)
 *
 * 하는 일: 홈 화면에 "앱으로 설치"할 수 있게 해 줍니다.
 * 하지 않는 일: 화면·데이터를 저장(캐시)하지 않습니다. 항상 네트워크에서 최신을 가져옵니다.
 *              그래서 배포한 내용이 바로 반영되고, 오래된 화면이 남는 문제가 없습니다.
 * 인터넷이 끊긴 상태로 페이지를 열면 간단한 안내 화면만 보여 줍니다.
 */
var OFFLINE_HTML =
  '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>P!CKLE</title></head>' +
  '<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;' +
  'background:#0b0b0b;color:#fcfcfc;font-family:-apple-system,sans-serif;text-align:center;padding:24px;">' +
  '<div><div style="font-size:2rem;font-weight:800;color:#39ff14;">P!CKLE</div>' +
  '<p style="line-height:1.6;color:#b9b9c2;">인터넷 연결을 확인한 뒤<br>다시 열어 주세요.</p></div>' +
  '</body></html>';

self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', function (event) {
  // 페이지 이동 요청만 다룹니다. 이미지·API 등 나머지 요청은 브라우저가 그대로 처리합니다.
  if (event.request.mode !== 'navigate') return;

  event.respondWith(
    fetch(event.request).catch(function () {
      return new Response(OFFLINE_HTML, {
        status: 503,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    })
  );
});
