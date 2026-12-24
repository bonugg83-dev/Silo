// 위아래로 돌리는 숫자 룰렛 (시각 고르기). 손가락으로 밀기, 마우스 휠, 보이는 숫자 누르기, 화살표 키.
// 끝없이 도는 것처럼: 같은 숫자를 다섯 벌 두고, 멈출 때마다 가운데 벌로 몰래 옮긴다.
const COPIES = 5;

/** el 안에 0~count-1 룰렛을 만든다. onChange(값)은 가운데 숫자가 바뀔 때. @returns {{value, set}} */
export function makeWheel(el, count, onChange = () => {}) {
  let value = 0;
  let timer = 0;
  let touching = false;
  el.textContent = '';
  for (let i = 0; i < count * COPIES; i++) {
    const s = document.createElement('span');
    s.textContent = String(i % count).padStart(2, '0');
    s.setAttribute('aria-hidden', 'true');
    s.addEventListener('click', () => go(i, true));
    el.append(s);
  }
  const step = () => el.firstElementChild.offsetHeight || 1;
  const at = () => Math.round(el.scrollTop / step());
  const go = (i, smooth) => el.scrollTo({ top: i * step(), behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' });
  function mark(i) {
    el.querySelector('.on')?.classList.remove('on');
    el.children[i]?.classList.add('on');
    value = ((i % count) + count) % count;
    el.setAttribute('aria-valuenow', String(value));
    onChange(value);
  }
  const mid = () => value + count * Math.floor(COPIES / 2);
  // 손가락으로 잡고 있거나 막 다시 움직이기 시작했으면 옮기지 않음 (잡은 숫자가 튀지 않게)
  const center = () => { if (!touching && at() % count === value && at() !== mid()) go(mid(), false); };
  const later = () => { clearTimeout(timer); timer = setTimeout(center, 160); };
  el.addEventListener('touchstart', () => { touching = true; }, { passive: true });
  for (const e of ['touchend', 'touchcancel']) el.addEventListener(e, (ev) => { touching = ev.touches.length > 0; later(); });
  el.addEventListener('scroll', () => {
    mark(at());
    later();
  }, { passive: true });
  el.addEventListener('keydown', (e) => {
    const d = { ArrowUp: -1, ArrowDown: 1, PageUp: -5, PageDown: 5 }[e.key];
    if (!d) return;
    e.preventDefault();
    go(at() + d, false);
  });
  el.setAttribute('role', 'spinbutton');
  el.setAttribute('aria-valuemin', '0');
  el.setAttribute('aria-valuemax', String(count - 1));
  el.tabIndex = 0;
  return {
    get value() { return value; },
    /** 창이 보이는 상태에서 불러야 함 (숫자 높이를 재므로) */
    set(v) { touching = false; mark(v); go(mid(), false); mark(mid()); },
  };
}
