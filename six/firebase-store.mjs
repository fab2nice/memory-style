import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-app.js';
import {
  getDatabase, connectDatabaseEmulator, ref, push, get, set, onValue, onDisconnect, runTransaction
} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-database.js';
import { ROOM_PATH, VERSION, applyAction, createRoom, diceEntropy } from './match.mjs';
import { MAX_PLAYERS } from './rules.mjs';

// Enable explicitly only after the PlayBattle database owner approves the production access model.
const ENABLE_PLAYBATTLE = true;
const PLAYBATTLE = {
  projectId: 'memory-sytle',
  databaseURL: 'https://memory-sytle-default-rtdb.europe-west1.firebasedatabase.app'
};
const DEMO_PROJECT = 'demo-playbattle-six';
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

export function openStore(callbacks) {
  const local = LOCAL_HOSTS.includes(location.hostname) && new URLSearchParams(location.search).get('emulator') === '1';
  if (!local && !ENABLE_PLAYBATTLE) throw Error('SIX! online access has not been enabled.');
  const db = getDatabase(initializeApp(local ? {
    projectId: DEMO_PROJECT,
    databaseURL: 'https://' + DEMO_PROJECT + '-default-rtdb.firebaseio.com'
  } : PLAYBATTLE));
  if (local) connectDatabaseEmulator(db, '127.0.0.1', 9000);

  const rooms = ref(db, ROOM_PATH);
  let stopRoom;
  let offset = 0;
  let connected = false;
  const now = () => Date.now() + offset;
  onValue(ref(db, '.info/serverTimeOffset'), snapshot => { offset = snapshot.val() || 0; });
  onValue(ref(db, '.info/connected'), snapshot => {
    connected = snapshot.val() === true;
    callbacks.connection(connected);
  });

  async function transact(roomId, action, actor) {
    if (!connected) throw Error('Connection lost.');
    const entropy = diceEntropy();
    const timestamp = now();
    const result = await runTransaction(ref(db, ROOM_PATH + '/' + roomId), source => {
      if (!connected) return;
      return applyAction(source, action, actor, timestamp, entropy());
    }, { applyLocally: false });
    const room = result.snapshot.val();
    if (result.committed && action.type === 'start' && room?.status === 'playing' && room.launchId) {
      try {
        await runTransaction(ref(db, 'stats'), stats => {
          stats = stats || {};
          stats.sixCounted = stats.sixCounted || {};
          if (stats.sixCounted[room.launchId]) return;
          stats.six = (Number(stats.six) || 0) + 1;
          stats.sixCounted[room.launchId] = true;
          return stats;
        }, { applyLocally: false });
      } catch (error) {
        console.error('SIX! statistics error:', error);
      }
    }
    return room;
  }

  return {
    now,
    async enter(requested, actor) {
      if (!local) {
        const profile = await get(ref(db, 'profils/' + actor.name + '/nickname'));
        if (profile.val() !== actor.name) throw Error('Your PlayBattle profile could not be verified.');
      }
      const room = requested ? ref(db, ROOM_PATH + '/' + requested) : push(rooms);
      const disconnect = onDisconnect(ref(db, ROOM_PATH + '/' + room.key + '/presence/' + actor.token));
      // Register cleanup before claiming membership. A disconnect never deletes the whole room.
      await disconnect.remove();
      if (!connected) throw Error('Connection lost.');
      let value;
      if (requested) {
        value = await transact(room.key, { type: 'join' }, actor);
        if (value?.players?.[actor.id]?.token !== actor.token) {
          await disconnect.cancel();
          if (value?.kicked?.[actor.id]) throw Error('You were removed from this SIX! lobby.');
          if (value && value.version !== VERSION) throw Error('This SIX! lobby is running an earlier version.');
          if (value?.status === 'waiting' && value.playerCount >= MAX_PLAYERS) throw Error('This SIX! lobby is full (6/6 players).');
          if (value?.status === 'playing') throw Error('This SIX! game has already started.');
          if (value?.players?.[actor.id]) throw Error('Your profile is already in this game.');
          throw Error('This SIX! lobby is no longer available.');
        }
      } else {
        value = createRoom(room.key, actor, now());
        await set(room, value);
      }
      stopRoom = onValue(room, snapshot => callbacks.room(snapshot.val()), callbacks.error);
      return room.key;
    },
    transact,
    stop() {
      stopRoom?.();
    }
  };
}
