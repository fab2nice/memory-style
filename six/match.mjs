import { DICE_PER_CYCLE, ROLL_MS, READ_MS, SELECTION_MS, MAX_PLAYERS, MAX_DEFEATS, drawCardPath, randomBelow } from './rules.mjs';

export const ROOM_PATH = 'sixRooms';
export const VERSION = 21;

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
    maxPlayers: MAX_PLAYERS,
    round: 0,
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

export function competing(room, id) {
  const player = room.players?.[id];
  return Boolean(player && !player.eliminated);
}

function competitors(room) {
  return room.order.filter(id => competing(room, id));
}

function successor(room, id) {
  const from = room.order.indexOf(id);
  for (let distance = 1; distance <= room.order.length; distance++) {
    const next = room.order[(from + distance) % room.order.length];
    if (competing(room, next)) return next;
  }
}

function recordExit(room, player, reason) {
  room.exits = [...(room.exits || []), { id: player.id, name: player.name, defeats: player.defeats, reason }];
}

function finishIfDecided(room, now) {
  const remaining = competitors(room);
  if (remaining.length > 1) return false;

  const winner = room.players[remaining[0]];
  room.status = 'ended';
  room.phase = 'ended';
  room.endedAt = now;
  const ranking = [...(room.exits || [])].reverse();
  if (winner) ranking.unshift({ id: winner.id, name: winner.name, defeats: winner.defeats, reason: 'winner' });
  room.ranking = ranking;
  delete room.activeId;
  delete room.roll;
  delete room.defeat;
  return true;
}

function drawGiver(room, now, pick) {
  const loser = active(room);
  const opponents = competitors(room).filter(id => id !== room.activeId);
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
  const departed = new Set(ids);
  if (room.status === 'playing') {
    for (const id of competitors(room)) {
      if (departed.has(id)) recordExit(room, room.players[id], 'forfeit');
    }
  }

  for (const id of ids) {
    delete room.presence?.[room.players[id].token];
    delete room.players[id];
  }
  room.playerCount = Object.keys(room.players).length;
  if (!room.playerCount) {
    return null;
  }

  if (room.status === 'waiting') {
    room.order = room.order.filter(id => !departed.has(id));
    if (!room.players[room.hostId]) {
      room.hostId = room.order[0];
      room.hostName = room.players[room.hostId].name;
    }
  }
  if (room.replayOrder) room.replayOrder = room.replayOrder.filter(id => !departed.has(id));
  if (room.status === 'playing' && !finishIfDecided(room, now)) {
    if (departed.has(room.activeId)) {
      ready(room, successor(room, room.activeId), room.phase === 'defeat');
    } else if (room.defeat?.selection && departed.has(room.defeat.selection.giverId)) {
      drawGiver(room, now, pick);
    }
  }
  return room;
}

export function needsReap(room) {
  return Object.values(room?.players || {}).some(player => !present(room, player));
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
  const next = successor(room, room.activeId);
  if (!room.remaining) markDefeat(room, next, 'no-dice', settleAt, pick);
  else ready(room, next);
}

function startRound(room, participants, roomId, now, pick) {
  room.order = [...participants];
  for (let index = room.order.length - 1; index > 0; index--) {
    const other = pick(index + 1);
    [room.order[index], room.order[other]] = [room.order[other], room.order[index]];
  }
  for (const id of room.order) {
    const player = room.players[id];
    player.defeats = 0;
    player.cardPath = drawCardPath(pick);
    delete player.eliminated;
    delete player.lastGiverId;
  }
  delete room.replayOrder;
  delete room.ranking;
  delete room.exits;
  delete room.lastRoll;
  delete room.endedAt;
  room.status = 'playing';
  room.startedAt = now;
  room.round++;
  room.launchId = roomId + '-' + room.round;
  ready(room, room.order[0], true);
}

// undefined aborts a transaction. null removes an empty room.
export function applyAction(source, action, actor, now, pick) {
  if (!source || source.version !== VERSION) return source === null ? null : undefined;
  if (source.status === 'closed') return;
  let room = JSON.parse(JSON.stringify(source));
  const departed = Object.values(room.players || {}).filter(player => !present(room, player)).map(player => player.id);
  if (departed.length) room = removePlayers(room, departed, now, pick);
  const noAction = departed.length ? room : undefined;
  if (!room || room.status === 'closed' || action.type === 'reap') return noAction;

  if (action.type === 'join') {
    if (room.status !== 'waiting' || room.kicked?.[actor.id] || room.players[actor.id]
        || room.order.length >= MAX_PLAYERS) return noAction;
    room.players[actor.id] = actor;
    room.presence = { ...room.presence, [actor.token]: true };
    room.order.push(actor.id);
    room.playerCount = room.order.length;
    return room;
  }
  if (!owns(room, actor)) return noAction;
  if (action.type === 'leave') return removePlayers(room, [actor.id], now, pick);

  if (room.status === 'waiting' || room.status === 'ended') {
    if (action.round !== room.round) return noAction;
    if (room.status === 'ended' && action.type === 'replay') {
      if (room.replayOrder?.includes(actor.id)) return noAction;
      room.replayOrder = [...(room.replayOrder || []), actor.id];
      return room;
    }
    const waiting = room.status === 'waiting';
    const participants = waiting ? room.order : (room.replayOrder || []);
    const host = waiting ? room.hostId : participants[0];
    if (actor.id !== host) return noAction;
    if (action.type === 'kick' && action.target !== actor.id && participants.includes(action.target)) {
      room.kicked = { ...room.kicked, [action.target]: true };
      return removePlayers(room, [action.target], now, pick);
    }
    if (action.type === 'start' && participants.length >= 2 && participants.length <= MAX_PLAYERS) {
      room.hostId = host;
      room.hostName = room.players[host].name;
      startRound(room, participants, action.roomId, now, pick);
      return room;
    }
    return noAction;
  }
  if (room.status !== 'playing' || action.turn !== room.turn) return noAction;

  if (action.type === 'settle' && room.phase === 'rolling' && now >= room.roll.settleAt) {
    settle(room, now, pick);
    return room;
  }
  if (actor.id !== room.activeId || !competing(room, actor.id)) return noAction;
  if (action.type === 'roll' && room.phase === 'ready') {
    const values = Array.from({ length: room.remaining }, () => 1 + pick(6));
    room.phase = 'rolling';
    room.roll = { values, revealAt: now + ROLL_MS, settleAt: now + ROLL_MS + READ_MS };
    return room;
  }
  if (action.type === 'continue' && room.phase === 'defeat') {
    const selection = room.defeat.selection;
    if (selection && (selection.revision !== action.revision || now < selection.revealAt)) return noAction;
    const player = active(room);
    if (selection) player.lastGiverId = selection.giverId;
    if (player.defeats === MAX_DEFEATS) {
      player.eliminated = true;
      recordExit(room, player, 'eliminated');
      if (finishIfDecided(room, now)) return room;
    }
    ready(room, successor(room, room.activeId), true);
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
    maxPlayers: MAX_PLAYERS,
    capacityLabel: '2–6 players',
    occupancyLabel: `${online.length}/${MAX_PLAYERS} players`,
    full: online.length >= MAX_PLAYERS,
    href: 'six/index.html?join=' + encodeURIComponent(id)
  };
}
