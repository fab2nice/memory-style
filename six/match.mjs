import { DICE_PER_CYCLE, ROLL_MS, READ_MS, SELECTION_MS, randomBelow } from './rules.mjs';

export const ROOM_PATH = 'sixRooms';
export const VERSION = 2;

export async function profileId(name) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(name));
  return 'p' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function createRoom(id, player, now) {
  return {
    version: VERSION,
    game: 'six',
    status: 'waiting',
    createdAt: now,
    hostId: player.id,
    hostName: player.name,
    unlimitedPlayers: true,
    playerCount: 1,
    players: { [player.id]: player },
    presence: { [player.token]: true },
    order: [player.id],
    turn: 0,
    kmeetUrl: 'https://kmeet.infomaniak.com/playbattle-six-' + id
  };
}

export function present(room, player) {
  return Boolean(player && room.presence?.[player.token]);
}

function owns(room, actor) {
  const player = room.players?.[actor.id];
  return player?.token === actor.token && present(room, player);
}

function active(room) {
  return room.players[room.activeId];
}

function ready(room, nextId, reset = false) {
  room.activeId = nextId;
  room.phase = 'ready';
  room.turn++;
  delete room.roll;
  delete room.defeat;
  if (reset) {
    room.remaining = DICE_PER_CYCLE;
    delete room.tray;
  }
}

function successor(order, id, players) {
  const from = order.indexOf(id);
  for (let distance = 1; distance <= order.length; distance++) {
    const next = order[(from + distance) % order.length];
    if (players[next]) return next;
  }
}

function drawGiver(room, now, pick) {
  const loser = active(room);
  const opponents = room.order.filter(id => id !== room.activeId);
  const candidates = opponents.length > 1
    ? opponents.filter(id => id !== loser.lastGiverId)
    : opponents;
  const giverId = candidates[candidates.length === 1 ? 0 : pick(candidates.length)];
  room.defeat.selection = {
    candidates,
    giverId,
    revision: (room.defeat.selection?.revision || 0) + 1,
    revealAt: now + SELECTION_MS
  };
}

function markDefeat(room, playerId, reason, now, pick) {
  room.activeId = playerId;
  room.phase = 'defeat';
  active(room).defeats++;
  room.defeat = { reason, id: room.turn };
  if (active(room).defeats >= 4) drawGiver(room, now, pick);
}

function removePlayers(room, ids, now, pick) {
  const previous = room.order;
  for (const id of ids) {
    delete room.presence?.[room.players[id].token];
    delete room.players[id];
  }
  room.order = previous.filter(id => room.players[id]);
  room.playerCount = room.order.length;
  if (!room.playerCount) return null;
  if (room.status === 'waiting') {
    if (!room.players[room.hostId]) {
      room.hostId = room.order[0];
      room.hostName = room.players[room.hostId].name;
    }
  } else if (room.playerCount === 1) {
    room.status = 'ended';
    room.phase = 'ended';
    room.endedAt = now;
    delete room.roll;
    delete room.defeat;
  } else if (!room.players[room.activeId]) {
    ready(room, successor(previous, room.activeId, room.players), room.phase === 'defeat');
  } else if (room.defeat?.selection && !room.players[room.defeat.selection.giverId]) {
    drawGiver(room, now, pick);
  }
  return room;
}

export function needsReap(room) {
  return Boolean(room?.order?.some(id => !present(room, room.players[id])));
}

function settle(room, now, pick) {
  const { values, settleAt } = room.roll;
  const sixes = values.filter(die => die === 6).length;
  room.remaining -= sixes;
  // Values are the complete tray rolled this turn.
  room.lastRoll = { name: active(room).name, values, sixes };
  room.tray = sixes ? values.filter(die => die !== 6) : values;
  delete room.roll;
  if (!sixes) {
    markDefeat(room, room.activeId, 'no-six', settleAt, pick);
    return;
  }
  const next = successor(room.order, room.activeId, room.players);
  if (!room.remaining) markDefeat(room, next, 'no-dice', settleAt, pick);
  else ready(room, next);
}

// undefined aborts a transaction. null removes an empty room.
export function applyAction(source, action, actor, now, pick) {
  if (!source || source.version !== VERSION) return source === null ? null : undefined;
  let room = JSON.parse(JSON.stringify(source));
  const departed = room.order.filter(id => !present(room, room.players[id]));
  if (departed.length) room = removePlayers(room, departed, now, pick);
  const noAction = departed.length ? room : undefined;
  if (!room || action.type === 'reap') return noAction;

  if (action.type === 'join') {
    if (room.status !== 'waiting' || room.kicked?.[actor.id] || room.players[actor.id]) return noAction;
    room.players[actor.id] = actor;
    room.presence = { ...room.presence, [actor.token]: true };
    room.order.push(actor.id);
    room.playerCount = room.order.length;
    return room;
  }
  if (!owns(room, actor)) return noAction;
  if (action.type === 'leave') return removePlayers(room, [actor.id], now, pick);
  if (room.status === 'waiting') {
    if (actor.id !== room.hostId) return noAction;
    if (action.type === 'kick' && action.target !== actor.id && room.players[action.target]) {
      room.kicked = { ...room.kicked, [action.target]: true };
      return removePlayers(room, [action.target], now, pick);
    }
    if (action.type === 'start' && room.order.length >= 2) {
      for (let index = room.order.length - 1; index > 0; index--) {
        const other = pick(index + 1);
        [room.order[index], room.order[other]] = [room.order[other], room.order[index]];
      }
      room.status = 'playing';
      room.startedAt = now;
      room.launchId = action.roomId;
      ready(room, room.order[0], true);
      return room;
    }
    return noAction;
  }
  if (room.status !== 'playing' || action.turn !== room.turn) return noAction;

  if (action.type === 'settle' && room.phase === 'rolling' && now >= room.roll.settleAt) {
    settle(room, now, pick);
    return room;
  }
  if (actor.id !== room.activeId) return noAction;
  if (action.type === 'roll' && room.phase === 'ready') {
    const values = Array.from({ length: room.remaining }, () => 1 + pick(6));
    room.phase = 'rolling';
    room.roll = { values, revealAt: now + ROLL_MS, settleAt: now + ROLL_MS + READ_MS };
    return room;
  }
  if (action.type === 'continue' && room.phase === 'defeat') {
    const selection = room.defeat.selection;
    if (selection && (selection.revision !== action.revision || now < selection.revealAt)) return noAction;
    if (selection) active(room).lastGiverId = selection.giverId;
    ready(room, successor(room.order, room.activeId, room.players), true);
    return room;
  }
  return noAction;
}

export function diceEntropy() {
  const cache = new Map();
  return () => {
    const counts = new Map();
    return limit => {
      const index = counts.get(limit) || 0;
      counts.set(limit, index + 1);
      if (!cache.has(limit)) cache.set(limit, []);
      const draws = cache.get(limit);
      if (index === draws.length) draws.push(randomBelow(limit));
      return draws[index];
    };
  };
}

export function openGameEntry(id, room) {
  if (room?.version !== VERSION || room.status !== 'waiting') return null;
  const online = room.order.filter(playerId => present(room, room.players[playerId]));
  if (!online.length) return null;
  return {
    title: '⚅ SIX!',
    hostName: room.players[online.includes(room.hostId) ? room.hostId : online[0]].name,
    playerCount: online.length,
    capacityLabel: 'Unlimited players',
    href: 'six/index.html?join=' + encodeURIComponent(id)
  };
}
