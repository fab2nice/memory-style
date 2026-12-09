import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-app.js';
import {
  getDatabase, ref, push, get, set, remove, onDisconnect, onValue, runTransaction, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-database.js';
import { applyAction, createMatch, shuffleTargets } from './match.js';
import { artworkReady, mount } from './archery.js';

const name = localStorage.getItem('profilConnecte');
if (!name?.trim()) {
  location.replace('../index.htm');
} else {
  openLobby(name);
}

function openLobby(name) {
  const db = getDatabase(initializeApp({
    databaseURL: 'https://memory-sytle-default-rtdb.europe-west1.firebasedatabase.app',
    projectId: 'memory-sytle'
  }));
  const byId = id => document.getElementById(id);
  const status = message => { byId('status').textContent = message; };
  const join = new URLSearchParams(location.search).get('join');
  const role = join === null ? 'blue' : 'red';
  const token = push(ref(db, 'archeryBattle')).key;
  const options = { applyLocally: false };
  let room;
  let disconnect;
  let unsubscribe;
  let ready;
  let engine;
  let member = false;
  let connected = false;
  let connecting = false;
  let closed = false;
  let leaving = false;
  let starting = false;
  let offset = 0;
  const clock = () => Date.now() + offset;

  function ownsSlot(value) {
    return (role === 'blue' ? value?.host?.token : value?.guest?.token) === token;
  }

  function guestPresent(value) {
    return value?.presence?.[value.guest?.token] === true;
  }

  function renderStart() {
    byId('start').disabled = !(ready && connected && !starting && !closed);
  }

  function closeSession(message) {
    closed = true;
    ready = false;
    renderStart();
    byId('copy').disabled = true;
    unsubscribe?.();
    status(message);
    if (engine) {
      engine.stop();
      const session = byId('session-status');
      session.hidden = false;
      session.textContent = message;
    }
  }

  async function commit(previous, action) {
    if (closed || leaving || !connected) return;
    const requestedAt = clock();
   const result = await runTransaction(room, value => {
      if (closed || leaving || !connected || !ownsSlot(value) || !guestPresent(value)
        || value.status !== 'playing') return;
      const game = value.game;
      // Concurrent rematch votes can both count within the same finished round.
      const currentVote = ['again', 'introReady'].includes(action.type) && game.round === previous.round;
      if (game.seq !== previous.seq && !currentVote) return;
      const next = applyAction(game, role, action, requestedAt, serverTimestamp());
            if (next) return { ...value, game: next };
    }, options);

    if (result.committed) {

      const game = result.snapshot.val()?.game;

      if (game?.phase === 'ended' &&
          previous.phase !== 'ended') {

        const gameId = room.key + '_' + game.round;

        try {

          await runTransaction(ref(db, 'stats'), stats => {

            stats = stats || {};

            stats.archeryCounted = stats.archeryCounted || {};

            if (stats.archeryCounted[gameId]) return;

            stats.archeryBattle =
              (Number(stats.archeryBattle) || 0) + 1;

            stats.archeryCounted[gameId] = true;

            return stats;

          }, options);

        } catch (error) {
          console.error('Archery statistics error:', error);
        }
      }
    }
  }

  function receive(value) {
    if (closed || leaving) return;
    if (!ownsSlot(value)) {
      member = false;
      closeSession('The other player left. Return to PlayBattle to start a new game.');
      return;
    }
    if (value.guest && !guestPresent(value)) {
      closeSession('The other player disconnected. Return to PlayBattle to start a new game.');
      if (role === 'blue') {
        // RED removes its own presence marker. BLUE disposes of the remaining session.
        remove(room).then(() => disconnect.cancel()).then(() => { member = false; }).catch(() => {});
      }
      return;
    }
    if (value.status === 'playing') {
      if (!engine) {
        byId('lobby').hidden = true;
        byId('game').hidden = false;
        engine = mount({ role, clock, commit });
      }
      engine.receive(value.game);
      return;
    }
    byId('host').textContent = value.host.name;
    byId('guest').textContent = value.guest?.name || 'Waiting…';
    ready = role === 'blue' && value.status === 'ready';
    renderStart();
    status(value.guest ? 'Both players connected. Ready to play!' : 'Waiting for an opponent…');
  }

  async function connect() {
    try {
      await artworkReady;
      if (!connected || leaving || closed) return;
      if (role === 'red') {
        if (!/^[-\w]{1,100}$/.test(join)) throw Error('Invalid game code.');
        room = ref(db, 'archeryBattle/' + join);
        const snapshot = await get(room);
        if (snapshot.val()?.version !== 21) throw Error('This Archery Battle invitation is unavailable.');
        // Register cleanup before claiming the slot. A rejected guest can only remove its own marker.
        disconnect = onDisconnect(ref(db, 'archeryBattle/' + join + '/presence/' + token));
        await disconnect.remove();
        if (!connected || leaving || closed) return;
        const result = await runTransaction(room, value => {
          if (!connected || leaving || closed) return;
          if (!value) return null; // Firebase may first call the updater with an empty local cache.
          if (value.version !== 21 || value.status !== 'waiting' || value.guest || value.host.name === name) return;
          return {
            ...value, guest: { name, token }, presence: { [token]: true }, status: 'ready'
          };
        }, options);
        member = result.committed && ownsSlot(result.snapshot.val());
        if (!member) throw Error('Game unavailable, full, or using the same profile.');
      } else {
        room = push(ref(db, 'archeryBattle'));
        disconnect = onDisconnect(room);
        await disconnect.remove();
        if (!connected || leaving || closed) return;
        await set(room, { host: { name, token }, status: 'waiting', version: 21, createdAt: serverTimestamp() });
        member = true;
      }
      if (!connected || leaving || closed) return;
      const url = new URL('./index.html', location.href);
      url.searchParams.set('join', room.key);
      byId('invite').value = url.href;
      byId('copy').disabled = false;
      for (const link of document.querySelectorAll('[data-video]')) {
        link.href = 'https://kmeet.infomaniak.com/playbattle-archery-' + room.key;
      }
      unsubscribe = onValue(room, snapshot => receive(snapshot.val()),
        error => closeSession('Connection error: ' + error.message));
    } catch (error) {
      closeSession(error.message);
      if (connected && !member) disconnect?.cancel().catch(() => {});
    }
  }

  byId('start').onclick = async () => {
    if (!ready || !connected || starting || closed || leaving) return;
    starting = true;
    renderStart();
    const layout = shuffleTargets();
const firstTurn = Math.random() < 0.5 ? 'blue' : 'red';
    try {
      const result = await runTransaction(room, value => {
        if (!connected || leaving || closed || !ownsSlot(value)
          || value.status !== 'ready' || !guestPresent(value)) return;
        const names = { blue: value.host.name, red: value.guest.name };
        return { ...value, status: 'playing', game: createMatch(names, serverTimestamp(), layout, 0, 1, firstTurn) };
      }, options);
      if (!result.committed && !closed) status('The game is no longer ready.');
    } catch (error) {
      status('Unable to start: ' + error.message);
    } finally {
      starting = false;
      renderStart();
    }
  };

  byId('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(byId('invite').value);
      byId('copy').textContent = 'COPIED';
    } catch {
      byId('invite').select();
      status('Copy the invitation link manually.');
    }
  };

  async function quit(event) {
    event.preventDefault();
    if (leaving) return;
    leaving = true;
    engine?.stop();
    renderStart();
    if (member && connected) {
      // If the connection drops during the request, the registered disconnect handles cleanup.
      await Promise.race([
        remove(room).then(() => disconnect.cancel()).catch(() => {}),
        new Promise(resolve => setTimeout(resolve, 1500))
      ]);
    }
    location.href = '../index.htm';
  }

  for (const link of document.querySelectorAll('[data-quit]')) link.onclick = quit;
  onValue(ref(db, '.info/serverTimeOffset'), snapshot => { offset = snapshot.val() || 0; });
  onValue(ref(db, '.info/connected'), snapshot => {
    connected = snapshot.val() === true;
    if (leaving || closed) return;
    if (connected && !connecting) {
      connecting = true;
      connect();
    } else if (!connected && connecting) {
      closeSession('Connection lost. Return to PlayBattle to start a new game.');
    }
  });
}
