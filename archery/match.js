export const SETTINGS = {
  arrows: 5,
  turnMs: 15000,
  memorizeMs: 2000,
  amplitudeX: 35,
  amplitudeY: 28,
  frequencyX: 1.10,
  frequencyY: 0.85,
  reticleSize: 20,
  cardMinHeight: 88,
  cardMaxHeight: 160,
  cardScales: [1, 0.8, 0.6, 0.4],
  flightMs: 140,
  impactMs: 300
};

export const DESCRIPTIONS = {
  plusOne: 'Gain 1 extra arrow.',
plusTwo: 'Gain 2 extra arrows.',
  shield: 'Your next incoming offensive effect will be blocked.',
  break: 'You lose one arrow.',
  blackout: 'Your next shot is affected by Blackout.',
  camera: 'turn on your camera and keep it on until the end of the game.',
  challengeA: 'Wank 60s.',
  challengeB: 'spanking ass nothing x20.',
  challengeC: 'Obey your opponent for 3 minutes at the end of the game.'
};

export const TARGETS = [
  ['bluePants', 'Blue Pants', 'pantbleu.png', 0, 'blue'],
  ['redPants', 'Red Pants', 'pantrouge.png', 0, 'red'],
  ['blueShirt', 'Blue Shirt', 'tshirtbleu.png', 0, 'blue'],
  ['redShirt', 'Red Shirt', 'tshirtrouge.png', 0, 'red'],
  ['blueUnderwear', 'Blue Underwear', 'basbleu.png', 0, 'blue'],
  ['redUnderwear', 'Red Underwear', 'basrouge.png', 0, 'red'],
  ['plusOne', '+1 Arrow', 'fleche.png', 1],
  ['plusTwo', '+2 Arrows', '2fleches.png', 1],
  ['shield', 'Shield', 'bouclier.png', 1],
  ['break', 'Break', 'flechebrisee.png', 2],
  ['blackout', 'Blackout', 'blackout.png', 2],
  ['challengeA', 'Wank', 'auberginedore.png', 2],
  ['challengeB', 'Spank', 'abricotdore.png', 2],
  ['camera', 'Camera', 'streaming.png', 2],
  ['challengeC', 'Obey', 'fouet.png', 3]
].map(([id, label, file, size, team]) => ({ id, label, file, size, team }));

export const TEAMS = ['blue', 'red'];
const opponentOf = team => team === 'blue' ? 'red' : 'blue';

export function shuffleTargets(random = Math.random) {
  const targets = TARGETS.map(target => target.id);
  for (let i = targets.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [targets[i], targets[j]] = [targets[j], targets[i]];
  }
  return targets;
}

export function createMatch(names, at, layout, seq = 0, round = 1, firstTurn = 'blue') {
  return {
    layout, seq, round, at,
    phase: 'intro',
    turn: firstTurn,
    players: Object.fromEntries(TEAMS.map(team => [
      team, { name: names[team], arrows: SETTINGS.arrows, shield: false, blackout: false }
    ])),
    history: []
  };
}

function resolveShot(match, { targetId, timedOut = false, impact = null }) {
  const team = match.turn;
  const opponent = opponentOf(team);
  const player = match.players[team];
  const rival = match.players[opponent];
  const target = match.layout.includes(targetId) && !match.removed?.[targetId]
    && TARGETS.find(card => card.id === targetId);
  player.arrows--;
  player.blackout = false;

  let detail = '';
  let blocked = false;
  if (target) {
    (match.removed ??= {})[target.id] = true;
    const offensive = target.id === 'break' || target.id === 'blackout' || target.team === opponent;
    if (offensive && rival.shield) {
      rival.shield = false;
      blocked = true;
      detail = rival.name + ' blocked the effect with Shield.';
    } else if (target.id === 'break') {
      rival.arrows = Math.max(0, rival.arrows - 1);
      detail = rival.name + ' has ' + rival.arrows + (rival.arrows === 1 ? ' arrow left.' : ' arrows left.');
    } else if (target.id === 'blackout') {
      rival.blackout = true;
      detail = rival.name + ' faces Blackout on their next turn.';
    } else if (target.id === 'shield') {
      player.shield = true;
      detail = player.name + ' is protected.';
    } else if (target.id === 'plusOne' || target.id === 'plusTwo') {
      const bonus = target.id === 'plusOne' ? 2 : 3;
      player.arrows += bonus;
      detail = player.name + ' receives ' + bonus + (bonus === 1 ? ' arrow.' : ' arrows.');
    } else if (target.team) {
      detail = 'Clothing effect applies to ' + match.players[target.team].name + '.';
    } else {
      detail = DESCRIPTIONS[target.id];
    }
  }

  const recipient = target && (target.team || (
    ['plusOne', 'plusTwo', 'shield'].includes(target.id) ? team : opponent
  ));
  const shot = { team, blocked, timedOut, detail };
  if (target) Object.assign(shot, { targetId: target.id, recipient });
  if (impact) shot.impact = impact;
  (match.history ??= []).push(shot);
  match.turn = match.layout.every(id => match.removed?.[id]) || (!player.arrows && !rival.arrows)
    ? ''
    : rival.arrows ? opponent : team;
  return shot;
}

export const lastShot = game => game.history?.at(-1);
export const animationMs = shot => (shot.impact ? SETTINGS.flightMs : 0) + SETTINGS.impactMs;

export function applyAction(current, role, action, now, timestamp) {
  const { phase, at, seq, turn } = current;
  const shot = lastShot(current);
  const next = { ...current, seq: seq + 1 };
  switch (action.type) {
    case 'introReady':
      if (phase !== 'intro' || !TEAMS.includes(role) || current.introReady?.[role]) return;
      if (current.introReady?.[opponentOf(role)]) {
        return { ...next, introReady: null, phase: 'aim', at: timestamp };
      }
      return { ...next, introReady: { [role]: true } };
    case 'shoot':
    case 'timeout': {
      if (phase !== 'aim') return;
      const expired = now >= at + SETTINGS.turnMs;
      const timeout = action.type === 'timeout';
      if (timeout ? !expired : expired || now < at || turn !== role) return;
      const game = structuredClone(next);
      resolveShot(game, timeout ? { timedOut: true } : action);
      return { ...game, phase: 'resolving', at: timestamp };
    }
    case 'advance':
      if (phase !== 'resolving' || now < at + animationMs(shot)) return;
      if (shot.targetId) return { ...next, phase: 'notice' };
      break;
    case 'continue':
      if (phase !== 'notice' || shot.recipient !== role) return;
      break;
    case 'again':
      if (phase !== 'ended' || current.again?.[role]) return;
      if (current.again?.[opponentOf(role)]) {
        const names = Object.fromEntries(TEAMS.map(team => [team, current.players[team].name]));
        return createMatch(names, timestamp, action.layout, seq + 1, current.round + 1, action.firstTurn);
      }
      return { ...next, again: { [role]: true } };
    default:
      return;
  }
  return { ...next, phase: turn ? 'aim' : 'ended', at: timestamp };
}
