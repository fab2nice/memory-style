import {initializeApp} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-app.js';
import {getDatabase,ref,push,get,set,remove,onDisconnect,onValue,runTransaction,serverTimestamp} from 'https://www.gstatic.com/firebasejs/12.14.0/firebase-database.js';
const name=localStorage.getItem('profilConnecte');
if(!name){location.replace('../index.htm');throw Error('Login required');}
const db=getDatabase(initializeApp({databaseURL:'https://memory-sytle-default-rtdb.europe-west1.firebasedatabase.app',projectId:'memory-sytle'}));
const $=id=>document.getElementById(id);
const join=new URLSearchParams(location.search).get('join');
let room,disconnect,stop,leaving=false,member=false,engine,latest,offset=0;
onValue(ref(db,".info/serverTimeOffset"),s=>offset=s.val()||0);
const clock=()=>Date.now()+offset;
const token=crypto.randomUUID();
function status(s){$('status').textContent=s;}
$('quit').onclick=async()=>{if(leaving)return;leaving=true;try{if(member){await remove(room);await disconnect?.cancel();}stop?.();location.href='../index.htm';}catch(e){leaving=false;status('Unable to quit: '+e.message);}};
async function connect(){
 $('quit').disabled=true;
 try{
 if(join){if(!/^[-\w]{1,100}$/.test(join))throw Error('Invalid game code');room=ref(db,'beerPong/'+join);
 await get(room);
 const result=await runTransaction(room,v=>{if(!v)return null;if(v.status!=='waiting'||v.guest||v.host?.name===name)return;return {...v,guest:{name,token},status:'ready'};},{applyLocally:false});
 if(!result.committed||result.snapshot.val()?.guest?.token!==token)throw Error('Game unavailable or already full');member=true;
 }else{room=push(ref(db,'beerPong'));disconnect=onDisconnect(room);await disconnect.remove();await set(room,{host:{name,token},status:'waiting',createdAt:serverTimestamp()});member=true;}
 if(join){disconnect=onDisconnect(room);await disconnect.remove();}
 stop=onValue(room,s=>{const v=s.val();if(!v){member=false;if(engine){engine.ended();return;} $('video').disabled=true;$('start').disabled=true;status('Game ended or opponent disconnected.');return;} if(engine){engine.receive(v.game);return;} $('host').textContent=v.host.name;$('guest').textContent=v.guest?.name||'Waiting...';$('video').disabled=false;latest=v; if(v.status==='playing'){openGame(v);return;} $('start').disabled=!(v.status==='ready'&&v.host.token===token);status(v.guest?'Both players connected. Ready to play!':'Waiting for an opponent...');},e=>status(e.message));
 $('video').onclick=()=>window.open('https://kmeet.infomaniak.com/playbattle-beerpong-'+room.key,'_blank','noopener,noreferrer');
 }catch(e){if(member){try{await remove(room);await disconnect?.cancel();member=false;}catch{}}status(e.message);}finally{$('quit').disabled=false;}
}
$('start').onclick=async()=>{if(!latest||latest.host.token!==token)return; $('start').disabled=true;try{const mod=await import('./beerpong.js');const game=mod.initial(latest.host.name,latest.guest.name,clock()+1000);await runTransaction(room,v=>v?.status==='ready'&&v.host.token===token?{...v,status:'playing',game}:undefined,{applyLocally:false});}catch(e){status(e.message);$('start').disabled=false;}};
let opening=false;
async function openGame(v){if(opening)return;opening=true;try{const mod=await import('./beerpong.js');const role=v.host.token===token?0:v.guest?.token===token?1:-1;if(role<0)throw Error('Not a player');const quit=$('quit').onclick,video=$('video').onclick;document.querySelector('main').replaceWith($('local-game-template').content.cloneNode(true));engine=mod.mount({role,clock,video,quit,commit:async(seq,change)=>{const r=await runTransaction(room,r=>{if(r?.status!=='playing'||r.game.seq!==seq||(role===0?r.host.token:r.guest?.token)!==token)return;const g=change(r.game);return g?{...r,game:g}:undefined;},{applyLocally:false});// Only the client whose winning shot was committed counts the game.
const game=r.snapshot.val()?.game;
if(r.committed && game?.stage==='popup' && game.winner===role && game.players?.[1-role]?.remaining===0){
  try{await runTransaction(ref(db,'stats/beerPong'),count=>(typeof count==='number'?count:0)+1,{applyLocally:false});}
  catch(e){console.error('Beer Pong statistics update failed:',e);}
}
return r.committed;}});engine.receive(latest.game);}catch(e){alert(e.message);location.href='../index.htm';}}
connect();
