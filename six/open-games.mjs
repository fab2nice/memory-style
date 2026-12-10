import { equalTo, onValue, orderByChild, query, ref } from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-database.js';
import { ROOM_PATH, openGameEntry } from './match.mjs';

// Future PlayBattle home integration. callback receives display-ready entries on every change.
export function watchOpenSixGames(db, callback, onError) {
  const waiting = query(ref(db, ROOM_PATH), orderByChild('status'), equalTo('waiting'));
  return onValue(waiting, snapshot => {
    const entries = [];
    snapshot.forEach(child => {
      const entry = openGameEntry(child.key, child.val());
      if (entry) entries.push(entry);
    });
    callback(entries);
  }, onError);
}
