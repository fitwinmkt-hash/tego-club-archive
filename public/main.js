// Older shared links used sections of the home page.
const sectionPages = new Map([
  ['#honours', '/honours'],
  ['#collection', '/photos']
]);
function followSectionLink() {
  const path = sectionPages.get(window.location.hash);
  if (path) window.location.replace(path);
}
followSectionLink();
window.addEventListener('hashchange', followSectionLink);

const opening = document.querySelector('.opening');
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
let openingTimeout;
function dismissOpening() {
  if (!opening?.isConnected) return;
  clearTimeout(openingTimeout);
  opening.remove();
  schedule();
}

function startOpening() {
  if (!opening) return;
  if (window.location.hash || reduce.matches || window.scrollY > 15) return dismissOpening();
  if (getComputedStyle(opening).visibility === 'hidden') return dismissOpening();
  const image = opening.querySelector('img');
  opening.addEventListener('animationend', dismissOpening, {once:true});
  document.addEventListener('pointerdown', dismissOpening, {once:true, capture:true});
  document.addEventListener('keydown', dismissOpening, {once:true, capture:true});
  function playOpening() {
    clearTimeout(openingTimeout);
    opening.classList.remove('is-loading');
    openingTimeout = setTimeout(dismissOpening, 3350);
  }
  if (image.complete) return image.naturalWidth ? playOpening() : dismissOpening();
  opening.classList.add('is-loading');
  image.addEventListener('load', playOpening, {once:true});
  image.addEventListener('error', dismissOpening, {once:true});
  openingTimeout = setTimeout(dismissOpening, 3200);
}

const feature = document.querySelector('.featured');
const stage = feature.querySelector('.feature-stage');
const slides = [...stage.querySelectorAll('.feature-slide')];
const tabs = [...feature.querySelectorAll('[data-to]')];
const prev = document.querySelector('#prev-slide');
const next = document.querySelector('#next-slide');
const play = document.querySelector('#play-slides');
const announce = document.querySelector('#photo-announcement');
let active = 0, timer = 0, onScreen = true, focusWithin = false;
let playing = !reduce.matches;
function updatePlayButton() {
  play.classList.toggle('is-paused', !playing);
  play.setAttribute('aria-label', playing ? '자동 재생 일시정지' : '자동 재생 시작');
}
function schedule() {
  clearTimeout(timer);
  if (playing && !opening?.isConnected && !document.hidden && onScreen && !focusWithin)
    timer = window.setTimeout(() => show(active + 1), 6100);
}
function show(target, manual = false) {
  active = (target + slides.length) % slides.length;
  slides.forEach((slide, i) => {
    slide.classList.toggle('is-current', i === active);
    slide.classList.toggle('is-prev', i === (active + slides.length - 1) % slides.length);
    slide.classList.toggle('is-next', i === (active + 1) % slides.length);
    slide.setAttribute('aria-hidden', String(i !== active));
    tabs[i].setAttribute('aria-pressed', String(i === active));
  });
  if (manual) {
    playing = false;
    announce.textContent = slides[active].dataset.title;
  }
  updatePlayButton();
  schedule();
}
prev.addEventListener('click', () => show(active - 1, true));
next.addEventListener('click', () => show(active + 1, true));
tabs.forEach((button, i) => button.addEventListener('click', () => show(i, true)));
play.addEventListener('click', () => {
  playing = !playing;
  if (playing) focusWithin = false;
  updatePlayButton();
  schedule();
});
feature.addEventListener('keydown', event => {
  if (!['ArrowRight','ArrowLeft'].includes(event.key)) return;
  event.preventDefault();
  show(active + (event.key === 'ArrowRight' ? 1 : -1), true);
});
feature.addEventListener('focusin', () => { focusWithin = true; schedule(); });
feature.addEventListener('focusout', event => { if (!feature.contains(event.relatedTarget)) { focusWithin = false; schedule(); } });
let touchStart;
stage.addEventListener('touchstart', event => {
  const finger = event.touches[0];
  touchStart = event.touches.length === 1 ? [finger.clientX, finger.clientY] : undefined;
}, {passive:true});
stage.addEventListener('touchend', event => {
  if (!touchStart) return;
  const dx = event.changedTouches[0].clientX - touchStart[0], dy = event.changedTouches[0].clientY - touchStart[1];
  touchStart = undefined;
  if (Math.abs(dx) >= 45 && Math.abs(dx) > 1.4 * Math.abs(dy)) show(active + (dx < 0 ? 1 : -1), true);
}, {passive:true});
stage.addEventListener('touchcancel', () => { touchStart = undefined; }, {passive:true});
document.addEventListener('visibilitychange', schedule);
reduce.addEventListener('change', e => {
  if (e.matches) { playing = false; dismissOpening(); updatePlayButton(); schedule(); }
});
if ('IntersectionObserver' in window) new IntersectionObserver(entries => {
  onScreen = entries[0].isIntersecting;
  schedule();
}).observe(stage);
feature.querySelector('.feature-controls').hidden = false;
startOpening();
show(0);
requestAnimationFrame(() => requestAnimationFrame(() => stage.classList.add('ready')));
