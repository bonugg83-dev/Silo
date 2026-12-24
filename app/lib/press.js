// 누르는 효과 "빛 번짐": 손가락이 닿은 곳에서 빛이 퍼지고, 떼면 사라진다. 색은 글자색 그대로라 흰 버튼에서는 어둡게 퍼진다.
// 실행은 원래대로 click이 하고, 여기서는 그림만 그린다(일이 움직임을 기다리지 않음).
const BUTTONS = '.pill, .icon, .review-bar, .wake-del, .tb, .seg button';
const ROWS = '.menu-row, .saved-go, .rv-row'; // 밀어서 넘기는 목록: 살짝 기다려 밀기가 아닐 때만
const GROW = 360;
const FADE = 220;
const EASE = 'cubic-bezier(.2, 0, 0, 1)';

let end = null; // 지금 누르고 있는 효과를 끝내는 함수

function spread(b, x, y) {
  const r = b.getBoundingClientRect();
  const layer = document.createElement('span');
  layer.className = 'rip';
  layer.setAttribute('aria-hidden', 'true');
  const dot = document.createElement('i');
  layer.append(dot);
  b.append(layer);
  const box = layer.getBoundingClientRect();
  const k = r.width / b.offsetWidth || 1; // 눌려서 줄어든 만큼 되돌려 계산
  const dx = (x - box.left) / k;
  const dy = (y - box.top) / k;
  const w = box.width / k;
  const h = box.height / k;
  const size = 2 * Math.hypot(Math.max(dx, w - dx), Math.max(dy, h - dy));
  Object.assign(dot.style, { width: `${size}px`, height: `${size}px`, left: `${dx - size / 2}px`, top: `${dy - size / 2}px` });
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches; // 움직임 줄이기: 퍼지지 않고 밝기만
  if (!calm) dot.animate([{ transform: 'scale(.1)' }, { transform: 'scale(1)' }], { duration: GROW, easing: EASE });
  const from = performance.now();
  return () => {
    // 톡 쳐도 퍼지는 것이 보이게, 거의 다 퍼진 뒤에 사라짐
    const delay = Math.max(0, GROW * 0.6 - (performance.now() - from));
    layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE, delay, fill: 'forwards' }).onfinish = () => layer.remove();
  };
}

export function pressEffect(root = document) {
  root.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    end?.();
    end = null;
    const b = e.target.closest?.(`${BUTTONS}, ${ROWS}`);
    if (!b || b.disabled || b.classList.contains('stopping')) return;
    const start = () => spread(b, e.clientX, e.clientY);
    if (!b.matches(ROWS)) { end = start(); return; }
    let stop = null;
    const wait = setTimeout(() => { stop = start(); }, 70);
    end = (tapped) => {
      clearTimeout(wait);
      (stop || (tapped && b.isConnected && start()))?.();
    };
  });
  const finish = (tapped) => { end?.(tapped); end = null; };
  root.addEventListener('pointerup', () => finish(true));
  root.addEventListener('pointercancel', () => finish(false));
}
