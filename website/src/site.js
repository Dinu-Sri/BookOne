// Every page reads fully without this file. It only adds the working pieces.
document.documentElement.classList.add('js');
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const money = (n) => n.toLocaleString('en-US');
const out = (el, name, text) => { $(`[data-out="${name}"]`, el).textContent = text; };

{ // Phone menu
  const button = $('.menu');
  const nav = $('#nav');
  const set = (open) => { nav.classList.toggle('open', open); button.setAttribute('aria-expanded', open); };
  button.addEventListener('click', () => set(!nav.classList.contains('open')));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && nav.classList.contains('open')) { set(false); button.focus(); } });
}

// Motion: one switch for the whole page, besides the device's own setting.
let calm = still;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const watch = (el, fn) => new IntersectionObserver((seen) => fn(seen.at(-1).isIntersecting), { threshold: 0.35 }).observe(el);
for (const button of $$('[data-calm]')) {
  button.hidden = still;
  button.addEventListener('click', () => {
    calm = !calm;
    document.documentElement.classList.toggle('calm', calm);
    $$('[data-calm]').forEach((b) => { b.textContent = calm ? 'Play motion' : 'Pause motion'; });
  });
}

const desk = $('[data-desk]');
if (desk) { // Approve or decline what the AI prepared
  const list = $('.asks', desk);
  const ledger = $('[data-ledger]', desk);
  const count = $('[data-count]', desk);
  const hand = $('.hand', desk);
  const firstAsks = $$('.ask', desk).map((x) => x.cloneNode(true));
  const firstLedger = ledger.innerHTML;
  let yes = 0;
  let busy = false;

  const settle = (focus) => {
    const left = $$('.ask', list);
    // Only the card on top can be used.
    left.forEach((x, i) => { x.inert = i > 0; });
    count.textContent = left.length ? `${left.length} suggestion${left.length > 1 ? 's' : ''}` : 'Nothing waiting';
    list.hidden = !left.length;
    $('.empty', desk).hidden = !!left.length;
    if (!left.length) {
      $('[data-summary]', desk).textContent = yes === 3 ? 'All three are in your books because you said yes.'
        : yes ? `${yes} of 3 went into your books. The rest changed nothing.` : 'You said no to all three, so nothing changed.';
    }
    if (focus) $(left.length ? '.yes' : '.again', left[0] ?? desk).focus({ preventScroll: true });
  };

  const decide = async (button, focus) => {
    if (!button || busy) return;
    busy = true;
    const ask = button.closest('.ask');
    const agreed = button.classList.contains('yes');
    ask.classList.add(agreed ? 'go-yes' : 'go-no');
    await wait(still ? 0 : 280);
    ask.remove();
    if (agreed) {
      yes += 1;
      $('.slot', ledger)?.remove();
      const row = ledger.firstElementChild.cloneNode(true);
      row.className = 'new';
      $('span', row).textContent = `${ask.dataset.title}: ${ask.dataset.done}`;
      $('b', row).textContent = ask.dataset.amount;
      ledger.prepend(row);
      while (ledger.children.length > 4) ledger.lastElementChild.remove();
    }
    busy = false;
    settle(focus);
  };
  const restart = (focus) => {
    yes = 0;
    list.replaceChildren(...firstAsks.map((x) => x.cloneNode(true)));
    ledger.innerHTML = firstLedger;
    settle(focus);
  };

  // Until the visitor takes over, a pointer marked "You" shows how it works.
  let demo = !still;
  let seen = false;
  const live = [count, ledger];
  const takeOver = () => {
    if (!demo) return;
    demo = false;
    hand.classList.remove('on');
    $$('.press', desk).forEach((b) => b.classList.remove('press'));
    live.forEach((el) => el.setAttribute('aria-live', 'polite'));
    $('[data-hint]', desk).textContent = 'Your turn. Sample figures.';
  };
  const ready = async (ms) => { // waits, and does not count time while paused or out of sight
    for (let t = 0; t < ms && demo; t += 100) {
      await wait(100);
      while (demo && (calm || !seen || document.hidden)) await wait(200);
    }
    return demo;
  };
  const play = async () => {
    live.forEach((el) => el.removeAttribute('aria-live')); // a screen reader need not hear the demo
    $('[data-hint]', desk).textContent = 'Playing. Press a button to take over.';
    const steps = ['.yes', '.yes', '.no'];
    while (demo) {
      for (const step of steps) {
        if (!await ready(2300)) return;
        const button = $(`.ask ${step}`, list);
        const at = button.getBoundingClientRect();
        const home = desk.getBoundingClientRect();
        if (!hand.classList.contains('on')) { hand.style.transform = `translate(${home.width * 0.7}px, ${home.height * 0.8}px)`; void hand.getBoundingClientRect(); }
        hand.classList.add('on');
        hand.style.transform = `translate(${at.left - home.left + at.width * 0.62}px, ${at.top - home.top + at.height * 0.5}px)`;
        if (!await ready(1100)) return;
        button.classList.add('press');
        if (!await ready(200)) return;
        await decide(button, false);
      }
      hand.classList.remove('on');
      if (!await ready(3600)) return;
      restart(false);
    }
  };

  desk.addEventListener('pointerdown', (e) => { if (!e.target.closest('[data-calm]')) takeOver(); });
  desk.addEventListener('focusin', (e) => { if (!e.target.closest('[data-calm]')) takeOver(); });
  list.addEventListener('click', (e) => decide(e.target.closest('button'), true));
  $('.again', desk).addEventListener('click', () => restart(true));
  settle(false);
  if (demo) { watch(desk, (on) => { seen = on; }); play(); }
}

// Orbit, the assistant's mascot: a bead with a face and three beads circling it. A smaller sibling of the app's ai-mark.tsx.
const stage = $('[data-orbit]');
if (stage) {
  const svg = $('.mascot', stage);
  const mood = $('[data-mood]', stage);
  const draw = (tag, attrs, parent = svg) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return parent.appendChild(e);
  };
  const put = (e, attrs) => { for (const k in attrs) e.setAttribute(k, attrs[k]); };
  const ring = draw('circle', { cx: 48, cy: 48, r: 33, fill: 'none', stroke: '#afa9ec', 'stroke-width': 2 });
  const sparks = Array.from({ length: 12 }, (_, i) => draw('circle', { r: 2, fill: ['#ffbd2e', '#7fd4ff', '#fff'][i % 3], opacity: 0 }));
  const trail = Array.from({ length: 12 }, () => draw('circle', { fill: '#a99cff', opacity: 0 }));
  const body = draw('g', {});
  draw('circle', { cx: 48, cy: 48, r: 19, fill: '#6a5fd6' }, body);
  draw('ellipse', { cx: 41, cy: 38, rx: 6, ry: 4, fill: '#fff', opacity: 0.45, transform: 'rotate(-30 41 38)' }, body);
  const eyes = [42.5, 53.5].map((cx) => draw('ellipse', { cx, cy: 46, rx: 2.5, ry: 3.8, fill: '#fff' }, body));
  const mouth = draw('path', { fill: 'none', stroke: '#fff', 'stroke-width': 2, 'stroke-linecap': 'round' }, body);
  const beads = ['#a99cff', '#ffbd2e', '#7fd4ff'].map((fill) => draw('circle', { fill }));

  let state = 'idle';
  let since = 0;
  let turn = 0;
  const speed = { idle: 0.7, think: 4.2, read: 2.2, write: 5, happy: 3 };
  const paint = (t) => {
    const ts = t - since;
    const hop = state === 'happy' && ts < 1.4 ? -7 * Math.abs(Math.sin(ts * 6.5)) : -1.5 * Math.sin(t * 2);
    const look = { think: [0, -3], read: [3 * Math.sin(ts * 4), 1], write: [2.5, 2] }[state] ?? [0, 0];
    const blink = t % 3.4 < 0.13 ? 0.4 : 3.8;
    body.setAttribute('transform', `translate(0 ${hop})`);
    eyes.forEach((e, i) => put(e, { cx: [42.5, 53.5][i] + look[0], cy: 46 + look[1], ry: state === 'happy' ? Math.min(blink, 3) : blink }));
    mouth.setAttribute('d', state === 'think' ? 'M45.500 55.500h5' : state === 'happy' ? 'M41 52.500q7 8 14 0' : 'M43.500 53.500q4.500 4 9 0');
    beads.forEach((b, i) => {
      const a = turn + i * (state === 'think' ? 1.2 + 0.5 * Math.sin(ts * 2.1) : 2.0944);
      const r = i === 1 ? 6.5 : 5.2;
      put(b, { cx: 48 + 33 * Math.cos(a), cy: 48 + 33 * Math.sin(a), r: state === 'read' ? r * (1 + 0.25 * Math.sin(ts * 7 - i * 2)) : r });
      for (let k = 0; k < 4; k += 1) {
        const back = a - (k + 1) * 0.13;
        put(trail[i * 4 + k], { cx: 48 + 33 * Math.cos(back), cy: 48 + 33 * Math.sin(back), r: r * (0.8 - k * 0.15), opacity: state === 'think' || state === 'write' ? 0.4 - k * 0.09 : 0 });
      }
    });
    ring.setAttribute('stroke-dasharray', state === 'write' ? '5 7' : 'none');
    sparks.forEach((s, i) => {
      const go = state === 'happy' ? ts / 1.1 : 1;
      const d = 24 + 38 * (1 - (1 - Math.min(go, 1)) ** 3);
      put(s, { cx: 48 + d * Math.cos(i * 0.5236), cy: 48 + d * Math.sin(i * 0.5236), opacity: Math.max(0, 1 - go) });
    });
  };

  let clock = 0;
  let last = 0;
  let shown = false;
  const loop = (now) => {
    if (!shown) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!calm) { clock += dt; turn += dt * speed[state]; paint(clock); }
    requestAnimationFrame(loop);
  };
  const say = (next, text) => { state = next; since = clock; mood.textContent = text; };
  let run = 0;
  stage.addEventListener('tab', async () => {
    run += 1;
    const mine = run;
    if (still || calm) { say('idle', 'Here is what I found'); paint(clock); return; }
    for (const [next, text, ms] of [['think', 'Thinking…', 900], ['read', 'Reading your books…', 1000], ['write', 'Writing…', 2100], ['happy', 'Here is what I found', 2600]]) {
      say(next, text);
      await wait(ms);
      if (run !== mine) return;
    }
    say('idle', 'Here is what I found');
  });
  paint(0);
  if (!still) watch(stage, (on) => { if (on && !shown) { shown = true; last = performance.now(); requestAnimationFrame(loop); } else shown = on; });
}

for (const tabs of $$('[data-tabs]')) {
  const buttons = $$('[role=tab]', tabs);
  const show = (i, focus) => buttons.forEach((b, n) => {
    const on = n === i;
    b.setAttribute('aria-selected', on);
    b.tabIndex = on ? 0 : -1;
    document.getElementById(b.getAttribute('aria-controls')).hidden = !on;
    if (on && focus) b.focus();
    if (on) tabs.dispatchEvent(new CustomEvent('tab', { detail: i }));
    if (on) b.parentElement.scrollLeft = b.offsetLeft - b.parentElement.offsetLeft - 40;
  });
  tabs.classList.add('on');
  // The bar under the open tab fills, then the next one opens, until the visitor chooses.
  if (!still) {
    tabs.classList.add('auto');
    let first = true;
    watch(tabs, (on) => {
      tabs.classList.toggle('seen', on);
      if (!on || !first) return;
      first = false; // start from the beginning when it first comes into view
      const open = $('[role=tabpanel]:not([hidden])', tabs);
      open.hidden = true;
      void open.offsetWidth;
      show(buttons.findIndex((b) => b.getAttribute('aria-controls') === open.id));
    });
    tabs.addEventListener('animationend', (e) => {
      if (e.animationName === 'fill' && tabs.classList.contains('auto')) show((buttons.indexOf(e.target) + 1) % buttons.length);
    });
  }
  for (const event of ['pointerdown', 'focusin']) tabs.addEventListener(event, () => tabs.classList.remove('auto'));
  buttons.forEach((b, i) => {
    b.addEventListener('click', () => show(i));
    b.addEventListener('keydown', (e) => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: buttons.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      show((to + buttons.length) % buttons.length, true);
    });
  });
  show(0);
}

for (const form of $$('[data-wht]')) {
  const read = (id) => Number($(id, form).value.replace(/[^\d.]/g, '')) || 0;
  const work = () => {
    const now = read('#wht-now');
    const month = now + read('#wht-before');
    const due = month > 100000 ? month * 0.05 : 0;
    const tax = Math.min(Math.round(due * 100) / 100, now); // never more than the payment itself
    out(form, 'tax', `LKR ${money(tax)}`);
    out(form, 'pay', `LKR ${money(now - tax)}`);
    out(form, 'why', due
      ? `The month comes to LKR ${money(month)}, above LKR 100,000, so 5 % is due on all of it.${tax < due ? ' This payment is too small to cover it all.' : ''}`
      : `The month comes to LKR ${money(month)}, not above LKR 100,000, so nothing is kept.`);
  };
  form.addEventListener('input', work);
  form.addEventListener('submit', (e) => e.preventDefault());
  work();
}

const calc = $('[data-calc]');
if (calc) {
  const prices = JSON.parse(calc.dataset.prices);
  const count = (id) => Math.min(20, Math.max(1, Math.floor(Number($(id, calc).value)) || 1));
  const work = () => {
    const term = calc.elements.term.value;
    const p = prices[term];
    const people = Number($('#c-people', calc).value);
    const companies = count('#c-companies') - 1;
    // Each licence and each extra company is one company; the licence brings one website.
    const sites = count('#c-sites') - 1;
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    out(calc, 'people', people === 200 ? '200 or more' : people);
    out(calc, 'peopleText', people === 200 ? '200 or more people' : plural(people, 'person', 'people'));
    out(calc, 'licence', money(p.licence));
    out(calc, 'companyText', companies ? plural(companies, 'extra company', 'extra companies') : 'Extra companies');
    out(calc, 'company', money(companies * p.company));
    out(calc, 'siteText', sites ? plural(sites, 'extra website', 'extra websites') : 'First website');
    out(calc, 'website', money(sites * p.website));
    out(calc, 'total', money(p.licence + companies * p.company + sites * p.website));
    out(calc, 'term', term === 'year' ? 'a year' : 'a month');
  };
  calc.addEventListener('input', work);
  calc.addEventListener('submit', (e) => e.preventDefault());
  work();
}

const cheque = $('[data-cheque]');
if (cheque) {
  const stamp = $('[data-stamp]', cheque);
  const states = [['In the register', ''], ['Ready for the bank', ''], ['Deposited', 'ok'], ['Returned', 'bad']];
  const buttons = $$('button', cheque);
  const show = (i) => {
    buttons.forEach((x, n) => x.setAttribute('aria-pressed', n === i));
    stamp.className = `slip-stamp ${states[i][1]}`;
    stamp.textContent = states[i][0];
    void stamp.offsetWidth; // restart the stamp
    stamp.classList.add('pop');
  };
  let mine = still;
  buttons.forEach((b, i) => b.addEventListener('click', () => { mine = true; show(i); }));
  // Plays through once when first seen.
  let started = false;
  watch(cheque, async (on) => {
    if (!on || started) return;
    started = true;
    for (let i = 1; i < 4; i += 1) {
      await wait(2200);
      if (mine || calm) return;
      show(i);
    }
  });
}

const letter = $('[data-letter]');
if (letter) letter.addEventListener('submit', (e) => {
  e.preventDefault();
  const v = (id) => $(id, letter).value.trim();
  const body = [v('#l-text'), '', v('#l-name'), v('#l-business')].join('\n').trim();
  location.href = `mailto:${letter.dataset.to}?subject=${encodeURIComponent(v('#l-topic'))}&body=${encodeURIComponent(body)}`;
});
