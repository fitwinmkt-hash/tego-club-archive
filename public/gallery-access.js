import { layoutMosaic, mosaicPath } from './tego-mosaic.js?v=12';

const memberSpace = '/members?manage=1';
const publicStates = {
  anonymous: ['회원 로그인', '/signin-with-chatgpt?return_to=%2Fphotos', '사진은 승인된 회원이 로그인한 후 볼 수 있습니다.'],
  none: ['회원 가입 신청', memberSpace, '회원 가입을 신청하면 운영진 승인 후 사진을 볼 수 있습니다.'],
  pending: ['회원 공간', memberSpace, '회원 가입 승인 후 사진을 볼 수 있습니다.'],
  revoked: ['회원 공간', memberSpace, '사진 열람 권한은 TEGO 운영진에게 문의해 주세요.'],
  unknown: ['회원 공간', memberSpace, '회원 상태를 확인하지 못했습니다. 잠시 후 다시 접속해 주세요.']
};

function drawOverview(canvas, {total, colors}) {
  if (!Number.isSafeInteger(total) || total < 0 || typeof colors !== 'string')
    throw new Error('Invalid gallery overview');
  const rgb = atob(colors);
  if (rgb.length !== total * 3) throw new Error('Incomplete gallery overview');
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!total) return;
  const layout = layoutMosaic(total);
  ctx.scale(canvas.width / layout.width, canvas.height / layout.height);
  if (total < 100) {
    ctx.fillStyle = '#e4ece7';
    ctx.fill(new Path2D(mosaicPath), 'evenodd');
  }
  layout.cells.forEach(({x,y,w,h}, index) => {
    const i = index * 3;
    ctx.fillStyle = 'rgb(' + rgb.charCodeAt(i) + ',' + rgb.charCodeAt(i+1) + ',' + rgb.charCodeAt(i+2) + ')';
    ctx.fillRect(x, y, w * .96, h * .96);
  });
  canvas.setAttribute('aria-label', '사진 ' + total.toLocaleString('ko-KR') + '장이 이루는 TEGO 격자');
}

export function initGalleryAccess(root, mountMemberGallery) {
  const overview = root.querySelector('.pg-public');
  const canvas = overview.querySelector('canvas');
  const note = overview.querySelector('.pg-public-note');
  const account = document.querySelector('[data-gallery-account]');
  let session, overviewRequest, overviewReady = false, memberView;

  function accountLink(label, href) {
    account.textContent = label;
    account.href = href;
    account.target = href.startsWith('/signin-with-chatgpt') ? '_top' : '_self';
  }

  async function showPublic(status) {
    memberView?.abort();
    memberView = undefined;
    overview.hidden = false;
    const [label, href, message] = Object.hasOwn(publicStates, status) ? publicStates[status] : publicStates.unknown;
    accountLink(label, href);
    note.textContent = message;
    if (overviewReady || overviewRequest) return;
    const current = new AbortController();
    overviewRequest = current;
    try {
      const response = await fetch('/api/photos/overview', {signal:current.signal});
      if (!response.ok) throw new Error('Gallery overview unavailable');
      const data = await response.json();
      if (current.signal.aborted) return;
      drawOverview(canvas, data);
      overviewReady = true;
    } catch {
      if (!current.signal.aborted) note.append(' 격자를 불러오지 못했습니다.');
    } finally {
      if (overviewRequest === current) overviewRequest = undefined;
    }
  }

  // Recheck the server identity before restoring interactive pictures, including
  // returning from the back/forward cache or signing out in a different tab.
  function suspend() {
    session?.controller.abort();
    session = undefined;
    memberView?.abort();
    memberView = undefined;
    overview.hidden = false;
    const [label, href, message] = publicStates.anonymous;
    accountLink(label, href);
    note.textContent = message;
  }

  async function verify() {
    if (session) return session.result;
    const controller = new AbortController();
    const current = {controller};
    session = current;
    current.result = (async () => {
      let status = 'unknown';
      try {
        const response = await fetch('/api/me', {credentials:'same-origin', cache:'no-store', signal:controller.signal});
        if (response.ok) status = (await response.json()).status;
      } catch { /* The public grid remains available when identity is unavailable. */ }
      if (controller.signal.aborted) return false;
      if (status !== 'approved') {
        showPublic(status);
        return false;
      }
      if (!memberView) {
        overviewRequest?.abort();
        overviewRequest = undefined;
        overview.hidden = true;
        accountLink('회원 사진 관리', memberSpace);
        memberView = new AbortController();
        mountMemberGallery(root, memberView.signal, verify);
      }
      return true;
    })();
    try { return await current.result; }
    finally { if (session === current) session = undefined; }
  }

  window.addEventListener('pagehide', suspend);
  window.addEventListener('pageshow', event => { if (event.persisted) verify(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); else verify(); });
  window.addEventListener('focus', () => { if (!document.hidden) verify(); });
  verify();
}
