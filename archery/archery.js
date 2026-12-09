import { SETTINGS, TARGETS, TEAMS, DESCRIPTIONS, lastShot, animationMs, shuffleTargets } from './match.js';

const byId = id => document.getElementById(id);
const artwork = new Map();

export const artworkReady = Promise.all(TARGETS.map(target => new Promise(resolve => {
  const image = new Image();
  image.alt = target.label;
  image.draggable = false;
  image.onload = () => {
    artwork.set(target.id, image);
    resolve();
  };
  image.onerror = resolve;
  image.src = '../images/' + target.file;
})));

export function mount(api) {
  const range = byId('range');
  const rack = byId('rack');
  const reticle = byId('reticle');
  const flight = byId('flight');
  const impactMarker = byId('impact');
  const dialog = byId('game-over');
  const intro = byId('intro');
  const introReady = byId('intro-ready');
  const notice = byId('effect-notice');
  const noticeContinue = byId('notice-continue');
  const again = byId('again');
  const cards = new Map();

  let match;
  let pointer = null;
  let aim = null;
  let hudText = '';
  let busy = false;
  let stopped = false;
  let frameId;
  let animation;

  range.style.setProperty('--reticle-size', SETTINGS.reticleSize + 'px');
  range.style.setProperty('--min-card-height', SETTINGS.cardMinHeight + 'px');
  range.style.setProperty('--max-card-height', SETTINGS.cardMaxHeight + 'px');

  function buildRack() {
    cards.clear();
    rack.replaceChildren();
    byId('assets').hidden = true;
    let shelf;
    match.layout.forEach((id, index) => {
      if (index % 5 === 0) {
        shelf = document.createElement('div');
        shelf.className = 'shelf';
        rack.append(shelf);
      }
      const target = TARGETS.find(card => card.id === id);
      const slot = document.createElement('div');
      slot.className = 'slot';
      const card = document.createElement('div');
      card.className = 'card ' + (target.team || '');
      card.dataset.target = id;
      card.style.setProperty('--scale', SETTINGS.cardScales[target.size]);
      const caption = document.createElement('span');
      caption.textContent = target.label;
      card.append(caption);
      const original = artwork.get(id);
      if (original) {
        card.style.setProperty('--ratio', original.naturalWidth / original.naturalHeight);
        card.classList.add('image-ready');
        card.append(original.cloneNode());
      } else {
        byId('assets').hidden = false;
      }
      slot.append(card);
      shelf.append(slot);
      cards.set(id, card);
    });
  }

  function updatePlayers() {
    for (const team of TEAMS) {
      const player = match.players[team];
      const panel = byId(team);
      panel.classList.toggle('active', match.phase === 'aim' && match.turn === team);
      const title = document.createElement('strong');
      title.textContent = player.name;
      const ammo = document.createElement('span');
      ammo.textContent = player.arrows + (player.arrows === 1 ? ' arrow' : ' arrows');
      const effects = document.createElement('small');
      effects.textContent = [player.shield && 'Shield active', player.blackout && 'Blackout armed'].filter(Boolean).join(' · ');
      panel.replaceChildren(title, ammo, effects);
    }
    hudText = '';
  }

  function paintClock(now) {
    const elapsed = now - match.at;
    const { phase } = match;
    const aiming = phase === 'aim';
    const blackout = aiming && match.players[match.turn].blackout;
    const dark = blackout && elapsed >= SETTINGS.memorizeMs;
    const time = aiming ? Math.max(0, Math.ceil((SETTINGS.turnMs - Math.max(0, elapsed)) / 1000)) + ' s' : '—';
    const title = aiming ? match.players[match.turn].name + ' TO SHOOT' : { intro: 'GET READY', resolving: 'SHOT FIRED', notice: 'EFFECT', ended: 'GAME OVER' }[phase];
    const effect = blackout ? (dark ? 'BLACKOUT' : 'BLACKOUT · Memorize the cards') : '';
    const key = [title, time, effect].join('|');
    if (key === hudText) return;
    hudText = key;
    range.classList.toggle('dark', dark);
    byId('turn').textContent = title;
    byId('time').textContent = time;
    byId('effect').textContent = effect;
  }

  function localPoint(x, y) {
    const rect = range.getBoundingClientRect();
    return { x: x - rect.left - range.clientLeft, y: y - rect.top - range.clientTop };
  }

  function place(element, x, y) {
    element.style.left = x + 'px';
    element.style.top = y + 'px';
  }

  function paintAim(now) {
    const point = pointer && localPoint(pointer.x, pointer.y);
    const inside = point && point.x >= 0 && point.y >= 0 && point.x <= range.clientWidth && point.y <= range.clientHeight;
    const visible = canShoot() && inside;
    reticle.hidden = !visible;
    range.classList.toggle('aiming', Boolean(visible));
    aim = null;
    if (!visible) return;

    const seconds = now / 1000;
    const x = Math.max(0, Math.min(range.clientWidth, point.x + SETTINGS.amplitudeX * Math.sin(seconds * Math.PI * 2 * SETTINGS.frequencyX)));
    const y = Math.max(0, Math.min(range.clientHeight, point.y + SETTINGS.amplitudeY * Math.sin(seconds * Math.PI * 2 * SETTINGS.frequencyY)));
    place(reticle, x, y);
    aim = { x, y };
  }

  function targetAt(point) {
    const origin = range.getBoundingClientRect();
    const x = origin.left + range.clientLeft + point.x;
    const y = origin.top + range.clientTop + point.y;
    return match.layout.find(id => {
      if (match.removed?.[id]) return false;
      const rect = cards.get(id).getBoundingClientRect();
      return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
    });
  }

  function showEnd() {
    const recap = byId('recap');
    recap.replaceChildren();
    for (const team of TEAMS) {
      const shots = (match.history ?? []).filter(shot => shot.team === team);
      const hits = shots.filter(shot => shot.targetId);
      const timeouts = shots.filter(shot => shot.timedOut).length;
      const section = document.createElement('section');
      section.className = team;
      const title = document.createElement('h3');
      title.textContent = match.players[team].name;
      const summary = document.createElement('p');
      summary.textContent = shots.length + ' attempts · ' + hits.length + ' hits · ' + (shots.length - hits.length - timeouts) + ' misses · ' + timeouts + ' timeouts';
      const list = document.createElement('ul');
      for (const hit of hits) {
        const item = document.createElement('li');
        item.textContent = TARGETS.find(target => target.id === hit.targetId).label;
        list.append(item);
      }
      section.append(title, summary, list);
      recap.append(section);
    }
    if (!dialog.open) dialog.showModal();
  }

  function showNotice(shot) {
    const target = TARGETS.find(t => t.id === shot.targetId);
    const { recipient } = shot;
    notice.className = recipient;
    byId('notice-player').textContent = match.players[recipient].name;
    byId('notice-title').textContent = target.label.toUpperCase();
    const image = byId('notice-image');
    image.hidden = !artwork.has(target.id);
    if (!image.hidden) image.src = artwork.get(target.id).src;
    image.alt = target.label;
    const description = target.team
      ? 'Clothing challenge: ' + target.label + '. remove the clothing from the card'
      : DESCRIPTIONS[target.id];
    byId('notice-text').textContent = shot.blocked ? shot.detail + ' ' + description : description;
    noticeContinue.hidden = api.role !== recipient;
    byId('notice-wait').textContent = api.role === recipient ? ''
      : 'Waiting for ' + match.players[recipient].name + ' to continue…';
    notice.showModal();
  }

  function canShoot() {
    return !stopped && !busy && match?.phase === 'aim' && match.turn === api.role
      && api.clock() >= match.at && api.clock() < match.at + SETTINGS.turnMs;
  }

  // Hits are relative to the card, misses to the range. Each browser uses its own geometry.
  function relativeImpact(point, target) {
    if (!target) return { x: point.x / range.clientWidth, y: point.y / range.clientHeight };
    const rect = cards.get(target).getBoundingClientRect();
    const origin = localPoint(rect.left, rect.top);
    return { x: (point.x - origin.x) / rect.width, y: (point.y - origin.y) / rect.height };
  }

  function impactPoint(shot) {
    const { x, y } = shot.impact;
    if (!shot.targetId) return { x: x * range.clientWidth, y: y * range.clientHeight };
    const rect = cards.get(shot.targetId).parentElement.getBoundingClientRect();
    const card = cards.get(shot.targetId);
    // The slot and layout sizes stay stable while the card animates in perspective.
    const origin = localPoint(rect.left, rect.top);
    return {
      x: origin.x + (rect.width - card.offsetWidth) / 2 + x * card.offsetWidth,
      y: origin.y + rect.height - card.offsetHeight + y * card.offsetHeight
    };
  }

  function renderShot(shot, elapsed) {
    if (!shot.impact) return;
    const point = impactPoint(shot);
    const from = { x: range.clientWidth / 2, y: range.clientHeight - 3 };
    const progress = Math.max(0, Math.min(1, elapsed / SETTINGS.flightMs));
    const angle = Math.atan2(point.y - from.y, point.x - from.x);
    place(flight, from.x + (point.x - from.x) * progress, from.y + (point.y - from.y) * progress);
    flight.style.transform = 'rotate(' + angle + 'rad)';
    flight.hidden = progress === 1 && Boolean(shot.targetId);
    if (progress < 1) return;
    place(impactMarker, point.x, point.y);
    impactMarker.classList.toggle('miss', !shot.targetId);
    impactMarker.hidden = false;
    const card = cards.get(shot.targetId);
    if (!card || animation) return;
    animation = card.animate(
      [{ transform: 'rotateX(0)' }, { transform: 'rotateX(88deg)', opacity: 0 }],
      { duration: SETTINGS.impactMs, fill: 'forwards', easing: 'ease-in' }
    );
    animation.currentTime = Math.min(SETTINGS.impactMs, elapsed - SETTINGS.flightMs);
  }

  function receive(game) {
    if (stopped || (match && game.seq <= match.seq)) return;
    const newRound = game.round !== match?.round;
    const previousPhase = match?.phase;
    match = game;
    if (newRound) buildRack();
    if (newRound || game.phase !== previousPhase) {
      pointer = null;
      aim = null;
    }
    const shot = lastShot(game);
    animation?.cancel();
    animation = null;
    flight.hidden = true;
    impactMarker.hidden = true;
    for (const [id, card] of cards) {
      card.hidden = Boolean(game.removed?.[id]) && !(game.phase === 'resolving' && shot.targetId === id);
    }
    if (intro.open && game.phase !== 'intro') intro.close();
    if (notice.open && game.phase !== 'notice') notice.close();
    if (dialog.open && game.phase !== 'ended') dialog.close();
    updatePlayers();
    paintClock(api.clock());
    paintAim(performance.now());
    if (game.phase === 'intro') {
      introReady.disabled = Boolean(game.introReady?.[api.role]);
      const firstPlayer = game.turn === 'blue'
  ? '🔵 BLUE SHOOTS FIRST'
  : '🔴 RED SHOOTS FIRST';

byId('intro-wait').textContent = firstPlayer +
  (introReady.disabled ? ' — Waiting for the other player…' : '');

byId('intro-wait').style.color =
  game.turn === 'blue' ? '#60a5fa' : '#f87171';

byId('intro-wait').style.fontWeight = 'bold';
      if (!intro.open) intro.showModal();
    }
    if (game.phase === 'notice') showNotice(shot);
    if (game.phase === 'ended' && !dialog.open) showEnd();
    again.disabled = Boolean(game.again?.[api.role]);
    byId('again-status').textContent = game.again
      ? (game.again[api.role] ? 'Waiting for the other player…' : 'The other player requested a rematch.')
      : '';
    byId('result').textContent = shot ? shotSummary(shot) : '';
    for (const id of ['game-error', 'notice-error', 'again-error', 'intro-error']) byId(id).textContent = '';
  }

  function shotSummary(shot) {
    const result = shot.timedOut ? 'Time expired. One arrow lost.' : shot.targetId
      ? 'Hit · ' + TARGETS.find(card => card.id === shot.targetId).label
      : 'Miss · One arrow used.';
    return match.players[shot.team].name + ' · ' + result + (shot.detail ? ' ' + shot.detail : '');
  }

  async function submit(action) {
    if (busy || stopped || !match) return;
    busy = true;
    const errorBox = byId(match.phase === 'intro' ? 'intro-error' : match.phase === 'notice' ? 'notice-error'
      : match.phase === 'ended' ? 'again-error' : 'game-error');
    try {
      await api.commit(match, action);
      errorBox.textContent = '';
    } catch (error) {
      errorBox.textContent = 'Unable to synchronize: ' + error.message;
    } finally {
      busy = false;
    }
  }

  function advance(now) {
    if (!match || stopped) return;
    const elapsed = now - match.at;
    if (match.phase === 'aim' && elapsed >= SETTINGS.turnMs) submit({ type: 'timeout' });
    if (match.phase === 'resolving' && elapsed >= animationMs(lastShot(match))) submit({ type: 'advance' });
  }

  function frame(now) {
    if (stopped) return;
    if (match) {
      const time = api.clock();
      paintClock(time);
      paintAim(now);
      if (match.phase === 'resolving') renderShot(lastShot(match), time - match.at);
      advance(time);
    }
    frameId = requestAnimationFrame(frame);
  }

  range.addEventListener('pointermove', event => {
    pointer = { x: event.clientX, y: event.clientY };
    paintAim(performance.now());
  });
  range.addEventListener('pointerleave', () => {
    pointer = null;
    paintAim(performance.now());
  });
  range.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !canShoot() || !aim) return;
    const targetId = targetAt(aim);
    submit({ type: 'shoot', targetId, impact: relativeImpact(aim, targetId) });
  });
  const resize = new ResizeObserver(() => paintAim(performance.now()));
  resize.observe(range);
  introReady.onclick = () => submit({ type: 'introReady' });
  noticeContinue.onclick = () => submit({ type: 'continue' });
  again.onclick = () => submit({
  type: 'again',
  layout: shuffleTargets(),
  firstTurn: Math.random() < 0.5 ? 'blue' : 'red'
});
  for (const modal of [intro, notice, dialog]) modal.addEventListener('cancel', event => event.preventDefault());
  frameId = requestAnimationFrame(frame);
  const timer = setInterval(() => advance(api.clock()), 250);

  return {
    receive,
    stop() {
      stopped = true;
      cancelAnimationFrame(frameId);
      clearInterval(timer);
      resize.disconnect();
      animation?.cancel();
      if (intro.open) intro.close();
      if (notice.open) notice.close();
      if (dialog.open) dialog.close();
      reticle.hidden = flight.hidden = impactMarker.hidden = true;
      range.classList.remove('aiming', 'dark');
      for (const team of TEAMS) byId(team).classList.remove('active');
      byId('time').textContent = '—';
      byId('effect').textContent = '';
      byId('turn').textContent = 'SESSION CLOSED';
    }
  };
}
