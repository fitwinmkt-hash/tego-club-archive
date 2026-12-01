import {serveClubRecords} from './club-records.mjs';
const pageRoutes = {
  '/': '/index.html',
  '/photos': '/photos.html',
  '/honours': '/honours.html',
  '/videos': '/videos.html',
  '/calendar': '/calendar.html',
  '/members': '/members.html',
  '/archive-import': '/archive-import.html'
};

function responseHeaders(type, isPage, privateShell) {
  const csp = [
    "default-src 'self'", "base-uri 'none'", "object-src 'none'",
    "script-src 'self'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data: https://i.ytimg.com", "connect-src 'self'", "font-src 'self'",
    "frame-src https://www.youtube-nocookie.com", "form-action 'self'"
  ].join('; ');
  return {
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'geolocation=(), camera=(), microphone=()',
    ...(isPage ? {'Content-Security-Policy': csp} : {}),
    ...(privateShell ? {'X-Robots-Tag': 'noindex, nofollow'} : {}),
    'Cache-Control': privateShell ? 'private, no-store' : isPage ? 'no-cache' : 'public, max-age=600'
  };
}

function publicBody(b64) {
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}

export function createSite(assets, handleApi, launchCipher, handleSchedule) {
  return {async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/calendar/live') return handleSchedule(request, env, ctx);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return handleApi(request, {...env, __LAUNCH_CIPHER: launchCipher}, ctx);
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response(null, {status:405, headers:{Allow:'GET, HEAD'}});
    }
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/$/, '') : '/';
    if ((path === '/members' || path === '/members.html') && url.searchParams.get('tab') === 'results' && url.searchParams.get('videos') === '1' && !url.searchParams.has('manage')) {
      return Response.redirect(new URL('/videos', url),302);
    }
    if (path === '/matches' || path === '/login') {
      return Response.redirect(new URL(path === '/matches' ? '/videos' : '/members?manage=1', url), 302);
    }
    const asset = assets[Object.hasOwn(pageRoutes, path) ? pageRoutes[path] : path];
    if (!asset) {
      return new Response(request.method === 'HEAD' ? null : '<!doctype html><html lang="ko"><meta charset="utf-8"><title>페이지를 찾을 수 없습니다 · TEGO</title><h1>페이지를 찾을 수 없습니다</h1><a href="/">TEGO 홈으로</a></html>',{status:404,headers:responseHeaders('text/html; charset=utf-8',true,false)});
    }
    const privateShell = /^\/(members|archive-import)(\.|$)/.test(path);
    const headers = responseHeaders(asset.type, asset.type.startsWith('text/html'), privateShell);
    if (request.method === 'HEAD') return new Response(null,{headers});
    const archive = /^\/(honours|videos)(?:\.html)?$/.exec(path);
    const body = archive ? await serveClubRecords(asset.text,archive[1],env) : asset.text ?? publicBody(asset.base64);
    return new Response(body,{headers});
  }};
}
