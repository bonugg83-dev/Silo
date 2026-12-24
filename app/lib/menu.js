// 앱 모양의 고르기 창: 운영체제가 그리는 <select> 목록 대신 쓴다.
// 값은 원래 <select>가 그대로 가지고 있고(보이지 않게 남겨 둠), 고르면 거기에 change를 보낸다.
// 움직임: 버튼에서 아래로 펼쳐짐 → 줄이 차례로 나타남 → 고르면 밝은 판이 그 줄로 미끄러짐 → 닫히면서 버튼 글자가 바뀜

const CHEVRON = '<svg class="pick-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6l5 5 5-5"/></svg>';
export const CHECK = '<svg class="check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.5 3.5L13 5"/></svg>';
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const el = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

/** "Claude Opus 5.6 · 권장" → {name, note}, "없음 (1순위만 씀)"도 */
export function splitLabel(label) {
  const m = /^(.*?)(?: · (.+)| \((.+)\))$/.exec(String(label));
  return m ? { name: m[1], note: m[2] || m[3] } : { name: String(label), note: '' };
}

/** <select>를 앱 모양 버튼으로 바꿈. 옵션이나 잠금이 바뀌면 버튼도 따라 바뀐다. */
export function pickMenu(select) {
  const wrap = el('span', 'pick');
  const btn = el('button', 'pick-btn');
  btn.type = 'button';
  btn.id = `${select.id}Btn`;
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  const text = el('span', 'pick-t');
  btn.append(text);
  btn.insertAdjacentHTML('beforeend', CHEVRON);
  select.before(wrap);
  wrap.append(select, btn);
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  select.addEventListener('focus', () => btn.focus()); // 이름(label)을 누르면 버튼으로
  const title = document.querySelector(`label[for="${select.id}"]`)?.textContent.trim() || select.closest('label')?.firstChild?.textContent.trim() || '';

  let shown = null;
  function refresh() {
    const { name } = splitLabel(select.selectedOptions[0]?.textContent || '');
    btn.disabled = select.disabled;
    btn.setAttribute('aria-label', `${title} ${name}`.trim());
    if (name === shown) return;
    // 창이 열려 있다 닫히면서 바뀔 때만 글자가 위로 넘어감
    if (shown !== null && btn.offsetParent && !calm()) {
      const fresh = el('span', 'pick-new', name);
      text.replaceChildren(el('span', 'pick-old', shown), fresh);
      // 다 움직이면 글자만 남김: 두면 설정을 다시 열 때마다 옛 이름에서 바뀌는 움직임이 또 나옴 (pickIn .36초)
      setTimeout(() => { if (fresh.isConnected) text.textContent = name; }, 400);
    } else text.textContent = name;
    shown = name;
  }
  new MutationObserver(refresh).observe(select, { childList: true, attributes: true, attributeFilter: ['disabled'] });
  select.addEventListener('change', refresh);
  btn.addEventListener('click', () => openMenu(select, btn, title));
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openMenu(select, btn, title); }
  });
  refresh();
}

let closeOpen = null;
function openMenu(select, btn, title) {
  closeOpen?.();
  // 뒤판이 바깥 누르기를 받아서, 메뉴만 닫히고 뒤에 있는 설정 창은 그대로
  const back = el('div', 'menu-back');
  const menu = el('div', 'menu');
  const list = el('div', 'menu-list scroll');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', title);
  const glow = el('span', 'menu-on');
  list.append(glow);
  const rows = [...select.options].map((o, i) => {
    const { name, note: about } = splitLabel(o.textContent);
    const note = o.dataset.note || about;
    const row = el('button', 'menu-row');
    row.type = 'button';
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(o.selected));
    row.dataset.value = o.value;
    row.style.setProperty('--i', i);
    const t = el('span', 'menu-t');
    t.append(el('span', 'menu-name', name));
    if (note) t.append(el('span', 'menu-note', note));
    row.append(t);
    row.insertAdjacentHTML('beforeend', CHECK);
    row.addEventListener('click', () => choose(i));
    list.append(row);
    return row;
  });
  menu.append(list);
  document.body.append(back, menu);

  // 버튼 오른쪽 끝에 맞춤. 아래 자리가 모자라면 위로 펼침
  const r = btn.getBoundingClientRect();
  const h = menu.offsetHeight;
  const up = r.bottom + 4 + h > innerHeight - 8 && r.top > innerHeight - r.bottom;
  menu.classList.toggle('up', up);
  menu.style.left = `${Math.max(8, Math.min(r.right, innerWidth - 8) - menu.offsetWidth)}px`;
  menu.style.top = `${Math.max(8, up ? r.top - 4 - h : Math.min(r.bottom + 4, innerHeight - 8 - h))}px`;

  const moveGlow = (row) => {
    glow.style.transform = `translateY(${row.offsetTop}px)`;
    glow.style.height = `${row.offsetHeight}px`;
  };
  const now = Math.max(0, select.selectedIndex);
  if (rows[now]) moveGlow(rows[now]);
  void menu.offsetHeight; // 시작 모양을 먼저 그려야 움직임이 보임
  menu.classList.add('open');
  btn.setAttribute('aria-expanded', 'true');
  rows[now]?.focus({ preventScroll: true });
  rows[now]?.scrollIntoView({ block: 'nearest' });

  let busy = false;
  function close() {
    if (closeOpen !== close) return;
    closeOpen = null;
    removeEventListener('resize', close);
    btn.setAttribute('aria-expanded', 'false');
    back.remove();
    if (menu.contains(document.activeElement)) btn.focus({ preventScroll: true });
    menu.classList.remove('open');
    menu.classList.add('closing');
    setTimeout(() => menu.remove(), calm() ? 0 : 160);
  }
  function choose(i) {
    if (busy) return;
    if (i === select.selectedIndex) { close(); return; }
    busy = true;
    rows.forEach((x, j) => x.setAttribute('aria-selected', String(j === i)));
    moveGlow(rows[i]);
    setTimeout(() => {
      if (closeOpen !== close) return;
      select.selectedIndex = i;
      close();
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }, calm() ? 0 : 260);
  }
  closeOpen = close;
  back.addEventListener('click', close);
  addEventListener('resize', close);
  menu.addEventListener('keydown', (e) => {
    const at = rows.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); rows[Math.max(0, Math.min(rows.length - 1, to))].focus(); return; }
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); close(); } // 설정 창까지 닫히지 않게
  });
}
