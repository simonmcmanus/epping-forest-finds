/*
 * The level coins on /contribute: each shimmers, tells you its level and target, and answers a tap with
 * its own moment. Progressive enhancement: without this file the coins are plain pictures and the targets
 * are the text on the cards, which is also where names and targets are read from here.
 */
(() => {
  const fan = document.querySelector('.coin-fan');
  const say = document.querySelector('.coin-say');
  const cards = [...document.querySelectorAll('.rank-card')];
  if (!fan || !say || !cards.length) return;
  // Browsers that do not know the scripting media query show the line from here instead.
  say.classList.add('is-live');

  const FLAVOUR = {
    seedling: 'A shoot pushes up.', sapling: 'The wind catches it.', woodward: 'Count the rings.',
    warden: 'A lantern in the dusk.', verderer: 'The court has ruled.', conservator: 'Butterflies come back.',
    'master-of-the-forest': 'The whole forest answers.',
  };
  const slug = (img) => img.getAttribute('src').split('/').pop().replace(/\.\w+$/, '');
  const levels = cards.map((card) => ({
    card,
    id: slug(card.querySelector('.rank-coin')),
    name: card.querySelector('h3').textContent,
    min: parseInt(card.querySelector('.rank-points').textContent, 10),
  }));
  levels.forEach((level, i) => {
    level.step = i ? `${level.min - levels[i - 1].min} more than ${levels[i - 1].name}` : 'Everyone starts here';
  });

  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const EASE = 'cubic-bezier(.2,.7,.2,1)';

  // Swap a coin picture for a button holding it, with the shimmer laid over it.
  function enhance(img, i) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'coin-btn';
    button.setAttribute('aria-label', `${levels[i].name}, ${levels[i].min} coins`);
    button.style.setProperty('--coin-art', `url("${img.src}")`);
    button.style.setProperty('--coin-delay', `${i * 0.22}s`);
    button.innerHTML = '<span class="coin-body"><span class="coin-gleam"></span></span><span class="coin-twinkle"></span>';
    img.replaceWith(button);
    button.firstChild.prepend(img);
    button.addEventListener('click', () => play(i, button));
  }

  [...fan.querySelectorAll('img')].forEach((img) => {
    const i = levels.findIndex((level) => level.id === slug(img));
    if (i >= 0) enhance(img, i);
  });
  fan.setAttribute('role', 'group');
  fan.setAttribute('aria-label', 'Level coins');
  levels.forEach((level, i) => {
    enhance(level.card.querySelector('.rank-coin'), i);
    const step = document.createElement('span');
    step.className = 'rank-step';
    step.textContent = level.step;
    level.card.append(step);
  });

  function tell(i) {
    const level = levels[i];
    const inner = document.createElement('span');
    inner.innerHTML = '<b></b><span></span><em></em>';
    const [name, target, flavour] = inner.children;
    name.textContent = level.name;
    target.textContent = `${level.min} coins · ${level.step}`;
    flavour.textContent = FLAVOUR[level.id] || '';
    say.replaceChildren(inner);
    levels.forEach((other) => other.card.classList.toggle('is-picked', other === level));
    if (!still()) inner.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: EASE });
  }

  // ---- the effects layer: one moment at a time, nothing left behind ----
  let layer = null;
  let coinMoves = [];
  let slam = 0;
  function clear() {
    clearTimeout(slam);
    if (layer) layer.replaceChildren();
    coinMoves.forEach((move) => move.cancel());
    coinMoves = [];
  }
  const at = (x, y, extra = '') => `translate(${x}px,${y}px) translate(-50%,-50%) ${extra}`;
  function el(style, html = '') {
    const node = document.createElement('div');
    node.style.cssText = style;
    node.innerHTML = html;
    layer.append(node);
    return node;
  }
  function run(node, frames, options) {
    node.animate(frames, { fill: 'both', ...options }).onfinish = () => node.remove();
  }
  const move = (element, frames, options) => { coinMoves.push(element.animate(frames, options)); };
  const body = (button, frames, options) => move(button.firstChild, frames, options);
  const svg = (w, h, shapes) => `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${shapes}</svg>`;
  const leaf = (colour, size) => el(`width:${size}px;height:${size * 0.6}px;background:${colour};border-radius:100% 0 100% 0`);
  const ring = (x, y, colour, delay, scale, width) => run(el(`width:60px;height:60px;border-radius:50%;border:${width}px solid ${colour};opacity:0`), [{ transform: at(x, y, 'scale(.6)'), opacity: 0 }, { offset: 0.15, opacity: 0.95 }, { transform: at(x, y, `scale(${scale})`), opacity: 0 }], { duration: 900, delay, easing: EASE });
  const art = (button) => button.style.getPropertyValue('--coin-art');

  const MOMENTS = {
    // A stem grows out of the coin and two leaves unfurl
    seedling(b, x, y, s) {
      body(b, [{ transform: 'none' }, { transform: 'scale(1.12,.86)' }, { transform: 'scale(.95,1.08)' }, { transform: 'none' }], { duration: 500 });
      const sprout = el('transform-origin:50% 100%', svg(70, 80, '<path d="M35 80 C35 55 33 40 36 24" stroke="#4c8a3f" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M36 30 C20 30 10 20 8 6 C26 4 36 14 36 30Z" fill="#6fae4e"/><path d="M36 28 C40 12 50 6 64 8 C64 24 52 32 36 28Z" fill="#88c35c"/>'));
      const base = y - s / 2 - 34;
      run(sprout, [{ transform: at(x, base + 36, 'scale(.1,0)'), opacity: 1 }, { offset: 0.25, transform: at(x, base - 3, 'scale(.8,1.15)') }, { offset: 0.35, transform: at(x, base, 'scale(1)') }, { offset: 0.55, transform: at(x, base, 'scale(1) rotate(6deg)') }, { offset: 0.75, transform: at(x, base, 'scale(1) rotate(-4deg)'), opacity: 1 }, { transform: at(x, base, 'scale(1)'), opacity: 0 }], { duration: 1700, easing: 'ease-out' });
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI * (i / 9);
        const soil = el('width:6px;height:6px;border-radius:50%;background:#9c6b34');
        run(soil, [{ transform: at(x, y + s / 2 - 6), opacity: 1 }, { offset: 0.5, transform: at(x + Math.cos(a) * 44, y + s / 2 - 6 + Math.sin(a) * 30) }, { transform: at(x + Math.cos(a) * 56, y + s / 2 + 16), opacity: 0 }], { duration: 700, easing: 'ease-out' });
      }
    },
    // Sways in a gust and sheds leaves
    sapling(b, x, y) {
      body(b, [{ transform: 'none' }, { transform: 'rotate(24deg)' }, { transform: 'rotate(-18deg)' }, { transform: 'rotate(12deg)' }, { transform: 'rotate(-7deg)' }, { transform: 'none' }], { duration: 1300, easing: 'ease-in-out' });
      for (let i = 0; i < 6; i++) run(el(`width:${60 + i * 8}px;height:2px;border-radius:2px;background:linear-gradient(90deg,transparent,rgba(170,210,170,.9),transparent)`), [{ transform: at(x - 170, y - 40 + i * 16), opacity: 0 }, { offset: 0.4, opacity: 1 }, { transform: at(x + 190, y - 50 + i * 18), opacity: 0 }], { duration: 600, delay: i * 70, easing: 'ease-in-out' });
      for (let i = 0; i < 16; i++) {
        const dx = 40 + (i * 29) % 140;
        run(leaf(['#6fae4e', '#2e6b44', '#c9a93a'][i % 3], 12 + (i % 3) * 4), [{ transform: at(x, y - 10, 'scale(.3)'), opacity: 0 }, { offset: 0.1, opacity: 1 }, { offset: 0.5, transform: at(x + dx * 0.7, y - 46 + (i * 13) % 40, `rotate(${i * 80}deg)`) }, { transform: at(x + dx, y + 80 + (i * 11) % 60, `rotate(${i * 190}deg)`), opacity: 0 }], { duration: 1500, delay: i * 40, easing: 'ease-out' });
      }
    },
    // Flips flat like a felled slice; growth rings spread
    woodward(b, x, y) {
      body(b, [{ transform: 'none' }, { transform: 'translateY(-30px) rotateX(360deg)' }, { transform: 'scale(1.15,.8)' }, { transform: 'none' }], { duration: 800, easing: 'ease-in-out' });
      for (let i = 0; i < 6; i++) {
        const growth = el(`width:60px;height:58px;border-radius:46% 54% 50% 50%/53% 47% 53% 47%;border:${i % 2 ? 2 : 4}px solid ${i % 2 ? '#d8b36a' : '#9c6b34'};opacity:0`);
        run(growth, [{ transform: at(x, y, `scale(.5) rotate(${i * 30}deg)`), opacity: 0 }, { offset: 0.2, opacity: 0.95 }, { offset: 0.7, opacity: 0.8 }, { transform: at(x, y, `scale(${1.5 + i * 0.55}) rotate(${i * 30 + 25}deg)`), opacity: 0 }], { duration: 1500, delay: 380 + i * 110, easing: EASE });
      }
    },
    // Dusk falls, the coin glows like a lantern, fireflies rise
    warden(b, x, y) {
      run(el(`width:100vw;height:100vh;background:radial-gradient(circle at ${x}px ${y}px,rgba(255,200,90,.55) 0,rgba(255,190,70,.18) 60px,rgba(8,14,28,.82) 190px)`), [{ opacity: 0 }, { offset: 0.15, opacity: 1 }, { offset: 0.8, opacity: 1 }, { opacity: 0 }], { duration: 2400 });
      const glow = (radius, bright, offset) => ({ filter: `drop-shadow(0 0 ${radius}px #ffd27a) brightness(${bright})`, offset });
      body(b, [glow(0, 1, 0), glow(22, 1.3, 0.25), glow(10, 1.1, 0.45), glow(24, 1.3, 0.65), glow(0, 1, 1)], { duration: 2300 });
      const size = b.offsetWidth;
      const ghost = el(`width:${size}px;height:${size}px;background:${art(b)} center/contain no-repeat;filter:drop-shadow(0 0 20px #ffd27a) brightness(1.15)`);
      run(ghost, [{ transform: at(x, y), opacity: 0 }, { offset: 0.15, transform: at(x, y, 'scale(1.15)'), opacity: 1 }, { offset: 0.8, transform: at(x, y, 'scale(1.15)'), opacity: 1 }, { transform: at(x, y), opacity: 0 }], { duration: 2400 });
      for (let i = 0; i < 22; i++) {
        const fly = el('width:6px;height:6px;border-radius:50%;background:#fff3a8;box-shadow:0 0 10px 4px rgba(255,230,110,.8)');
        const sx = x + ((i * 53) % 260) - 130;
        const sy = y + ((i * 31) % 120) - 30;
        run(fly, [{ transform: at(sx, sy), opacity: 0 }, { offset: 0.25, transform: at(sx + 14, sy - 24), opacity: 1 }, { offset: 0.55, transform: at(sx - 12, sy - 52), opacity: 0.3 }, { offset: 0.75, transform: at(sx + 8, sy - 76), opacity: 1 }, { transform: at(sx - 4, sy - 100), opacity: 0 }], { duration: 1900, delay: 200 + (i % 7) * 60 });
      }
    },
    // Leaps high and slams down like a court seal; the page shakes
    verderer(b, x, y) {
      body(b, [{ transform: 'none' }, { offset: 0.35, transform: 'translateY(-110px) scale(1.9) rotateY(720deg)' }, { offset: 0.55, transform: 'translateY(-120px) scale(2) rotate(-10deg)' }, { offset: 0.66, transform: 'scale(.92)', easing: 'cubic-bezier(.6,0,1,.6)' }, { offset: 0.74, transform: 'scale(1.14)' }, { transform: 'none' }], { duration: 1200 });
      // Keeps the coin above its neighbours for the leap.
      move(b, [{ zIndex: 5 }, { zIndex: 5 }], { duration: 1200 });
      slam = setTimeout(() => {
        move(document.querySelector('main'), [{ transform: 'none' }, { transform: 'translate(0,7px)' }, { transform: 'translate(-4px,-4px)' }, { transform: 'translate(3px,2px)' }, { transform: 'none' }], { duration: 300 });
        ring(x, y, '#f3d36b', 0, 4, 5);
        ring(x, y, '#b69439', 90, 3, 3);
        for (let i = 0; i < 18; i++) {
          const a = i / 18 * 6.283;
          run(el('width:4px;height:18px;border-radius:2px;background:#f3d36b'), [{ transform: at(x + Math.cos(a) * 34, y + Math.sin(a) * 34, `rotate(${a + 1.571}rad)`), opacity: 1 }, { transform: at(x + Math.cos(a) * 100, y + Math.sin(a) * 100, `rotate(${a + 1.571}rad) scaleY(.3)`), opacity: 0 }], { duration: 550, easing: EASE });
        }
      }, 790);
    },
    // A slow turn inside a protective circle while butterflies orbit
    conservator(b, x, y) {
      body(b, [{ transform: 'none' }, { transform: 'scale(1.2) rotateY(180deg)' }, { transform: 'scale(1.2) rotateY(360deg)' }, { transform: 'none' }], { duration: 2200, easing: 'ease-in-out' });
      run(el('width:150px;height:150px;border-radius:50%;background:radial-gradient(circle,transparent 52%,rgba(150,220,170,.45) 68%,transparent 72%)'), [{ transform: at(x, y, 'scale(.3)'), opacity: 0 }, { offset: 0.3, transform: at(x, y, 'scale(1.1)'), opacity: 1 }, { offset: 0.75, transform: at(x, y, 'scale(1)'), opacity: 1 }, { transform: at(x, y, 'scale(1.5)'), opacity: 0 }], { duration: 2300 });
      ['#f08a3c', '#5aa9e6', '#f3d36b', '#c96fd0', '#f08a3c'].forEach((colour, i) => {
        const fly = el('', svg(28, 22, `<g fill="${colour}"><path d="M14 11C8 -2 -2 2 2 9c-3 6 6 14 12 2z"/><path d="M14 11C20 -2 30 2 26 9c3 6-6 14-12 2z"/></g><rect x="13" y="6" width="2" height="11" rx="1" fill="#333"/>`));
        fly.firstChild.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(.35)' }, { transform: 'scaleX(1)' }], { duration: 170, iterations: 16 });
        const path = [];
        for (let k = 0; k <= 20; k++) {
          const t = k / 20;
          const a = i * 1.257 + t * 7;
          const r = t < 0.8 ? 30 + t * 70 : 86 + (t - 0.8) * 500;
          path.push({ transform: at(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.6 - t * 30, `rotate(${Math.sin(a * 2) * 18}deg)`), opacity: t === 0 || t === 1 ? 0 : 1 });
        }
        run(fly, path, { duration: 2500, delay: i * 90 });
      });
    },
    // The coin takes centre stage, rays turn, a forest grows along the bottom, leaves rain
    'master-of-the-forest'(b, x, y, s, level) {
      const W = innerWidth;
      const H = innerHeight;
      const cx = W / 2;
      const cy = H * 0.38;
      run(el(`width:${W}px;height:${H}px;background:radial-gradient(circle at 50% 38%,rgba(29,74,47,.75),rgba(8,20,12,.92))`), [{ opacity: 0 }, { offset: 0.1, opacity: 1 }, { offset: 0.85, opacity: 1 }, { opacity: 0 }], { duration: 3600 });
      run(el('width:520px;height:520px;border-radius:50%;background:repeating-conic-gradient(rgba(243,211,107,.75) 0 8deg,transparent 8deg 24deg);-webkit-mask:radial-gradient(circle,#000 16%,transparent 68%);mask:radial-gradient(circle,#000 16%,transparent 68%)'), [{ transform: at(cx, cy, 'scale(.2) rotate(0)'), opacity: 0 }, { offset: 0.2, transform: at(cx, cy, 'scale(1) rotate(25deg)'), opacity: 1 }, { offset: 0.85, opacity: 1 }, { transform: at(cx, cy, 'scale(1.1) rotate(110deg)'), opacity: 0 }], { duration: 3600 });
      for (let i = 0; i < 13; i++) {
        const h = 90 + (i * 47) % 110;
        const w = h * 0.62;
        const px = (i + 0.5) * W / 13;
        const tree = el('transform-origin:50% 100%', svg(w, h, `<rect x="${w / 2 - 4}" y="${h * 0.68}" width="8" height="${h * 0.32}" fill="#7a5230"/><path d="M${w / 2} 0 L${w * 0.9} ${h * 0.42} H${w * 0.72} L${w} ${h * 0.76} H0 L${w * 0.28} ${h * 0.42} H${w * 0.1}Z" fill="${['#2e6b44', '#3f8a55', '#245538'][i % 3]}"/>`));
        run(tree, [{ transform: at(px, H - h / 2 + h, 'scaleY(.2)'), opacity: 1 }, { offset: 0.14, transform: at(px, H - h / 2 - 8, 'scaleY(1.08)') }, { offset: 0.2, transform: at(px, H - h / 2) }, { offset: 0.85, transform: at(px, H - h / 2), opacity: 1 }, { transform: at(px, H - h / 2 + 40), opacity: 0 }], { duration: 3300, delay: 150 + Math.abs(6 - i) * 80, easing: 'ease-out' });
      }
      for (let i = 0; i < 46; i++) run(leaf(['#f3d36b', '#6fae4e', '#c9822f'][i % 3], 11 + i % 8), [{ transform: at((i * 83) % W, -30), opacity: 1 }, { transform: at((i * 83) % W + (i % 2 ? 60 : -60), H + 30, `rotate(${i * 97}deg)`), opacity: 0.8 }], { duration: 2100 + (i % 6) * 180, delay: 500 + (i * 41) % 900, easing: 'ease-in' });
      run(el(`width:190px;height:190px;background:${art(b)} center/contain no-repeat;filter:drop-shadow(0 0 26px rgba(243,211,107,.9))`), [{ transform: at(x, y, 'scale(.35) rotateY(0)'), opacity: 1 }, { offset: 0.22, transform: at(cx, cy, 'scale(1.15) rotateY(720deg)') }, { offset: 0.3, transform: at(cx, cy, 'scale(1) rotateY(720deg)') }, { offset: 0.84, transform: at(cx, cy, 'scale(1.06) rotateY(720deg)'), opacity: 1 }, { transform: at(x, y, 'scale(.35) rotateY(1080deg)'), opacity: 0 }], { duration: 3600, easing: 'ease-in-out' });
      const title = el('width:100vw;text-align:center;color:#fff;font:700 1.5rem Georgia,serif;text-shadow:0 2px 8px rgba(0,0,0,.6)', '<div></div><div style="font-size:1rem;color:#f3d36b"></div>');
      title.children[0].textContent = level.name;
      title.children[1].textContent = `${level.min} coins`;
      run(title, [{ transform: at(cx, cy + 150, 'scale(.6)'), opacity: 0 }, { offset: 0.3, transform: at(cx, cy + 145, 'scale(1)'), opacity: 1 }, { offset: 0.82, opacity: 1 }, { transform: at(cx, cy + 140), opacity: 0 }], { duration: 3400 });
    },
  };

  // A moment holds off the next one briefly (the finale for as long as it runs), then replaces it.
  let busyUntil = 0;
  function play(i, button) {
    tell(i);
    const level = levels[i];
    const moment = MOMENTS[level.id];
    if (still() || !moment || performance.now() < busyUntil) return;
    busyUntil = performance.now() + (i === levels.length - 1 ? 3400 : 900);
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'coin-fx';
      layer.setAttribute('aria-hidden', 'true');
      document.body.append(layer);
    }
    clear();
    const box = button.getBoundingClientRect();
    moment(button, box.x + box.width / 2, box.y + box.height / 2, box.width, level);
  }
})();
