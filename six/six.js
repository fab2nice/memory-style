import { challengeFor, MAX_PLAYERS, MAX_DEFEATS, FACE_POSITIONS, ROLL_MS, SELECTION_MS } from './rules.mjs';
import { competing, needsReap, present, profileId } from './match.mjs';

const ui = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), node => [node.id, node]));
const videoLinks = document.querySelectorAll('.video');
const quitButtons = document.querySelectorAll('.quit');
const defaultFaces = [1, 3, 5, 2, 4, 6];
const nickname = localStorage.getItem('profilConnecte')?.trim();
const joinId = new URLSearchParams(location.search).get('join');

let actor;
let store;
let roomId;
let room;
let connected = false;
let entering = false;
let lostMembership = false;
let terminal = false;
let pending = false;
let maintenance = false;
let timer;
let connectionTimer;
let retryAfter = 0;
let trayKey;
let selectionKey;
let selectionFrames = [];

function renderChildren(parent, children) {
  const fragment = document.createDocumentFragment();
  for (const child of children) fragment.appendChild(child);
  parent.textContent = '';
  parent.appendChild(fragment);
}

function createDice(count) {
  const dice = Array.from({ length: count }, (_, index) => {
    const die = document.createElement('div');
    die.className = 'die';
    die.style.setProperty('--die-index', index);
    die.setAttribute('role', 'img');
    return die;
  });
  renderChildren(ui.dice, dice);
  return dice;
}

function showFaces(dice, values, highlight = false) {
  dice.forEach((die, index) => {
    const face = values[index];
    die.setAttribute('aria-label', `Die ${index + 1}, face ${face}`);
    die.classList.toggle('six', highlight && face === 6);
    renderChildren(die, FACE_POSITIONS[face].map(position => {
      const pip = document.createElement('span');
      pip.className = 'pip';
      pip.style.gridArea = `${Math.ceil(position / 3)} / ${(position - 1) % 3 + 1}`;
      return pip;
    }));
  });
}

function showNotice(message) {
  ui.notice.textContent = message;
  ui['defeat-notice'].textContent = message;
}

function end(title, message, redirect = false) {
  if (terminal) return;
  terminal = true;
  clearTimeout(timer);
  clearTimeout(connectionTimer);
  store?.stop();
  if (ui.defeat.open) ui.defeat.close();
  ui.lobby.hidden = ui.game.hidden = ui.results.hidden = ui['room-actions'].hidden = true;
  ui.ended.hidden = false;
  ui['end-title'].textContent = title;
  ui['end-message'].textContent = message;
  showNotice('');
  ui['end-title'].focus();
  if (redirect) setTimeout(() => location.replace('../index.htm'), 3200);
}

function playerRows(ids, inLobby, host) {
  return ids.map((id, index) => {
    const player = room.players[id];
    const row = document.createElement('li');
    row.className = 'player';
    if (!inLobby && id === room.activeId) row.setAttribute('aria-current', 'true');
    const info = document.createElement('div');
    const name = document.createElement('strong');
    name.className = 'player-name';
    name.textContent = inLobby ? player.name : `${index + 1}. ${player.name}`;
    const meta = document.createElement('span');
    meta.className = 'player-meta';
    if (!inLobby) meta.textContent = `${player.defeats} ${player.defeats === 1 ? 'defeat' : 'defeats'}`;
    else if (id === host) meta.textContent = 'Host';
    info.append(name, meta);
    if (!inLobby) {
      const meter = document.createElement('span');
      meter.className = 'defeat-meter';
      meter.setAttribute('aria-hidden', 'true');
      for (let loss = 1; loss <= MAX_DEFEATS; loss++) {
        const pip = document.createElement('span');
        if (loss <= player.defeats) pip.className = 'filled';
        meter.append(pip);
      }
      info.append(meter);
      if (player.eliminated || player.defeats === MAX_DEFEATS - 1) {
        const state = document.createElement('strong');
        state.className = 'player-state';
        state.textContent = player.eliminated ? 'ELIMINATED' : 'LAST CHANCE';
        row.classList.toggle('eliminated', Boolean(player.eliminated));
        info.append(state);
      }
    }
    row.append(info);
    if (inLobby && host === actor.id && id !== actor.id) {
      const kick = document.createElement('button');
      kick.type = 'button';
      kick.className = 'outline';
      kick.textContent = 'Remove';
      kick.setAttribute('aria-label', 'Remove ' + player.name + ' from the lobby');
      kick.disabled = pending || !connected;
      kick.addEventListener('click', () => {
        if (window.confirm('Remove ' + player.name + ' from this lobby?')) {
          send({ type: 'kick', target: id, round: room.round });
        }
      });
      row.append(kick);
    }
    return row;
  });
}

function lobbySeats() {
  const ids = room.status === 'waiting' ? room.order : (room.replayOrder || []);
  return ids.filter(id => present(room, room.players[id]));
}

function updateControls() {
  const available = connected && !pending;
  const seats = lobbySeats();
  const host = room.status === 'waiting' ? room.hostId : seats[0];
  ui.start.hidden = host !== actor.id;
  ui.start.disabled = !available || seats.length < 2;
  for (const button of ui['lobby-players'].querySelectorAll('button')) button.disabled = !available;
  ui.replay.disabled = !available || room.status !== 'ended';
  ui.roll.disabled = !available || room.phase !== 'ready' || room.activeId !== actor.id;
  const selection = room.defeat?.selection;
  const revealed = !selection || (store.now() >= selection.revealAt && present(room, room.players[selection.giverId]));
  ui.continue.disabled = !available || room.phase !== 'defeat' || room.activeId !== actor.id || !revealed;
  for (const button of quitButtons) button.disabled = !available;
}

function renderResults() {
  const ranking = room.ranking || [];
  const winner = ranking[0]?.reason === 'winner' ? ranking[0] : null;
  ui['winner-title'].textContent = winner ? winner.name + ' wins!' : 'Table closed';
  renderChildren(ui.ranking, ranking.map(entry => {
    const row = document.createElement('li');
    row.className = 'player ranking-row';
    const name = document.createElement('strong');
    name.textContent = entry.name;
    const label = document.createElement('span');
    label.className = 'player-meta';
    label.textContent = { winner: 'Winner', eliminated: 'Eliminated', forfeit: 'Forfeit' }[entry.reason];
    row.append(name, label);
    return row;
  }));
}

function renderRoom() {
  const playing = room.status === 'playing';
  const replaying = room.status === 'ended' && room.replayOrder?.includes(actor.id);
  const inLobby = room.status === 'waiting' || replaying;
  ui.lobby.hidden = !inLobby;
  ui.game.hidden = !playing;
  ui.results.hidden = playing || inLobby;
  ui['room-actions'].hidden = !playing && !inLobby;
  for (const link of videoLinks) link.href = room.kmeetUrl;
  if (inLobby) {
    const ids = lobbySeats();
    const host = replaying ? ids[0] : room.hostId;
    ui['lobby-title'].textContent = replaying ? 'Rematch lobby' : 'Public lobby';
    ui.host.textContent = 'By ' + room.players[host]?.name;
    ui['lobby-count'].textContent = `${ids.length}/${MAX_PLAYERS} players`;
    ui['start-note'].textContent = host !== actor.id
      ? 'Waiting for the host to start.'
      : ids.length < 2 ? 'At least two players are needed.' : '';
    renderChildren(ui['lobby-players'], playerRows(ids, true, host));
  } else if (playing) {
    const ids = room.order.filter(id => room.players[id]);
    renderChildren(ui.players, playerRows(ids, false));
    ui.count.textContent = `${ids.length}/${MAX_PLAYERS} players`;
    ui['spectator-note'].hidden = room.order.includes(actor.id) && competing(room, actor.id);
    const current = ui.players.querySelector('[aria-current]');
    const bounds = ui.players.getBoundingClientRect();
    const target = current.getBoundingClientRect();
    if (target.top < bounds.top || target.bottom > bounds.bottom) ui.players.scrollTop += target.top - bounds.top;
    ui.turn.textContent = `${room.players[room.activeId].name}’s turn`;
  } else {
    renderResults();
  }
  updateControls();
  tick();
}

function previewFace(startedAt, frame, index) {
  const seed = startedAt ^ Math.imul(frame + 1, 0x9e3779b1) ^ Math.imul(index + 1, 0x85ebca77);
  const mixed = Math.imul(seed ^ (seed >>> 16), 0x7feb352d);
  return 1 + (((mixed ^ (mixed >>> 15)) >>> 0) % 6);
}

function renderDice(now) {
  const { phase, roll, remaining, lastRoll } = room;
  const animating = phase === 'rolling' && now < roll.revealAt;
  const elapsed = animating ? Math.max(0, now - (roll.revealAt - ROLL_MS)) : 0;
  const frame = Math.floor(elapsed / 115);
  const faces = animating
    ? roll.values.map((_, index) => previewFace(roll.revealAt, frame, index))
    : roll ? roll.values : remaining ? room.tray || defaultFaces.slice(0, remaining) : [];
  const key = [room.turn, phase, animating, faces.join(',')].join(':');
  if (key !== trayKey) {
    trayKey = key;
    const dice = ui.dice.children.length === faces.length ? Array.from(ui.dice.children) : createDice(faces.length);
    dice.forEach(die => {
      if (animating && !die.classList.contains('rolling')) die.style.setProperty('--roll-elapsed', elapsed + 'ms');
      die.classList.toggle('rolling', animating);
    });
    showFaces(dice, faces, Boolean(roll && !animating));
  }
  const visibleRoll = roll && !animating
    ? { name: room.players[room.activeId].name, values: roll.values, sixes: roll.values.filter(value => value === 6).length }
    : lastRoll;
  const result = animating ? `${room.players[room.activeId].name} is rolling…`
    : visibleRoll ? `${visibleRoll.name} rolled ${visibleRoll.values.join(' · ')}. ${visibleRoll.sixes} ${visibleRoll.sixes === 1 ? 'six' : 'sixes'}.`
      : 'No rolls yet.';
  if (ui.result.textContent !== result) ui.result.textContent = result;
  ui.remaining.textContent = `${remaining} ${remaining === 1 ? 'die' : 'dice'} remaining`;
}

function paintSelection(selection, now, message) {
  const list = ui['selection-frames'];
  const candidates = selection.candidates.filter(id => room.players[id] && present(room, room.players[id]));
  const key = JSON.stringify(candidates);
  if (key !== selectionKey) {
    selectionKey = key;
    selectionFrames = candidates.map(id => {
      const item = document.createElement('li');
      item.className = 'player selection-frame';
      item.textContent = room.players[id].name;
      return item;
    });
    renderChildren(list, selectionFrames);
  }
  list.hidden = false;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const revealed = now >= selection.revealAt && candidates.includes(selection.giverId);
  const frames = Math.min(10, Math.max(4, selection.candidates.length * 2));
  const frame = Math.max(0, Math.floor((now - (selection.revealAt - SELECTION_MS)) / (SELECTION_MS / frames)));
  const selected = revealed ? candidates.indexOf(selection.giverId) : reduced ? -1 : frame % candidates.length;
  selectionFrames.forEach((item, index) => {
    item.classList.toggle('selection-highlight', index === selected);
    item.classList.toggle('selection-winner', index === selected && revealed);
  });
  const target = selectionFrames[selected]?.getBoundingClientRect();
  const bounds = list.getBoundingClientRect();
  if (target && (target.top < bounds.top || target.bottom > bounds.bottom)) list.scrollTop += target.top - bounds.top;
  return revealed ? message.split('{player}').join(room.players[selection.giverId].name) : 'Selecting a challenge giver…';
}

function renderDefeat(now) {
  const player = room.players[room.activeId];
  const tier = challengeFor(player);
  ui['defeat-title'].textContent = room.defeat.reason === 'no-dice' ? 'NO DICE LEFT!' : 'NO SIX!';
  ui.loser.textContent = player.name;
  ui['defeat-count'].textContent = `Defeat #${player.defeats}`;
  if (!room.defeat.selection) ui['selection-frames'].hidden = true;
  const message = room.defeat.selection ? paintSelection(room.defeat.selection, now, tier.message) : tier.message;
  if (ui.challenge.textContent !== message) ui.challenge.textContent = message;

  ui.card.hidden = !tier.image;
  const image = ui['card-image'];
  if (tier.image && image.getAttribute('src') !== tier.image) {
    image.alt = tier.label;
    ui['card-fallback'].textContent = tier.label;
    image.hidden = true;
    ui['card-fallback'].hidden = false;
    image.src = tier.image;
  }
  updateControls();
  if (!ui.defeat.open) ui.defeat.showModal();
}

function tick() {
  clearTimeout(timer);
  if (!room || terminal) return;
  const now = store.now();
  if (connected && roomId && needsReap(room)) reconcile({ type: 'reap' });
  if (room.status !== 'playing' && ui.defeat.open) ui.defeat.close();
  if (room.status === 'playing') {
    renderDice(now);
    if (room.phase === 'defeat') renderDefeat(now);
    else if (ui.defeat.open) ui.defeat.close();

    if (room.phase === 'rolling') {
      if (connected && roomId && now >= room.roll.settleAt) reconcile({ type: 'settle', turn: room.turn });
      timer = setTimeout(tick, 45);
      return;
    }
    if (room.defeat?.selection?.revealAt > now) {
      timer = setTimeout(tick, 45);
      return;
    }
  }
  if (connected && needsReap(room)) timer = setTimeout(tick, 350);
}

async function reconcile(action) {
  if (maintenance || Date.now() < retryAfter) return;
  maintenance = true;
  try {
    await store.transact(roomId, action, actor);
  } catch (error) {
    retryAfter = Date.now() + 1000;
    if (!terminal && connected) showNotice('Sync interrupted. Retrying…');
  } finally {
    maintenance = false;
  }
}

async function send(action) {
  if (terminal || !connected || pending || !roomId) return;
  pending = true;
  updateControls();
  try {
    await store.transact(roomId, action, actor);
    if (action.type === 'leave') location.replace('../index.htm');
  } catch (error) {
    if (!terminal) showNotice('Action could not be completed. ' + error.message);
  } finally {
    pending = false;
    if (!terminal) updateControls();
  }
}

function receive(value) {
  if (terminal) return;
  room = value;
  if (room?.kicked?.[actor.id]) {
    end('Removed from the lobby', 'The host removed you from this SIX! lobby. Returning to PlayBattle…', true);
  } else if (!room || room.players?.[actor.id]?.token !== actor.token || !present(room, room.players[actor.id])) {
    end('You left the table', 'Your room connection ended. Return to PlayBattle to join another game.');
  } else {
    showNotice(connected ? '' : 'Connection lost. Waiting for the room…');
    renderRoom();
  }
}

async function connectionChanged(value) {
  if (terminal) return;
  if (!value && connected && entering) lostMembership = true;
  connected = value;
  if (value) clearTimeout(connectionTimer);
  if (value && lostMembership && roomId) {
    // A disconnected tab does not reclaim its seat, even if it reconnects before peers react.
    try {
      await store.transact(roomId, { type: 'leave' }, actor);
    } catch (error) {
      // The server also removes the old connection's presence.
    }
    end('You left the table', 'Your room connection ended. Return to PlayBattle to join another game.');
    return;
  }
  if (room) {
    showNotice(value ? '' : 'Connection lost. Waiting for the room…');
    updateControls();
    tick();
  }
  if (!value || entering) return;
  entering = true;
  // The SDK may deliver its first snapshot before enter() returns the room ID.
  try {
    roomId = await store.enter(joinId, actor);
    if (!terminal && connected && lostMembership) await connectionChanged(true);
    else if (!terminal) tick();
  } catch (error) {
    end('SIX! unavailable', error.message, true);
  }
}

ui.start.addEventListener('click', () => send({ type: 'start', roomId, round: room.round }));
ui.replay.addEventListener('click', () => send({ type: 'replay', round: room.round }));
ui.roll.addEventListener('click', () => send({ type: 'roll', turn: room.turn }));
ui.continue.addEventListener('click', () => send({
  type: 'continue', turn: room.turn, revision: room.defeat?.selection?.revision
}));
ui.defeat.addEventListener('cancel', event => event.preventDefault());
ui['card-image'].addEventListener('load', () => {
  ui['card-image'].hidden = false;
  ui['card-fallback'].hidden = true;
});
for (const button of quitButtons) button.addEventListener('click', () => {
  if (window.confirm('Leave this SIX! game permanently?')) send({ type: 'leave' });
});

async function boot() {
  if (!nickname) {
    location.replace('../index.htm');
    return;
  }
  if (joinId !== null && !/^[-\w]{1,100}$/.test(joinId)) {
    end('Invalid room', 'Returning to PlayBattle…', true);
    return;
  }
  try {
    const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    actor = { id: await profileId(nickname), name: nickname, token, defeats: 0 };
    const { openStore } = await import('./firebase-store.mjs');
    connectionTimer = setTimeout(() => {
      end('Connection unavailable', 'Could not reach the SIX! database. Reload the page to try again.');
    }, 15_000);
    store = openStore({
      room: receive,
      connection: value => queueMicrotask(() => connectionChanged(value)),
      error: error => end('Connection unavailable', error.message)
    });
  } catch (error) {
    end('SIX! unavailable', error.message);
  }
}
boot();
