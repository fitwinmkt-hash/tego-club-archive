import { layoutMosaic, mosaicPath } from './tego-mosaic.js?v=12';
import { initGalleryAccess } from './gallery-access.js?v=22';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(label, run) {
  const control = element('button', 'pg-control', label);
  control.type = 'button';
  control.addEventListener('click', run);
  return control;
}

function createFilters(onChange) {
  const form = element('form', 'pg-filters');
  form.setAttribute('role', 'search');
  form.setAttribute('aria-label', '사진 검색');
  const search = element('input');
  search.type = 'search';
  search.name = 'q';
  search.maxLength = 100;
  search.placeholder = '사진 검색';
  search.setAttribute('aria-label', '사진 검색어');
  form.append(search);
  const thisYear = new Date().getFullYear();
  const years = Array.from({length: Math.max(1, thisYear - 2015)}, (_, i) => String(thisYear - i));
  const choices = [
    ['year', '모든 연도', years],
    ['category', '모든 분류', ['일상', 'TEGO Championship', '대외 개인전', '단체전', '기타', '미분류']]
  ];
  const submit = () => onChange(new URLSearchParams([...new FormData(form)].filter(([,v]) => v.trim())));
  for (const [name, label, options] of choices) {
    const select = element('select');
    select.name = name;
    select.setAttribute('aria-label', label);
    select.add(new Option(label, ''));
    options.forEach(value => select.add(new Option(value, value)));
    select.addEventListener('change', submit);
    form.append(select);
  }
  const searchButton = element('button', 'pg-control', '검색');
  searchButton.type = 'submit';
  form.append(searchButton);
  form.addEventListener('submit', event => { event.preventDefault(); submit(); });
  return form;
}

function mountMemberGallery(root, signal, verifyMembership) {
  const tools = element('div', 'pg-tools');
  const viewport = element('div', 'pg-viewport');
  const plane = element('div', 'pg-plane');
  const word = element('div', 'pg-word');
  word.setAttribute('role', 'group');
  word.setAttribute('aria-label', 'TEGO 사진 모자이크');
  plane.append(word);
  viewport.append(plane);
  const status = element('div', 'pg-status');
  status.setAttribute('role', 'status');
  const count = element('span', 'pg-count');
  const zoomTools = element('div', 'pg-zoom');
  zoomTools.setAttribute('role','group');
  zoomTools.setAttribute('aria-label','격자 확대 및 축소');
  const levels = [1, 2, 4, 8, 16, 32, 64];
  const compact = matchMedia('(max-width: 640px), (max-height: 540px) and (orientation: landscape), (pointer: coarse)');
  let level = 0, selected = 0, items = [], tiles = [], layout;
  let filters = new URLSearchParams(), request, detailedTiles, observedWidth;
  let atlas, atlasImage, atlasPromise, atlasUrl;
  const canvas = element('canvas', 'pg-atlas');
  canvas.setAttribute('aria-hidden', 'true');

  function hasSlot(item) {
    return atlas && Number.isInteger(item.slot) && item.slot >= 0 && item.slot < atlas.rows * atlas.columns;
  }
  function paintSlot(context, item, x, y, w, h) {
    const size = atlas.tileSize;
    context.drawImage(atlasImage, item.slot % atlas.columns * size, Math.floor(item.slot / atlas.columns) * size,
      size, size, x, y, w, h);
  }
  async function paintAtlas(current) {
    status.textContent = '사진을 불러오는 중…';
    viewport.setAttribute('aria-busy','true');
    try {
      if (!atlasPromise || atlasUrl !== atlas.url) {
        const img = new Image();
        atlasUrl = atlas.url;
        atlasPromise = new Promise((resolve, reject) => {
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = atlasUrl;
        });
      }
      const image = await atlasPromise;
      if (request !== current) return;
      if (image.naturalWidth !== atlas.columns * atlas.tileSize || image.naturalHeight !== atlas.rows * atlas.tileSize)
        throw new Error('Invalid mosaic atlas dimensions');
      atlasImage = image;
      // Keep the fit view sharp without allocating a desktop-sized bitmap on a phone.
      canvas.width = Math.min(2048, Math.max(320, Math.ceil(word.clientWidth * (window.devicePixelRatio || 1))));
      canvas.height = Math.round(canvas.width * layout.height / layout.width);
      const context = canvas.getContext('2d');
      const sx = canvas.width / layout.width, sy = canvas.height / layout.height;
      items.forEach((item, index) => {
        if (!hasSlot(item)) return;
        const cell = layout.cells[index];
        paintSlot(context, item, cell.x * sx, cell.y * sy, cell.w * sx, cell.h * sy);
      });
      word.classList.add('atlas-ready');
      status.textContent = '';
    } catch {
      if (request !== current) return;
      atlasPromise = atlasImage = null;
      status.replaceChildren('격자 미리보기를 불러오지 못했습니다. ',
        button('다시 시도', () => paintAtlas(current)));
    } finally {
      if (request === current) viewport.setAttribute('aria-busy','false');
    }
  }
  const less = button('−', () => changeZoom(level - 1));
  const more = button('+', () => changeZoom(level + 1));
  less.setAttribute('aria-label', '격자 축소');
  more.setAttribute('aria-label', '격자 확대');
  const fit = button('전체 보기', () => {
    if (level === 0 && compact.matches) {
      changeZoom(selectionLevel(), layout.cells[selected]);
    } else changeZoom(0);
  });
  const scaleLabel = element('output', 'pg-scale', '1×');
  scaleLabel.setAttribute('aria-label', '격자 배율');
  zoomTools.append(less, scaleLabel, more, fit);
  const footer = element('div', 'pg-footer');
  footer.append(count, zoomTools);
  footer.hidden = true;
  viewport.hidden = true;

  const preview = element('div', 'pg-hover');
  preview.setAttribute('aria-hidden', 'true');
  preview.hidden = true;
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  let previewTimer, previewRevision = 0;
  function hidePreview() {
    clearTimeout(previewTimer);
    previewRevision++;
    preview.hidden = true;
    preview.replaceChildren();
  }
  function photoUrl(item, kind) {
    return '/api/photos/' + encodeURIComponent(item.id) + '/' + kind;
  }
  function showPreview(tile, delay) {
    hidePreview();
    if (dialog.open || !tile) return;
    const revision = previewRevision;
    previewTimer = setTimeout(() => {
      if (!tile.isConnected || dialog.open) return;
      const item = items[Number(tile.dataset.index)];
      const img = element('img');
      img.alt = '';
      img.onload = () => {
        if (revision !== previewRevision || signal.aborted || dialog.open || !tile.isConnected) return;
        preview.replaceChildren(img);
        preview.hidden = false;
        const r = tile.getBoundingClientRect();
        const width = preview.offsetWidth, height = preview.offsetHeight;
        const left = r.left + r.width / 2 - width / 2;
        const top = r.top > height + 15 ? r.top - height - 8 : r.bottom + 8;
        preview.style.left = Math.max(8, Math.min(innerWidth - width - 8, left)) + 'px';
        preview.style.top = Math.max(8, Math.min(innerHeight - height - 8, top)) + 'px';
      };
      img.onerror = () => { if (!signal.aborted && revision === previewRevision) verifyMembership(); };
      img.src = photoUrl(item, 'thumb');
    }, delay);
  }

  const dialog = element('dialog', 'pg-dialog');
  dialog.setAttribute('aria-label', '사진 크게 보기');
  const closing = button('×', () => dialog.close());
  closing.setAttribute('aria-label', '닫기');
  closing.classList.add('pg-close');
  const media = element('div', 'pg-media');
  const problem = element('div', 'pg-photo-status');
  problem.setAttribute('role', 'status');
  const back = button('이전', () => showPhoto(selected - 1));
  const next = button('다음', () => showPhoto(selected + 1));
  back.setAttribute('aria-label', '이전 사진');
  next.setAttribute('aria-label', '다음 사진');
  back.classList.add('pg-prev');
  next.classList.add('pg-next');
  dialog.append(closing, media, back, next, problem);
  let swipeStart, photoRevision = 0;
  media.addEventListener('touchstart', e => {
    swipeStart = e.touches.length === 1 ? e.touches[0] : null;
  }, {passive:true});
  media.addEventListener('touchcancel', () => { swipeStart = null; });
  media.addEventListener('touchend', e => {
    if (swipeStart && !e.touches.length && (window.visualViewport?.scale ?? 1) === 1) {
      const dx = e.changedTouches[0].clientX - swipeStart.clientX;
      const dy = e.changedTouches[0].clientY - swipeStart.clientY;
      if (Math.abs(dx) > 55 && Math.abs(dx) > 1.5 * Math.abs(dy)) showPhoto(selected + (dx < 0 ? 1 : -1));
    }
    swipeStart = null;
  }, {passive:true});
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      showPhoto(selected + (e.key === 'ArrowRight' ? 1 : -1));
    }
  });
  dialog.addEventListener('close', () => {
    photoRevision++;
    media.replaceChildren();
    tiles[selected]?.focus({preventScroll:true});
    hidePreview();
  });
  function select(index) {
    if (tiles[selected]) tiles[selected].tabIndex = -1;
    selected = index;
    tiles[index].tabIndex = 0;
  }
  function showPhoto(index) {
    const item = items[index];
    if (!item) return;
    hidePreview();
    select(index);
    const img = element('img', 'pg-original');
    img.alt = item.title || 'TEGO 사진';
    problem.replaceChildren();
    const revision = ++photoRevision;
    // Only display an enlargement after the protected image request succeeds.
    // A previously drawn atlas or thumbnail cannot stand in for fresh access.
    const active = () => !signal.aborted && revision === photoRevision;
    const openView = () => {
      back.disabled = index === 0;
      next.disabled = index === items.length - 1;
      if (!dialog.open) dialog.showModal();
    };
    img.onload = () => {
      if (!active()) return;
      media.replaceChildren(img);
      openView();
    };
    img.onerror = async () => {
      if (!active() || !await verifyMembership() || !active()) return;
      media.replaceChildren();
      problem.replaceChildren('사진을 불러오지 못했습니다. ', button('다시 시도', () => showPhoto(selected)));
      openView();
    };
    img.fetchPriority = 'high';
    img.src = photoUrl(item, 'file');
  }
  function fitWidth() {
    return Math.min(viewport.clientWidth, viewport.clientHeight * layout.width / layout.height || viewport.clientWidth);
  }
  function selectionLevel() {
    const cell = layout.cells[selected];
    const side = fitWidth() / layout.width * Math.min(cell.w, cell.h);
    const index = levels.findIndex(zoom => side * zoom >= 44);
    return index < 0 ? levels.length - 1 : Math.max(1, index);
  }
  function maximumLevel() {
    return compact.matches ? Math.max(levels.indexOf(16), selectionLevel()) : levels.indexOf(16);
  }
  function updateSize() {
    if (!layout || viewport.hidden) return;
    const maximum = maximumLevel();
    level = Math.min(level, maximum);
    const width = fitWidth() * levels[level];
    word.style.width = width + 'px';
    scaleLabel.textContent = levels[level] + '×';
    less.disabled = level === 0;
    more.disabled = level === maximum;
    fit.disabled = level === 0 && !compact.matches;
    fit.textContent = level === 0 && compact.matches ? '사진 고르기' : '전체 보기';
    if (observedWidth !== width) {
      observedWidth = width;
      observeDetails(width);
    }
  }
  function showDetail(tile) {
    if (tile.dataset.detail) return;
    tile.dataset.detail = 'true';
    const item = items[Number(tile.dataset.index)];
    const img = element('img', 'pg-detail');
    img.alt = '';
    img.decoding = 'async';
    img.addEventListener('load', () => { if (tile.isConnected) tile.append(img); }, {once:true});
    img.addEventListener('error', () => { delete tile.dataset.detail; }, {once:true});
    img.src = photoUrl(item, 'thumb');
  }
  function observeDetails(width) {
    detailedTiles?.disconnect();
    if (!('IntersectionObserver' in window)) return;
    detailedTiles = new IntersectionObserver((entries, observer) => {
      if (observer !== detailedTiles) return;
      for (const hit of entries) {
        if (!hit.isIntersecting) continue;
        showDetail(hit.target);
        detailedTiles.unobserve(hit.target);
      }
    }, {root:viewport});
    const pixelsPerUnit = width / layout.width;
    for (const tile of tiles) {
      const index = Number(tile.dataset.index);
      const cell = layout.cells[index];
      const largeEnough = Math.min(cell.w, cell.h) * pixelsPerUnit >= 24;
      if (!tile.dataset.detail && (largeEnough || !(hasSlot(items[index]) || items[index].mini))) detailedTiles.observe(tile);
    }
  }
  function changeZoom(target, cell) {
    if (!layout) return;
    const v = viewport.getBoundingClientRect(), old = word.getBoundingClientRect();
    let anchorX = old.width ? (v.left + viewport.clientWidth / 2 - old.left) / old.width : .5;
    let anchorY = old.height ? (v.top + viewport.clientHeight / 2 - old.top) / old.height : .5;
    if (cell) {
      anchorX = (cell.x + cell.w / 2) / layout.width;
      anchorY = (cell.y + cell.h / 2) / layout.height;
    }
    level = Math.max(0, Math.min(maximumLevel(), target));
    hidePreview();
    viewport.classList.toggle('is-zoomed', level > 0);
    updateSize();
    viewport.scrollLeft = word.offsetWidth * anchorX - viewport.clientWidth / 2;
    viewport.scrollTop = word.offsetHeight * anchorY - viewport.clientHeight / 2;
  }
  function draw() {
    hidePreview();
    detailedTiles?.disconnect();
    observedWidth = undefined;
    atlasImage = null;
    word.classList.remove('atlas-ready');
    word.replaceChildren();
    tiles = [];
    selected = level = 0;
    viewport.classList.remove('is-zoomed');
    viewport.hidden = footer.hidden = !items.length;
    if (!items.length) { layout = null; return; }
    layout = layoutMosaic(items.length);
    word.style.aspectRatio = viewport.style.aspectRatio = layout.width + ' / ' + layout.height;
    const fragment = document.createDocumentFragment();
    if (items.length < 100) {
      const ns = 'http://www.w3.org/2000/svg';
      const guide = document.createElementNS(ns,'svg');
      const path = document.createElementNS(ns,'path');
      guide.setAttribute('viewBox','0 0 ' + layout.width + ' ' + layout.height);
      guide.setAttribute('aria-hidden','true');
      path.setAttribute('d',mosaicPath);
      path.setAttribute('fill-rule','evenodd');
      guide.append(path);
      fragment.append(guide);
    }
    if (atlas) fragment.append(canvas);
    layout.cells.forEach((cell, i) => {
      const item = items[i];
      const tile = element('button', 'pg-tile');
      tile.type = 'button';
      tile.tabIndex = i === 0 ? 0 : -1;
      tile.dataset.index = String(i);
      tile.setAttribute('aria-haspopup', 'dialog');
      tile.setAttribute('aria-label', (item.title || 'TEGO 사진') + ' 크게 보기');
      tile.style.left = cell.x / layout.width * 100 + '%';
      tile.style.top = cell.y / layout.height * 100 + '%';
      tile.style.width = cell.w / layout.width * 100 + '%';
      tile.style.height = cell.h / layout.height * 100 + '%';
      if (hasSlot(item)) tile.classList.add('pg-atlas-tile');
      else if (item.mini) tile.style.backgroundImage = 'url(' + item.mini + ')';
      else if (!('IntersectionObserver' in window)) tile.style.backgroundImage = 'url(' + photoUrl(item,'thumb') + ')';
      fragment.append(tile);
      tiles.push(tile);
    });
    word.append(fragment);
    count.textContent = '사진 ' + items.length.toLocaleString('ko-KR') + '장';
    changeZoom(0);
  }
  word.addEventListener('click', e => {
    const tile = e.target.closest('.pg-tile');
    if (tile) showPhoto(Number(tile.dataset.index));
  });
  word.addEventListener('pointerover', e => {
    if (finePointer.matches && e.pointerType !== 'touch') showPreview(e.target.closest('.pg-tile'), 120);
  });
  word.addEventListener('pointerout', hidePreview);
  word.addEventListener('focusin', e => {
    if (e.target.matches('.pg-tile:focus-visible')) {
      select(Number(e.target.dataset.index));
      showPreview(e.target, 100);
    }
  });
  word.addEventListener('focusout', hidePreview);
  word.addEventListener('keydown', e => {
    if (e.key === 'Escape') {hidePreview(); return;}
    if (!e.target.matches('.pg-tile')) return;
    const dir = {ArrowRight:1, ArrowLeft:-1};
    let index;
    if (e.key in dir) index = selected + dir[e.key];
    else if (e.key === 'Home') index = 0;
    else if (e.key === 'End') index = items.length - 1;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const here = layout.cells[selected], sign = e.key === 'ArrowDown' ? 1 : -1;
      let nearest = Infinity;
      layout.cells.forEach((cell, i) => {
        const dy = (cell.y + cell.h / 2 - here.y - here.h / 2) * sign;
        if (dy < here.h / 2) return;
        const dx = cell.x + cell.w / 2 - here.x - here.w / 2;
        const score = 4 * dx * dx + dy * dy;
        if (score < nearest) {nearest = score; index = i;}
      });
    } else return;
    e.preventDefault();
    if (tiles[index]) {select(index); tiles[index].focus();}
  });

  async function load() {
    request?.abort();
    const current = new AbortController();
    request = current;
    hidePreview();
    viewport.hidden = footer.hidden = true;
    viewport.setAttribute('aria-busy','true');
    status.textContent = '사진을 불러오는 중…';
    try {
      const query = new URLSearchParams([['format','atlas'], ...filters]);
      const response = await fetch('/api/photos/mosaic?' + query, {signal:current.signal, credentials:'same-origin', cache:'no-store'});
      if (request !== current) return;
      if (response.status === 401 || response.status === 403) {
        await verifyMembership();
      }
      if (!response.ok) throw new Error('Photo collection unavailable');
      const data = await response.json();
      if (request !== current) return;
      if (!Array.isArray(data.items)) throw new Error('Invalid photo collection');
      items = data.items;
      atlas = data.atlas;
      draw();
      status.textContent = items.length ? '' : filters.size ? '검색 결과가 없습니다.' : '등록된 사진이 없습니다.';
      if (atlas && items.some(hasSlot)) await paintAtlas(current);
    } catch (error) {
      if (request === current && error.name !== 'AbortError') {
        status.replaceChildren('사진을 불러오지 못했습니다. ',button('다시 시도', load));
      }
    } finally {
      if (request === current) viewport.setAttribute('aria-busy','false');
    }
  }
  if (root.hasAttribute('data-gallery-filters')) tools.append(createFilters(nextFilters => {filters = nextFilters; load();}));
  root.append(tools, viewport, status, footer, preview, dialog);
  const resize = 'ResizeObserver' in window ? new ResizeObserver(updateSize) : null;
  resize?.observe(viewport);
  compact.addEventListener('change', updateSize, {signal});
  addEventListener('resize', () => {hidePreview(); updateSize();}, {passive:true, signal});
  addEventListener('scroll', hidePreview, {passive:true, capture:true, signal});
  signal.addEventListener('abort', () => {
    request?.abort();
    request = null;
    resize?.disconnect();
    detailedTiles?.disconnect();
    detailedTiles = null;
    hidePreview();
    if (dialog.open) dialog.close();
    for (const node of [tools, viewport, status, footer, preview, dialog]) node.remove();
  }, {once:true});
  load();
}
document.querySelectorAll('[data-photo-gallery]').forEach(root => initGalleryAccess(root, mountMemberGallery));
