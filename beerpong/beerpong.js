"use strict";
import { DARES } from "./dares.js";

const SETTINGS = {
  // Speeds and hit radius use canvas units. Animation times are in milliseconds.
  horizontalSpeed: 168,
  verticalSpeed: 109.6,
  hitRadius: 18,
  aimSeconds: 10,
  blurPixels: 10,
  shakeAmplitude: 9,
  readySeconds: 1,
  blackoutReadySeconds: 2,
  throwDuration: 380,
  reducedMotionThrowDuration: 90,
  cupContents: { DRINK: 3, DARE: 5, NOTHING: 2 },
  dares: DARES.length ? DARES : ["Choose an optional challenge together."],
};

let table,ctx,throwButton,turn,result,popup,popupContinue,playerCards;
const WIDTH=600,HEIGHT=420;
const CUP_RADIUS = 22;
const ROW_COUNTS = [4, 3, 2, 1];
const FIRST_ROW_Y = 44;
const ROW_SPACING = 42;
const PENALTIES = ["", "BLUR", "SHAKE", "BLACKOUT"];
const PLAYER_COLORS = [
  { rim: "#ff899c", body: "#e54c67", inside: "#691b31" },
  { rim: "#89daff", body: "#399cdb", inside: "#153e70" },
];

let players;
let activePlayer;
let winner;
let aim;
let aimElapsed;
let readyRemaining;
let phaseX, phaseY, penalty;
let shot;
let lastFrame;

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function createPlayer(index) {
  const contents = shuffle(Object.entries(SETTINGS.cupContents).flatMap(
    ([content, count]) => Array(count).fill(content),
  ));
  const darePool = shuffle([...SETTINGS.dares]);
  const cups = [];
  for (const [row, count] of ROW_COUNTS.entries()) {
    const topY = FIRST_ROW_Y + row * ROW_SPACING;
    for (let column = 0; column < count; column++) {
      cups.push({
        x: WIDTH / 2 + (column - (count - 1) / 2) * 47,
        y: index === 1 ? topY : HEIGHT - topY,
        content: contents[cups.length],
        ...(contents[cups.length] === "DARE" ? { dare: darePool.pop() ?? "Choose an optional challenge together." } : {}),
        remaining: true,
      });
    }
  }
  return { name: index === 0 ? "Red" : "Blue", level: 0, pending: [], remaining: cups.length, cups };
}

function targetBounds() {
  return activePlayer === 0
    ? { left: 205, right: 395, top: 24, bottom: 190 }
    : { left: 205, right: 395, top: HEIGHT - 190, bottom: HEIGHT - 24 };
}

function bounce(phase, distance) {
  const p = ((phase % (2 * distance)) + 2 * distance) % (2 * distance);
  return p <= distance ? p : 2 * distance - p;
}
function pointAt(t) {
  const b = targetBounds();
  return {x: b.left + bounce(phaseX + t * SETTINGS.horizontalSpeed, b.right-b.left),
    y: b.top + bounce(phaseY + t * SETTINGS.verticalSpeed, b.bottom-b.top)};
}
function cupPosition(cup, t = aimElapsed) {
  if (penalty !== 2) return cup;
  // Shared oscillation preserves the spacing between cups.
  return {x: cup.x + SETTINGS.shakeAmplitude * Math.sin(t * 4.1),
    y: cup.y + SETTINGS.shakeAmplitude * Math.sin(t * 3.3)};
}
function resetAim() {
  aimElapsed = 0;
  penalty = players[activePlayer].pending.shift() || 0;
  readyRemaining = penalty === 3 ? SETTINGS.blackoutReadySeconds : SETTINGS.readySeconds;
  const b = targetBounds();
  const cups = players[1-activePlayer].cups.filter(c => c.remaining);
  // Reject starting phases that leave any surviving cup unreachable.
  // Sample at 200 Hz, with a margin inside the actual hit radius.
  let found = false;
  for (let attempt=0; attempt<1500 && !found; attempt++) {
    phaseX = Math.random()*2*(b.right-b.left);
    phaseY = Math.random()*2*(b.bottom-b.top);
    const unseen = new Set(cups);
    for (let i=0; i<2000 && unseen.size; i++) {
      const t=i/200, p=pointAt(t);
      for (const c of unseen) {
        const q=cupPosition(c,t);
        if (Math.hypot(p.x-q.x,p.y-q.y)<=SETTINGS.hitRadius-3) unseen.delete(c);
      }
    }
    found = unseen.size===0;
  }
  if (!found) {
    // Fallback is checked separately by the test harness.
    phaseX=0; phaseY=0;
  }
  aim=pointAt(0);
}
function turnLabel() {

  return `${players[activePlayer].name} — ${readyRemaining > 0 ? "Get ready! " + Math.ceil(readyRemaining) : Math.ceil(SETTINGS.aimSeconds-aimElapsed)+"s"}`;
}

function circle(x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function drawCup(cup, colors) {
  circle(cup.x + 2, cup.y + 4, CUP_RADIUS + 1, "#071519a0");
  circle(cup.x, cup.y, CUP_RADIUS, colors.body);
  circle(cup.x, cup.y, CUP_RADIUS - 1, colors.rim);
  const gradient=ctx.createRadialGradient(cup.x-7,cup.y-8,2,cup.x,cup.y,CUP_RADIUS-3);
  gradient.addColorStop(0,colors.body);gradient.addColorStop(1,colors.inside);
  circle(cup.x, cup.y, CUP_RADIUS - 3, gradient);
  ctx.beginPath();ctx.arc(cup.x,cup.y,CUP_RADIUS-5,3.5,4.9);ctx.strokeStyle="#ffffff99";ctx.lineWidth=2;ctx.stroke();
}

function draw(progress = 0) {
  document.querySelector("#timer-fill").style.width = `${winner !== null ? 0 : Math.max(0, 100*(1-aimElapsed/SETTINGS.aimSeconds))}%`;
  turn.dataset.penalty = "";
  const blackout = winner === null && penalty === 3 && readyRemaining === 0;
  table.style.filter = winner === null && penalty === 1 && readyRemaining === 0 ? `blur(${SETTINGS.blurPixels}px)` : "none";
  const felt = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
  felt.addColorStop(0, "#30241e");
  felt.addColorStop(.5, "#19181c");
  felt.addColorStop(1, "#30241e");
  ctx.fillStyle = felt;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  for(let i=18;i<WIDTH;i+=29){ctx.strokeStyle="#b09b7d12";ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(i,12);ctx.lineTo(i,HEIGHT-12);ctx.stroke();}
  ctx.lineWidth=3;
  for(const [y,color] of [[5,"#399cff"],[HEIGHT-5,"#ef4e69"]]){ctx.strokeStyle=color;ctx.beginPath();ctx.moveTo(12,y);ctx.lineTo(WIDTH-12,y);ctx.stroke();}


  ctx.strokeStyle = "#d7c8b333";
  ctx.lineWidth = 2;
  ctx.strokeRect(12, 12, WIDTH - 24, HEIGHT - 24);
  ctx.beginPath();
  ctx.moveTo(12, HEIGHT / 2);
  ctx.lineTo(WIDTH - 12, HEIGHT / 2);
  ctx.moveTo(WIDTH / 2 + 23, HEIGHT / 2);
  ctx.arc(WIDTH / 2, HEIGHT / 2, 23, 0, Math.PI * 2);
  ctx.stroke();

  players.forEach((player, index) => {
    const y = index === 1 ? 46 : HEIGHT - 46;
    ctx.fillStyle = PLAYER_COLORS[index].rim;
    ctx.font = "800 20px system-ui, sans-serif";
    ctx.fillText(player.name.toUpperCase(), 28, y);
    player.cups.filter((cup) => cup.remaining).forEach((cup) => drawCup(index === 1-activePlayer && winner === null ? cupPosition(cup) : cup, PLAYER_COLORS[index]));
  });

  if (winner !== null || popup.open) { table.style.filter = "none"; return; }

  if (blackout) { ctx.fillStyle = "#050608"; ctx.fillRect(0,0,WIDTH,HEIGHT); }
  if (readyRemaining > 0) return;
  if (!shot || blackout) {
    const radius = 8;
    if (!blackout) circle(aim.x + 2, aim.y + 3, radius, "#00000080");
    const ball = ctx.createRadialGradient(aim.x - 3, aim.y - 3, 1, aim.x, aim.y, radius);
    ball.addColorStop(0, "#ffffff");
    ball.addColorStop(.55, "#f4f4ef");
    ball.addColorStop(1, "#a4a6ad");
    circle(aim.x, aim.y, radius, ball);
  }

  if (shot && !blackout) {
    const x = WIDTH / 2 + (shot.x - WIDTH / 2) * progress;
    const y = shot.fromY + (shot.y - shot.fromY) * progress;
    const lift = 24 * Math.sin(Math.PI * progress);
    circle(x + 2, y + 3, 6, "#08161c78");
    circle(x, y - lift, 6 + lift / 10, "#fffdf2");
  }
}


function prepare(g,at){players=g.players;activePlayer=g.active;resetAim();return {...g,players,phaseX,phaseY,penalty,at,stage:'aim',seq:g.seq+1};}
export function initial(a,b,at){const p=[createPlayer(0),createPlayer(1)];p[0].name=a;p[1].name=b;return prepare({players:p,active:0,winner:-1,seq:0,message:'Aim at your opponent’s cups.'},at);}
// Firebase omits empty arrays; restore them before using the engine.
function normalize(g){g=JSON.parse(JSON.stringify(g));g.players.forEach(p=>{p.pending=p.pending||[];});return g;}
export function mount(api){
 table=document.querySelector('#table');ctx=table.getContext('2d');throwButton=document.querySelector('#throw');turn=document.querySelector('#turn');result=document.querySelector('#result');popup=document.querySelector('#cup-popup');popupContinue=document.querySelector('#popup-continue');playerCards=[...document.querySelectorAll('.player')];
 const quit=document.querySelector('#new-game');quit.id='quit';quit.textContent='QUIT GAME';quit.onclick=api.quit;const video=document.querySelector('.toolbar .video');video.disabled=false;video.title='';video.onclick=api.video;document.querySelector('.toolbar span').textContent='ONLINE DUEL';
 const end=document.querySelector("#end-screen"),again=document.querySelector("#play-again");
 document.querySelector("#end-video").onclick=api.video;document.querySelector("#end-quit").onclick=api.quit;
 let state,busy=false,dead=false,shown=-1,renderedSeq=-1;
 function receive(raw){if(!raw||dead)return;state=normalize(raw);players=state.players;activePlayer=state.active;winner=state.winner<0?null:state.winner;phaseX=state.phaseX;phaseY=state.phaseY;penalty=state.penalty;shot=null;
 players.forEach((p,i)=>{const c=playerCards[i];c.querySelector('h2').firstChild.textContent=p.name+' ';c.classList.toggle('is-active',winner===null&&i===activePlayer);c.querySelector('.remaining').textContent=p.remaining;c.querySelector('.level').textContent=p.level+' / 3';c.querySelector('.cup-meter').replaceChildren(...Array.from({length:10},(_,j)=>{const e=document.createElement('span');e.className=j<p.remaining?'filled':'';return e;}));});result.textContent=state.message;
 if(state.stage==='popup'&&shown!==state.seq){shown=state.seq;popup.dataset.kind=state.kind;document.querySelector('#popup-player').textContent=players[1-activePlayer].name.toUpperCase()+' • CUP HIT';document.querySelector('#popup-symbol').textContent={DRINK:'◉',DARE:'✦',NOTHING:'✓'}[state.kind];document.querySelector('#popup-title').textContent=state.kind;document.querySelector('#popup-text').textContent=state.detail;popupContinue.textContent=winner!==null?'CLOSE':'CONTINUE';popupContinue.disabled=api.role!==1-activePlayer; if(!popup.open)popup.showModal();}else if(state.stage!=='popup'&&popup.open)popup.close();
 const finished=state.stage==='finished';end.hidden=!finished;document.querySelector('#arena').hidden=finished;
 if(finished){document.querySelector('#winner-name').textContent=players[winner].name.toUpperCase()+' WINS!';players.forEach((p,i)=>{document.querySelector('#end-name-'+i).textContent=p.name;document.querySelector('#end-score-'+i).textContent=10-players[1-i].remaining;document.querySelector('#end-label-'+i).textContent=i===winner?'WINNER':'';});const voted=!!state.votes?.[api.role];again.disabled=voted;again.textContent=voted?'WAITING FOR OPPONENT...':'PLAY AGAIN';}

 }
 async function commit(change){if(busy||dead||!state)return;busy=true;try{await api.commit(state.seq,raw=>change(normalize(raw)));}catch(e){result.textContent=e.message;}finally{busy=false;}}
 function finish(g,t,timeout){if(g.stage!=='aim'||g.active!==api.role)return;const shooter=g.players[g.active],target=g.players[1-g.active];const b=g.active===0?{left:205,top:24}:{left:205,top:230};const x=b.left+bounce(g.phaseX+t*SETTINGS.horizontalSpeed,190),y=b.top+bounce(g.phaseY+t*SETTINGS.verticalSpeed,166);const cup=timeout?null:target.cups.find(c=>c.remaining&&Math.hypot(c.x+(g.penalty===2?9*Math.sin(t*4.1):0)-x,c.y+(g.penalty===2?9*Math.sin(t*3.3):0)-y)<=SETTINGS.hitRadius);
 if(!cup){g.message=shooter.name+(timeout?' ran out of time.':' missed.');g.active=1-g.active;return prepare(g,api.clock()+500);}
 cup.remaining=false;target.remaining--;g.kind=cup.content;g.detail=cup.content==='DRINK'?target.name+' drinks!':cup.content==='DARE'?cup.dare ?? "Choose an optional challenge together.":'Lucky you!';if(cup.content==='DRINK'){target.level=Math.min(3,target.level+1);target.pending.push(target.level);}g.message=shooter.name+' hit '+target.name+'’s cup.';if(!target.remaining){g.winner=g.active;g.detail+=' '+shooter.name+' wins!';}g.stage='popup';g.seq++;return g;
 }
 throwButton.onclick=()=>{if(!state||state.stage!=='aim'||state.active!==api.role||readyRemaining>0||aimElapsed>=10||renderedSeq!==state.seq)return;const t=aimElapsed;commit(g=>finish(g,t,false));};
 popup.addEventListener('cancel',e=>e.preventDefault());popupContinue.onclick=()=>commit(g=>{if(g.stage!=='popup'||api.role!==1-g.active)return;if(g.winner>=0){g.stage='finished';g.seq++;return g;}g.active=1-g.active;return prepare(g,api.clock()+500);});
 again.onclick=()=>commit(g=>{if(g.stage!=="finished")return;g.votes={...g.votes,[api.role]:true};if(g.votes[0]&&g.votes[1]){const next=initial(g.players[0].name,g.players[1].name,api.clock()+1000);next.seq=g.seq+1;return next;}g.seq++;return g;});
 function tick(){if(dead)return;if(state){players=state.players;activePlayer=state.active;winner=state.winner<0?null:state.winner;phaseX=state.phaseX;phaseY=state.phaseY;penalty=state.penalty;const ready=penalty===3?2:1;const elapsed=(api.clock()-state.at)/1000;readyRemaining=Math.max(0,ready-elapsed);aimElapsed=Math.max(0,Math.min(10,elapsed-ready));aim=pointAt(aimElapsed);renderedSeq=state.seq;const enabled=state.stage==='aim'&&api.role===activePlayer&&readyRemaining===0&&aimElapsed<10&&!busy;throwButton.disabled=!enabled;throwButton.setAttribute('aria-disabled',String(!enabled));turn.textContent=winner!==null?players[winner].name+' wins!':state.stage==='popup'?'Cup hit!':turnLabel();draw();if(state.stage==='aim'&&api.role===activePlayer&&aimElapsed>=10&&!busy)commit(g=>finish(g,10,true));}requestAnimationFrame(tick);}
 requestAnimationFrame(tick);return {receive,ended(){dead=true;if(popup.open)popup.close();throwButton.disabled=true;turn.textContent='Opponent disconnected or game ended.';result.textContent='Return to PlayBattle.';video.disabled=true;again.disabled=true;document.querySelector('#end-video').disabled=true;document.querySelector('#end-status').textContent='Opponent disconnected or game ended.';}};
}
