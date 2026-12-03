"use strict";

const config = {
  maxSpins: 10,
  kmitUrl: "",
  gages: [
    { id: "01", label: "Strip", text: "take off an item of clothing" },
    { id: "02", label: "Nothing", text: "nothing to be done, try again" },
    { id: "03", label: "Spank", text: "Spank x10." },
    { id: "04", label: "Masturbate", text: "Masturbate 30s." },
    { id: "05", label: "Hit", text: "hit your sex 10x." },
    { id: "06", label: "Camera on", text: "eep your camera on until the end of the game," },
    { id: "07", label: "Position", text: "Get into the position that each spectator asks of you." },
    { id: "08", label: "Strip", text: "take off an item of clothing" },
    { id: "09", label: "Masturbate", text: "Masturbate 60s." },
    { id: "10", label: "Spank", text: "Spank x20." },
    { id: "11", label: "Obey", text: "Obey the players at the end of the game, for 5 minutes." },
    { id: "12", label: "Nipples", text: "caresses your nipples for 30s" },
    { id: "13", label: "Position", text: "Get into the position that each spectator asks of you." },
    { id: "14", label: "Strip", text: "take off an item of clothing" },
    { id: "15", label: "Spectator", text: "choose a spectator who will have to get naked" },
    { id: "16", label: "Naked", text: "Get completely naked right away." },
    { id: "17", label: "Masturbate", text: "Masturbate 30s." },
    { id: "18", label: "Hit", text: "hit your sex x20" },
    { id: "19", label: "Lucky", text: "Spectators, it’s your turn! 30 seconds of masturbation." },
    { id: "20", label: "Strip", text: "take off an item of clothing." },
  ],
};

const storageKey = "playbattle.lucky-wheel.test-v2";
const credits = {
  available() {
    return typeof navigator.locks?.request === "function";
  },

  read() {
    const saved = localStorage.getItem(storageKey);
    if (saved === null) return { used: 0, lastId: null };

    const state = JSON.parse(saved);
    if (!state || !Number.isInteger(state.used) || state.used < 1 ||
        state.used > config.maxSpins || !config.gages.some(gage => gage.id === state.lastId)) {
      throw new Error("État des crédits invalide");
    }
    return state;
  },

  reserve(drawGage) {
    // La lecture et l'écriture restent dans le même verrou exclusif.
    return navigator.locks.request(storageKey, () => {
      const current = this.read();
      if (current.used >= config.maxSpins) return { accepted: false, state: current };

      const state = { used: current.used + 1, lastId: drawGage().id };
      localStorage.setItem(storageKey, JSON.stringify(state));
      return { accepted: true, state };
    });
  },
};

const wheel = document.querySelector("#wheel");
const spinButton = document.querySelector("#spin");
const counter = document.querySelector("#counter");
const meter = document.querySelector("#meter");
const message = document.querySelector("#message");
const result = document.querySelector("#result");
const resultTitle = document.querySelector("#result-title");
const resultText = document.querySelector("#result-text");
const kmit = document.querySelector("#kmit");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

const fullTurn = 360;
const sectorAngle = fullTurn / config.gages.length;
const palette = ["#f9bd67", "#e9a2d9", "#a9c2ff", "#82ddc0", "#faabb4"];
let rotation = 0;
let busy = false;

function normalize(angle) {
  return ((angle % fullTurn) + fullTurn) % fullTurn;
}

function drawGage() {
  // Rejeter la queue de la plage évite le biais du modulo.
  const sample = new Uint32Array(1);
  const count = config.gages.length;
  const limit = 2 ** 32 - (2 ** 32 % count);
  do {
    crypto.getRandomValues(sample);
  } while (sample[0] >= limit);

  return config.gages[sample[0] % count];
}

function buildWheel() {
  const stops = config.gages.map((gage, index) => {
    const label = document.createElement("span");
    const words = document.createElement("span");
    label.className = "sector-label";
    label.style.setProperty("--angle", `${index * sectorAngle - 90}deg`);
    words.textContent = gage.label;
    label.append(words);
    wheel.append(label);
    return `${palette[index % palette.length]} ${index * sectorAngle}deg ${(index + 1) * sectorAngle}deg`;
  });
  // Le premier secteur est centré à midi, comme le pointeur.
  wheel.style.background = `conic-gradient(from ${-sectorAngle / 2}deg, ${stops.join(", ")})`;
  orientLabels();
}

function orientLabels() {
  [...wheel.children].forEach((label, index) => {
    const angle = normalize(index * sectorAngle - 90 + rotation);
    label.classList.toggle("flipped", angle > 90 && angle < 270);
  });
}

function setRotation(angle) {
  rotation = normalize(angle);
  wheel.style.transform = `rotate(${rotation}deg)`;
  orientLabels();
}

function angleFor(id) {
  return normalize(-config.gages.findIndex(gage => gage.id === id) * sectorAngle);
}

async function animateTo(id) {
  const target = angleFor(id);
  if (!reducedMotion.matches && typeof wheel.animate === "function") {
    const destination = rotation + 5 * fullTurn + normalize(target - rotation);
    const animation = wheel.animate(
      [{ transform: `rotate(${rotation}deg)` }, { transform: `rotate(${destination}deg)` }],
      { duration: 4200, easing: "cubic-bezier(.12,.65,.15,1)", fill: "forwards" }
    );

    try {
      await animation.finished;
    } finally {
      setRotation(target);
      animation.cancel();
    }
  } else {
    setRotation(target);
  }
}

function showCredits(state) {
  const remaining = config.maxSpins - state.used;
  counter.textContent = `Spins remaining : ${remaining}/${config.maxSpins}`;
  meter.value = remaining;
  spinButton.disabled = busy || remaining === 0 || !credits.available();
}

function renderSavedState(displayId) {
  try {
    const state = credits.read();
    showCredits(state);
    const lastId = displayId ?? state.lastId;
    result.hidden = lastId === null;
    if (!result.hidden) {
      const gage = config.gages.find(item => item.id === lastId);
      setRotation(angleFor(gage.id));
      resultTitle.textContent = gage.label;
      resultText.textContent = gage.text;
    }

    if (state.used === config.maxSpins) {
      message.textContent = "Les 10 lancers ont été utilisés.";
    } else if (!credits.available()) {
      message.textContent = "Les lancers nécessitent un navigateur récent sur HTTPS ou localhost.";
    } else {
      message.textContent = "";
    }
  } catch {
    counter.textContent = "Spins remaining : indisponibles";
    meter.value = 0;
    spinButton.disabled = true;
    message.textContent = "Le stockage des lancers est inaccessible.";
  }
}

async function spin() {
  if (busy || spinButton.disabled) return;
  busy = true;
  spinButton.disabled = true;
  let reservation;
  try {
    reservation = await credits.reserve(drawGage);
    if (reservation.accepted) {
      showCredits(reservation.state);
      result.hidden = true;
      message.textContent = "La roue tourne…";
      await animateTo(reservation.state.lastId);
    }
  } catch {
    // Le résultat sauvegardé reste disponible si l'animation est interrompue.
  } finally {
    busy = false;
    renderSavedState(reservation?.accepted ? reservation.state.lastId : null);
    if (!reservation && !spinButton.disabled) {
      message.textContent = "Le lancer a échoué. Réessaie.";
    }
  }
}

function configureKmit() {
  if (!config.kmitUrl.trim()) return;
  try {
    const url = new URL(config.kmitUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") return;
    kmit.href = url.href;
    kmit.removeAttribute("aria-disabled");
    kmit.removeAttribute("aria-describedby");
    document.querySelector("#kmit-note").hidden = true;
  } catch {
    // Une URL invalide laisse le lien désactivé.
  }
}

const ui = Object.fromEntries(['create','share','new','quit','session-status'].map(id=>[id,document.getElementById(id)]));
const params=new URLSearchParams(location.search);
let code=params.get('watch')||sessionStorage.getItem('wheel.host')||'', spectator=!!params.get('watch'), api,db,stop,presence,disconnect,remoteState=null,seen=0,connected=false;
const empty={used:0,lastId:null};
const playerName = localStorage.getItem("profilConnecte");

if (!playerName) {
    window.location.replace("../index.htm");
    throw new Error("Login required");
}
function status(t){ui['session-status'].textContent=t}
function showState(state){if (busy) {
    result.hidden = true;
    spinButton.disabled = true;
    return;
}showCredits(state);if(spectator||!connected&&code)spinButton.disabled=true;result.hidden=!state.lastId;if(state.lastId){const g=config.gages.find(x=>x.id===state.lastId);if(g){setRotation(angleFor(g.id));resultTitle.textContent=g.label;resultText.textContent=g.text}}}
function video(){if(!code)return;config.kmitUrl='https://kmeet.infomaniak.com/playbattle-wheel-'+code;configureKmit()}
async function firebase(){if(api)return;const [a,d]=await Promise.all([import('https://www.gstatic.com/firebasejs/12.14.0/firebase-app.js'),import('https://www.gstatic.com/firebasejs/12.14.0/firebase-database.js')]);api=d;db=d.getDatabase(a.initializeApp({databaseURL:'https://memory-sytle-default-rtdb.europe-west1.firebasedatabase.app',projectId:'memory-sytle'},'lucky-wheel'))}
function path(suffix=''){return api.ref(db,'luckyWheel/'+code+suffix)}
async function join(){await firebase();const snap=await api.get(path());if(!snap.exists())throw Error('Game not found or already ended');connected=true;ui.create.hidden=true;ui.share.hidden = true;ui.new.hidden=spectator;video();if(spectator){presence=api.push(path('/spectateurs'));disconnect=api.onDisconnect(presence);await disconnect.remove();await api.set(presence,true)}stop=api.onValue(path(),async snap=>{const v=snap.val();if(!v){connected=false;spinButton.disabled=true;status('Game Ended');
  if (spectator) {
    result.hidden = true;
    message.textContent = "The player has ended the game.";
    message.style.color = "#ffd166";
    message.style.fontSize = "24px";
    message.style.fontWeight = "bold";
    kmit.hidden = true;
}
return}
const state=v.spin||empty;remoteState=state;status(`${spectator?'Spectateur':'Partie '+code} · ${Object.keys(v.spectateurs||{}).length} spectateur(s)`);if(state.used>seen&&state.lastId){seen=state.used;busy=true;spinButton.disabled=true;result.hidden=true;await animateTo(state.lastId);busy=false}else seen=state.used;showState(remoteState)},e=>{connected=false;spinButton.disabled=true;status(e.message)})}
async function create(){ui.create.disabled=true;try{await firebase();const room=api.push(api.ref(db,'luckyWheel'));code=room.key;
  await api.set(room, {
    createdAt: api.serverTimestamp(),
    joueur: playerName,
    spin: empty
});
await api.onDisconnect(room).remove();
sessionStorage.setItem('wheel.host',code);seen=0;await join()}catch(e){code='';
  status('Unable to create game: ' + e.message);
ui.create.hidden = false;}finally{ui.create.disabled=false}}
async function remoteSpin() {
    if (busy || spectator || !connected) return;

    busy = true;
    spinButton.disabled = true;
    result.hidden = true;

    const gameCode = code;

    try {
        const id = drawGage().id;

        const reservation = await api.runTransaction(
            path(),
            room => {
                if (!room) return;

                const v = room.spin || empty;

                if (v.used >= config.maxSpins) return;

                room.spin = {
                    used: v.used + 1,
                    lastId: id
                };

                return room;
            },
            { applyLocally: false }
        );

        if (!reservation.committed) {
            busy = false;
            if (remoteState) showState(remoteState);
            return;
        }

        const room = reservation.snapshot.val();

        if (
            room.spin.used === config.maxSpins &&
            Object.keys(room.spectateurs || {}).length > 0
        ) {
            try {
                await api.runTransaction(
                    api.ref(db, "stats/luckyWheel"),
                    stats => {
                        stats = stats || {};
                        stats.completedRooms = stats.completedRooms || {};

                        if (stats.completedRooms[gameCode]) return;

                        stats.completedRooms[gameCode] = true;
                        stats.completedGames =
                            (stats.completedGames || 0) + 1;

                        return stats;
                    },
                    { applyLocally: false }
                );
            } catch (error) {
                console.error("Lucky Wheel stats:", error);
            }
        }

    } catch (e) {
        busy = false;
        status("Spin failed: " + e.message);
        if (remoteState) showState(remoteState);
    }
}
async function leave(){if(stop)stop();if(presence){await api.remove(presence);await disconnect.cancel()}else if(code&&connected&&!spectator)await api.remove(path());sessionStorage.removeItem('wheel.host')}
ui.create.hidden = true;
ui.create.onclick = create;
ui.share.onclick=async()=>{const u=new URL(location.href);u.search='';u.searchParams.set('watch',code);try{await navigator.clipboard.writeText(u.href);status('Lien spectateur copié')}catch{status('Lien spectateur : '+u.href)}};
ui.new.onclick=async()=>{if(!confirm('Recommencer avec 10 lancers ?'))return;try{await leave();localStorage.removeItem(storageKey);location.href=location.pathname}catch(e){status(e.message)}};
ui.quit.onclick=async()=>{try{await leave();location.href='../index.htm'}catch(e){status('Impossible de fermer la partie : '+e.message)}};
buildWheel();if(code){spinButton.disabled=true;status('Connecting…');join().catch(e=>{status(e.message);spinButton.disabled=true;ui.new.hidden=spectator})}else{renderSavedState();
  status('Creating game...');
create();}
spinButton.addEventListener('click',()=>code?remoteSpin():spin());window.addEventListener('storage',e=>{if(!code&&!busy&&(e.key===storageKey||e.key===null))
  renderSavedState()}
);

  
