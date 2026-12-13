// ==========================================
// 【パート1 / 3】ここからコピーして game.js の先頭に貼り付け
// ==========================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import { getAuth, signInAnonymously, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signOut } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import { getFirestore, doc, setDoc, onSnapshot, getDoc, getDocFromServer, updateDoc, increment, collection, query, orderBy, limit, getDocs, deleteDoc, where, runTransaction, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

const firebaseConfig = { apiKey: "AIzaSyB0WCtYTz2ychi5K7WaE1iXjN65VpLwWac", authDomain: "voice-chat-streamer.firebaseapp.com", projectId: "voice-chat-streamer", storageBucket: "voice-chat-streamer.firebasestorage.app", messagingSenderId: "403894004803", appId: "1:403894004803:web:c75b2d63b57f5f4ab978f6" };
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const ROOM_COL = 'rooms_v10'; 
const appIdStr = 'streamer-card-game';

// ★ ここでBGMの基本音量を調整できます（0.0 〜 1.0）
const BGM_VOLUME = 0.5; 

const battleBgm = new Howl({
    src: ["https://dorayakiwalk.github.io/-/audio/Thebugcan'tbefixed.mp3"],
    loop: true,
    volume: BGM_VOLUME,
    html5: false // Web Audio APIを強制してスマホでの音量低下を防ぐ
});
let isBgmMuted = false;
let bgmFadeOutTimer = null;
let bgmRestartTimer = null;
// 'idle' (title not tapped yet) -> 'lobby' (title/lobby/mode select) -> 'battle' -> 'result'
let bgmContext = 'idle';

function clearBgmTimers() {
    if (bgmFadeOutTimer) { clearTimeout(bgmFadeOutTimer); bgmFadeOutTimer = null; }
    if (bgmRestartTimer) { clearTimeout(bgmRestartTimer); bgmRestartTimer = null; }
}

// Title tap (first user gesture): start the same BGM and keep it
// playing through the lobby / mode select. Single Howl instance,
// so this can never double up with the in-game BGM.
function startTitleBgm() {
    if (bgmContext === 'battle' || bgmRestartTimer) return;
    bgmContext = 'lobby';
    if (isBgmMuted || battleBgm.playing()) return;
    clearBgmTimers();
    battleBgm.volume(BGM_VOLUME);
    battleBgm.play();
}
window.ecStartTitleBgm = startTitleBgm;
// Title was tapped before this module finished loading.
if (window.__ecTitleTapped) startTitleBgm();

// Game start: fade the title/lobby BGM out once, then restart the
// same track from the top at the in-game volume/mute setting.
function playBattleBgm() {
    bgmContext = 'battle';
    clearBgmTimers();
    try { if (Howler.ctx && Howler.ctx.state === 'suspended') Howler.ctx.resume(); } catch(e) {}
    if (isBgmMuted) return;
    try { battleBgm.stop(); } catch(e) {}
    battleBgm.volume(BGM_VOLUME);
    battleBgm.play();
}
// ストーリー読み上げ中はBGMを小さくする（止めない）
function duckBgmForStory() {
    bgmContext = 'story';
    if (isBgmMuted) return;
    clearBgmTimers();
    try { if (Howler.ctx && Howler.ctx.state === 'suspended') Howler.ctx.resume(); } catch(e) {}
    if (!battleBgm.playing()) { battleBgm.volume(0.15); battleBgm.play(); }
    else battleBgm.fade(battleBgm.volume(), 0.15, 600);
}

function fadeOutBattleBgm() {
    if (bgmContext === 'result') return;
    bgmContext = 'result';
    if (bgmRestartTimer) { clearTimeout(bgmRestartTimer); bgmRestartTimer = null; }
    if(battleBgm.playing()) {
        battleBgm.fade(battleBgm.volume(), 0, 2000);
        if (bgmFadeOutTimer) clearTimeout(bgmFadeOutTimer);
        bgmFadeOutTimer = setTimeout(() => {
            battleBgm.stop();
            battleBgm.volume(BGM_VOLUME);
            bgmFadeOutTimer = null;
        }, 2000);
    }
}

let currentUser = null, isHost = false, currentRoomId = null, isAnimating = false, currentPhase = 'lobby';
let myHand = [], selectedIndices = [];
let globalSettings = { anyoneCanHost: false, subPasswords: [], adminUid: null, adminPassHash: null, campaigns: [] };
let currentAdminCampId = null; 

let isMainHost = false;
let isSubHost = false;
let authAction = null; 
let isHostPrivilegeMode = false;
let battleResolved = false; 

let isPlayingVsCpu = false; 
let isStoryBattle = false;
let currentCampaign = null;
let currentStoryStage = 0;
let isStoryTyping = false;
let cancelStoryType = false;
let isWaitingForNext = false;
let isStoryTransition = false; 

let currentRoomData = null; 
let pendingSnapshot = null;

let isCloudMode = false;
let currentUserAccount = null;
let coinsSyncedFromCloud = false;

const shiftEncode = (str) => str.split('').map(c => String.fromCharCode(c.charCodeAt(0) + 3)).join('');
const shiftDecode = (str) => str.split('').map(c => String.fromCharCode(c.charCodeAt(0) - 3)).join('');

let globalCardBackUrl = ''; 

function updateAllCardBacks() {
    document.querySelectorAll('.card-back').forEach(el => {
        if (globalCardBackUrl) {
            el.className = "card-back overflow-hidden border border-gray-600";
            el.innerHTML = `<img src="${globalCardBackUrl}" class="absolute inset-0 w-full h-full object-cover">`;
        } else {
            el.className = "card-back flex justify-center items-center";
            el.innerHTML = `<span class="text-gray-500 opacity-50 text-[10px] font-bold rotate-[-45deg] tracking-widest">SET</span>`;
        }
    });
}

const getCardBackHTML = () => {
    const url = globalCardBackUrl;
    if (url) {
        return `<div class="card-back overflow-hidden border border-gray-600"><img src="${url}" class="absolute inset-0 w-full h-full object-cover"></div>`;
    }
    return `<div class="card-back flex justify-center items-center"><span class="text-gray-500 opacity-50 text-[10px] font-bold rotate-[-45deg] tracking-widest">SET</span></div>`;
};

const defaultStats = { hp: 1500, atk: 250, def: 200, spd: 200, rarity: "N", jobClass: "FIGHTER" };
// ★ coins と bp を共通ステータスとして初期化
let myPlayerInfo = { name: '', iconData: null, cardData: null, stats: { ...defaultStats }, coins: 0, bp: 0, clearCounts: {} };
let myCollection = [];

// ==========================================
// ★ グローバルローディング制御関数
// ==========================================
window.showLoading = function(msg = "CONNECTING...") {
    const loader = document.getElementById('global-loader');
    const text = document.getElementById('global-loader-text');
    if (loader && text) {
        text.textContent = msg;
        loader.classList.remove('hidden');
        loader.classList.add('flex');
    }
};
window.hideLoading = function() {
    const loader = document.getElementById('global-loader');
    if (loader) {
        loader.classList.add('hidden');
        loader.classList.remove('flex');
    }
};

const SE = {
    btn: new Audio('https://assets.mixkit.co/active_storage/sfx/2568/2568-preview.mp3'),
    select: new Audio('https://assets.mixkit.co/active_storage/sfx/2573/2573-preview.mp3'),
    open: new Audio('https://assets.mixkit.co/active_storage/sfx/2000/2000-preview.mp3'),
    buff: new Audio('https://assets.mixkit.co/active_storage/sfx/2003/2003-preview.mp3'),
    fire: new Audio('https://assets.mixkit.co/active_storage/sfx/2144/2144-preview.mp3'),
    thunder: new Audio('https://assets.mixkit.co/active_storage/sfx/2156/2156-preview.mp3'),
    water: new Audio('https://assets.mixkit.co/active_storage/sfx/2149/2149-preview.mp3'),
    win: new Audio('https://assets.mixkit.co/active_storage/sfx/2001/2001-preview.mp3'),
    lose: new Audio('https://assets.mixkit.co/active_storage/sfx/2002/2002-preview.mp3'),
    alert: new Audio('https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3'),
    walk: new Audio('https://assets.mixkit.co/active_storage/sfx/2114/2114-preview.mp3'),
    run: new Audio('https://assets.mixkit.co/active_storage/sfx/2113/2113-preview.mp3'),
    water_step: new Audio('https://assets.mixkit.co/active_storage/sfx/2115/2115-preview.mp3'),
    rain: new Audio('https://assets.mixkit.co/active_storage/sfx/2396/2396-preview.mp3'),
    wind: new Audio('https://assets.mixkit.co/active_storage/sfx/2403/2403-preview.mp3'),
    blizzard: new Audio('https://assets.mixkit.co/active_storage/sfx/2400/2400-preview.mp3'),
    glassBreak: new Audio('https://assets.mixkit.co/active_storage/sfx/2686/2686-preview.mp3'),
    glass: new Audio('https://assets.mixkit.co/active_storage/sfx/2686/2686-preview.mp3')
};
const playSE = (name) => {
    if (name === 'thunder') {
        // 雷は合成（mixkitの2156が403で鳴らないため）
        try {
            const AC = window.AudioContext || window.webkitAudioContext;
            window.__ecSeCtx = window.__ecSeCtx || new AC();
            const ac = window.__ecSeCtx; if (ac.state === 'suspended') ac.resume();
            const t0 = ac.currentTime;
            // バリッという放電
            const len1 = Math.floor(ac.sampleRate * 0.18);
            const buf1 = ac.createBuffer(1, len1, ac.sampleRate);
            const d1 = buf1.getChannelData(0);
            for (let j = 0; j < len1; j++) d1[j] = (Math.random() * 2 - 1) * Math.pow(1 - j / len1, 1.5);
            const src1 = ac.createBufferSource(); src1.buffer = buf1;
            const f1 = ac.createBiquadFilter(); f1.type = 'highpass'; f1.frequency.value = 1200;
            const g1 = ac.createGain(); g1.gain.setValueAtTime(0.6, t0); g1.gain.exponentialRampToValueAtTime(0.01, t0 + 0.18);
            src1.connect(f1); f1.connect(g1); g1.connect(ac.destination); src1.start(t0);
            // ゴロゴロという雷鳴
            const len2 = Math.floor(ac.sampleRate * 0.9);
            const buf2 = ac.createBuffer(1, len2, ac.sampleRate);
            const d2 = buf2.getChannelData(0);
            let last = 0;
            for (let j = 0; j < len2; j++) { const w = Math.random() * 2 - 1; last = (last + 0.04 * w) / 1.04; d2[j] = last * 3.2 * Math.pow(1 - j / len2, 1.2); }
            const src2 = ac.createBufferSource(); src2.buffer = buf2;
            const f2 = ac.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = 320;
            const g2 = ac.createGain(); g2.gain.setValueAtTime(0.9, t0 + 0.05); g2.gain.exponentialRampToValueAtTime(0.01, t0 + 0.95);
            src2.connect(f2); f2.connect(g2); g2.connect(ac.destination); src2.start(t0 + 0.05);
        } catch(e) {}
        return;
    }
    if (name === 'run' || name === 'walk') {
        // 足音は合成（mixkitのrunはボールのバウンド音だったため）
        try {
            const AC = window.AudioContext || window.webkitAudioContext;
            window.__ecSeCtx = window.__ecSeCtx || new AC();
            const ac = window.__ecSeCtx; if (ac.state === 'suspended') ac.resume();
            const steps = name === 'run' ? 6 : 4;
            const interval = name === 'run' ? 0.16 : 0.32;
            for (let i = 0; i < steps; i++) {
                const t = ac.currentTime + i * interval;
                const len = Math.floor(ac.sampleRate * 0.07);
                const buf = ac.createBuffer(1, len, ac.sampleRate);
                const d = buf.getChannelData(0);
                for (let j = 0; j < len; j++) d[j] = (Math.random() * 2 - 1) * Math.pow(1 - j / len, 2);
                const src = ac.createBufferSource(); src.buffer = buf;
                const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700;
                const g = ac.createGain(); g.gain.value = 0.35;
                src.connect(f); f.connect(g); g.connect(ac.destination);
                src.start(t);
            }
        } catch(e) {}
        return;
    }
    try { SE[name].volume = 0.5; SE[name].currentTime = 0; SE[name].play().catch(()=>{}); } catch(e){}
};

const ELEMENTS = [
    { id: 'FIRE', icon: '🔥', color: '#ef4444', shadow: '#f97316' },
    { id: 'THUNDER', icon: '⚡', color: '#eab308', shadow: '#fef08a' },
    { id: 'WATER', icon: '💧', color: '#3b82f6', shadow: '#60a5fa' }
];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const uiName = document.getElementById('input-welcome-name');

// ==========================================
// ★ Canvasと基本カード関数を最優先で定義（TDZエラー完全防止）
// ==========================================
var canvas = document.getElementById('effect-canvas');
var ctx = canvas ? canvas.getContext('2d') : null;
var activeEffects = [];
if (canvas) {
    window.addEventListener('resize', () => { canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight; });
    canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight;
}

function animateEffects(time) {
    if (ctx && canvas) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        for(let i = activeEffects.length - 1; i >= 0; i--) { 
            activeEffects[i].update(time); 
            activeEffects[i].draw(ctx); 
            if(activeEffects[i].isDead) activeEffects.splice(i, 1); 
        }
    }
    requestAnimationFrame(animateEffects);
}
requestAnimationFrame(animateEffects);

var rndCard = () => { const e = ELEMENTS[Math.floor(Math.random()*3)]; return { element: e.id, power: Math.floor(Math.random()*9)+1 }; };

function getCpuHand() {
    return [rndCard(), rndCard(), rndCard()];
}

function getCpuPlayer() {
    if (myCollection && myCollection.length > 0) {
        const validCards = myCollection.filter(c => c && c.stats);
        if (validCards.length > 0) {
            const r = Math.floor(Math.random() * validCards.length);
            return JSON.parse(JSON.stringify({ 
                name: `[CPU] ${validCards[r].stats.name || 'CPU'}`,
                iconData: validCards[r].iconImage || null, 
                cardData: validCards[r].origImage || null, 
                stats: validCards[r].stats || defaultStats 
            }));
        }
    }
    return { 
        name: "訓練用ダミー", 
        iconData: null,
        cardData: null,
        stats: { hp: 3000, atk: 400, def: 200, spd: 300, rarity: "R", jobClass: "FIGHTER" } 
    };
}

function checkAndShowWelcome() {
    if (!myPlayerInfo.name || myPlayerInfo.name.trim() === "") {
        const m = document.getElementById('modal-welcome');
        if (m) m.classList.remove('hidden');
        const t = document.getElementById('welcome-title');
        if (t) t.textContent = "WELCOME!";
        const d = document.getElementById('welcome-desc');
        if (d) d.innerHTML = "ELEMENTAL CLASHへようこそ！<br>まずはあなたのプレイヤー名を教えてください。";
        const c = document.getElementById('btn-welcome-close');
        if (c) c.classList.add('hidden');
    }
}

window.editUserName = function() {
    playSE('btn');
    const m = document.getElementById('modal-welcome');
    if (m) m.classList.remove('hidden');
    const t = document.getElementById('welcome-title');
    if (t) t.textContent = "CHANGE NAME";
    const d = document.getElementById('welcome-desc');
    if (d) d.innerHTML = "新しいプレイヤー名を入力してください。";
    const i = document.getElementById('input-welcome-name');
    if (i) i.value = myPlayerInfo.name;
    const c = document.getElementById('btn-welcome-close');
    if (c) c.classList.remove('hidden');
};

const nameDisp = document.getElementById('name-display-container');
if (nameDisp) nameDisp.onclick = window.editUserName;

const welcomeCloseBtn = document.getElementById('btn-welcome-close');
if (welcomeCloseBtn) {
    welcomeCloseBtn.onclick = () => {
        playSE('btn');
        const m = document.getElementById('modal-welcome');
        if (m) m.classList.add('hidden');
        const i = document.getElementById('input-welcome-name');
        if (i) i.value = myPlayerInfo.name;
    };
}

const welcomeSubBtn = document.getElementById('btn-welcome-submit');
if (welcomeSubBtn) {
    welcomeSubBtn.onclick = () => {
        playSE('btn');
        const inputName = document.getElementById('input-welcome-name');
        const n = inputName ? inputName.value.trim() : '';
        if(n) {
            myPlayerInfo.name = n;
            saveProfile();
            const m = document.getElementById('modal-welcome');
            if (m) m.classList.add('hidden');
            // ★ 名前変更時にクラウドのアカウントと再照合する
            if (typeof window.tryLinkAccountByName === 'function') window.tryLinkAccountByName(n);
        } else {
            alert("名前を入力してください！");
        }
    };
}

window.editUserIcon = function() {
    playSE('btn');
    const currentIcon = myPlayerInfo.iconData || '👤';
    const defaultPrompt = currentIcon === '👤' ? '' : currentIcon;
    const newIcon = prompt("好きな絵文字（🐶, 🍄, 👑など）を入力してください。\n※画像URL（https://...）を貼ることも可能です。", defaultPrompt);
    
    if(newIcon !== null) {
        const cleanIcon = newIcon.trim() || '👤';
        myPlayerInfo.iconData = cleanIcon; 
        saveProfile(); 
    }
};

window.openLoginModal = function() { 
    playSE('btn'); 
    const m = document.getElementById('modal-login');
    if (m) m.classList.remove('hidden'); 
};

window.logoutPass = async function() {
    playSE('btn');
    if(confirm("ログアウトしてゲスト状態に戻りますか？\n（デッキや名前はそのままですが、同期は解除されます）")) {
        try { 
            localStorage.removeItem('dora_account_id');
            await signOut(auth); 
            location.reload(); 
        } catch(e){}
    }
};

window.signInWithGoogle = async function() {
    playSE('btn');
    const provider = new GoogleAuthProvider();
    window.showLoading("認証中...");
    try {
        const m = document.getElementById('modal-login');
        if (m) m.classList.add('hidden');
        await signInWithPopup(auth, provider);
        location.reload();
    } catch (error) {
        window.hideLoading();
        console.error(error);
        alert("ログインに失敗しました。");
    }
};

// ==========================================
// ★ 共通Coin（coins）完全統一版 loadProfile & saveProfile
// ==========================================
function loadProfile() {
    const saved = localStorage.getItem('elem_clash_ai_profile_v3');
    if(saved) {
        try {
            myPlayerInfo = JSON.parse(saved);
            // coins があれば最優先、なければ bp を引き継いで coins に統一
            const unifiedCoins = (myPlayerInfo.coins !== undefined) ? Number(myPlayerInfo.coins) : (Number(myPlayerInfo.bp) || 0);
            myPlayerInfo.coins = unifiedCoins;
            myPlayerInfo.bp = unifiedCoins;
            myPlayerInfo.clearCounts = myPlayerInfo.clearCounts || {};
            if (uiName) uiName.value = myPlayerInfo.name;
            updateLobbyPreview();
        } catch(e) {}
    }
    checkAndShowWelcome();
}

function saveProfile() {
    // 常に coins と bp を1つの共通Coin数値として揃える
    const unifiedCoins = (myPlayerInfo.bp !== undefined) ? Number(myPlayerInfo.bp) : (Number(myPlayerInfo.coins) || 0);
    myPlayerInfo.coins = unifiedCoins;
    myPlayerInfo.bp = unifiedCoins;

    localStorage.setItem('elem_clash_ai_profile_v3', JSON.stringify(myPlayerInfo));
    updateLobbyPreview();
    
    if (isCloudMode && currentUserAccount) {
        const profilePayload = {
            name: myPlayerInfo.name || "PLAYER",
            icon: myPlayerInfo.iconData || "👤",
            clearCounts: myPlayerInfo.clearCounts || {}
        };
        if (coinsSyncedFromCloud) profilePayload.coins = unifiedCoins;
        updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'accounts', currentUserAccount.id), profilePayload).catch((e) => console.warn("Profile sync error:", e));
    }
}

function updateLobbyPreview() {
    try {
        const dispName = document.getElementById('display-name');
        if (dispName) dispName.textContent = myPlayerInfo.name || "PLAYER";

        const lobbyCardImg = document.getElementById('lobby-card-img');
        if(myPlayerInfo.cardData && lobbyCardImg) {
            lobbyCardImg.src = myPlayerInfo.cardData;
            lobbyCardImg.classList.remove('hidden');
        }
        
        const iconContainer = document.getElementById('mypage-user-icon'); 
        if (iconContainer) {
            if(myPlayerInfo.iconData) {
                const iData = myPlayerInfo.iconData;
                if (iData.startsWith('http') || iData.startsWith('data:image')) {
                    iconContainer.innerHTML = `<img src="${iData}" class="w-full h-full object-cover" onerror="this.style.display='none'">`;
                } else {
                    iconContainer.innerHTML = iData;
                }
            } else {
                iconContainer.innerHTML = '👤';
            }
        }
        
        const stats = myPlayerInfo.stats || defaultStats;
        const lobbyHp = document.getElementById('lobby-hp');
        if (lobbyHp) lobbyHp.textContent = stats.hp || 0;
        const lobbyAtk = document.getElementById('lobby-atk');
        if (lobbyAtk) lobbyAtk.textContent = stats.atk || 0;
        const lobbyDef = document.getElementById('lobby-def');
        if (lobbyDef) lobbyDef.textContent = stats.def || 0;
        
        // ★ 画面上の数値表示も共通Coin（coins / bp）を確実に表示
        const currentCoins = (myPlayerInfo.coins !== undefined) ? myPlayerInfo.coins : (myPlayerInfo.bp || 0);
        const lobbyBp = document.getElementById('lobby-bp');
        if (lobbyBp) lobbyBp.textContent = currentCoins;
        
        const rBadge = document.getElementById('lobby-rarity');
        if (rBadge) {
            const rar = stats.rarity || 'UNRANKED';
            rBadge.textContent = rar;
            rBadge.className = "px-2 py-0.5 bg-black rounded text-[9px] font-black text-gray-500 border border-gray-600 tracking-wider";
            
            if (rar === 'EX') rBadge.className = "px-2 py-0.5 rounded text-[9px] font-black border bg-gradient-to-r from-purple-500 via-pink-500 to-red-500 text-white border-white shadow-[0_0_15px_rgba(236,72,153,1)] tracking-wider animate-pulse";
            else if (rar === 'UR++') rBadge.className = "px-2 py-0.5 rounded text-[9px] font-black border bg-red-500/20 text-red-500 border-red-500 shadow-[0_0_10px_rgba(239,68,68,0.8)] tracking-wider";
            else if (rar === 'UR+') rBadge.className = "px-2 py-0.5 rounded text-[9px] font-black border bg-orange-500/20 text-orange-500 border-orange-500 shadow-[0_0_10px_rgba(249,115,22,0.8)] tracking-wider";
            else if (typeof rar === 'string' && (rar.includes('UR') || rar.includes('SSR'))) rBadge.className = "px-2 py-0.5 rounded text-[9px] font-black border bg-brand-rare/20 text-brand-rare border-brand-rare tracking-wider";
            else if (typeof rar === 'string' && rar.includes('SR')) rBadge.className = "px-2 py-0.5 rounded text-[9px] font-black border bg-brand-epic/20 text-brand-epic border-brand-epic tracking-wider";
        }
    } catch (e) {
        console.warn("UI更新エラーを回避:", e);
    }
}

function updateLoginUI() {
    const badge = document.getElementById('pass-status-badge');
    const btnLogin = document.getElementById('btn-show-login');
    
    if (isCloudMode && currentUserAccount) {
        if(badge) badge.classList.remove('hidden');
        if(btnLogin) btnLogin.classList.add('hidden');
    } else {
        if(badge) badge.classList.add('hidden');
        if(btnLogin) btnLogin.classList.remove('hidden');
    }
}

// ==========================================
// AI Card Studio & Collection Methods
// ==========================================
const GEMINI_TEXT_MODEL = "gemini-3.6-flash";
const GEMINI_IMAGE_MODEL = "gemini-3.1-flash-image";

let aiTempData = null; 

const aiModal = document.getElementById('modal-ai-generator');
const apiKeyInput = document.getElementById('apiKeyInput');
const apiStatus = document.getElementById('apiStatus');
const apiDemoDesc = document.getElementById('apiDemoDesc');

const savedApiKey = localStorage.getItem('ai_card_gen_apikey_v2');
if(savedApiKey && apiKeyInput) { 
    apiKeyInput.value = savedApiKey; 
    setApiUIState(true);
}

let csSelected = null;
let csMode = 'deck';
let csEdit = false;
function csDeckIds() {
    if (isCloudMode && currentUserAccount && Array.isArray(currentUserAccount.deckIds)) return currentUserAccount.deckIds.map(String);
    try { return JSON.parse(localStorage.getItem('elem_clash_guest_deck') || '[]').map(String); } catch(e) { return []; }
}
async function csSaveDeckIds(ids) {
    if (isCloudMode && currentUser) {
        currentUserAccount.deckIds = ids;
        try { await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'accounts', currentUser.uid), { deckIds: ids }); }
        catch(e) { console.warn('deck save error', e); }
    } else {
        localStorage.setItem('elem_clash_guest_deck', JSON.stringify(ids));
    }
}
function csStatBar(label, value, max, color) {
    const pct = Math.max(2, Math.min(100, Math.round((Number(value)||0) / max * 100)));
    return `<div class="flex items-center gap-2"><span class="text-[9px] font-black text-slate-300 w-8">${label}</span><div class="flex-1 h-2 rounded bg-slate-800 overflow-hidden"><div class="h-full rounded" style="width:${pct}%;background:${color}"></div></div><span class="text-[10px] font-black text-white w-12 text-right">${value ?? '-'}</span></div>`;
}
function csSelect(item, el) {
    csSelected = item;
    document.querySelectorAll('#collection-grid > div').forEach(d => { d.style.outline = ''; d.style.transform = ''; });
    if (el) { el.style.outline = '3px solid #22d3ee'; el.style.transform = 'scale(1.06)'; }
    const img = document.getElementById('cs-preview-img');
    if (img) img.src = item.origImage || item.iconImage || '';
    const nm = document.getElementById('cs-preview-name'); if (nm) nm.textContent = item.stats.name || '?';
    const jb = document.getElementById('cs-preview-job'); if (jb) jb.textContent = item.stats.jobClass || '';
    const rr = document.getElementById('cs-preview-rarity'); if (rr) rr.textContent = item.stats.rarity || 'N';
    const st = document.getElementById('cs-preview-stats');
    if (st) st.innerHTML =
        csStatBar('HP', item.stats.hp, 9000, '#22c55e') +
        csStatBar('ATK', item.stats.atk, 1100, '#ef4444') +
        csStatBar('DEF', item.stats.def, 900, '#3b82f6') +
        csStatBar('SPD', item.stats.spd, 1000, '#eab308');
}
function renderCollection() {
    try {
        const cards = (myCollection || []).filter(c => c && c.stats);
        const warn = document.getElementById('guest-cap-warning');
        if (warn) {
            if (!isCloudMode && cards.length >= 80) {
                warn.textContent = `⚠ ゲスト保存は100枚までです（現在${cards.length}枚）。超えると古いカードから消えます。Googleログインすると上限なしで引き継げます。`;
                warn.classList.remove('hidden');
            } else warn.classList.add('hidden');
        }
        if (!window.ElementalClashSelect || cards.length === 0) return;
        const flat = cards.map(c => ({
            id: String(c.id),
            name: c.stats.name || '?',
            jobClass: c.stats.jobClass || '',
            rarity: c.stats.rarity || 'N',
            hp: c.stats.hp || 0, atk: c.stats.atk || 0, def: c.stats.def || 0, spd: c.stats.spd || 0,
            element: ((c.element || c.stats.element) || '').toLowerCase() || undefined, elements: c.elements || c.stats.elements || null,
            iconImage: c.iconImage, origImage: c.origImage,
            _src: c
        }));
        const deckIds = csDeckIds().filter(id => flat.some(c => c.id === id)).slice(0, 20);
        const current = flat.find(c => myPlayerInfo && myPlayerInfo.stats && myPlayerInfo.stats.name === c.name);
        window.ElementalClashSelect.init({
            cards: flat,
            initialDeckIds: deckIds,
            initialTab: deckIds.length > 0 ? 'deck' : 'all',
            initialSelectedId: current ? current.id : flat[0].id,
            initialInUseId: current ? current.id : null,
            onDeckChange: (ids) => { csSaveDeckIds(ids.map(String)); },
            onConfirm: (card) => {
                const src = card._src;
                myPlayerInfo.cardData = src.origImage;
                myPlayerInfo.iconData = src.iconImage;
                myPlayerInfo.stats = src.stats;
                saveProfile();
                aiTempData = { stats: src.stats, origImage: src.origImage, iconImage: src.iconImage };
                updateAiCardUI(src.stats, src.origImage, src.iconImage);
                if (typeof updateLobbyPreview === 'function') updateLobbyPreview();
            },
            onStart: () => {
                const modalCol = document.getElementById('modal-collection');
                if (modalCol) modalCol.classList.add('hidden');
            }
        });
    } catch(e) { console.warn("コレクション描画エラーを回避", e); }
}

const btnGotoVault = document.getElementById('btn-goto-vault');
if (btnGotoVault) btnGotoVault.onclick = () => {
    playSE('btn');
    window.location.href = "https://dorayakiwalk.github.io/-/CollectionBox.html";
};

const btnOpenCollectionSub = document.getElementById('btn-open-collection-sub');
if (btnOpenCollectionSub) btnOpenCollectionSub.onclick = () => {
    renderCollection(); 
    const modalCol = document.getElementById('modal-collection');
    if (modalCol) modalCol.classList.remove('hidden');
};

const btnAiCollection = document.getElementById('btn-ai-collection');
if (btnAiCollection) btnAiCollection.onclick = () => { 
    playSE('btn'); renderCollection(); 
    const modalCol = document.getElementById('modal-collection');
    if (modalCol) modalCol.classList.remove('hidden'); 
};

const btnCollectionClose = document.getElementById('btn-collection-close');
if (btnCollectionClose) btnCollectionClose.onclick = () => { 
    playSE('btn'); 
    const modalCol = document.getElementById('modal-collection');
    if (modalCol) modalCol.classList.add('hidden'); 
};

const btnSaveKey = document.getElementById('btn-save-key');
if (btnSaveKey) btnSaveKey.addEventListener('click', () => {
    const val = apiKeyInput ? apiKeyInput.value.trim() : '';
    if(val) {
        localStorage.setItem('ai_card_gen_apikey_v2', val);
        setApiUIState(true);
        alert("APIキーを保存しました。全機能が利用可能です！");
    } else {
        localStorage.removeItem('ai_card_gen_apikey_v2');
        setApiUIState(false);
    }
});

function setApiUIState(hasKey) {
    if(!apiStatus) return;
    if(hasKey) {
        apiStatus.textContent = "✅ 接続済み";
        apiStatus.className = "text-[10px] text-emerald-400 font-mono";
        if (apiDemoDesc) apiDemoDesc.classList.add('hidden');
        const apiInputContainer = document.getElementById('apiInputContainer');
        if (apiInputContainer) apiInputContainer.classList.add('hidden'); 
        apiStatus.parentElement.classList.add('cursor-pointer');
        apiStatus.parentElement.onclick = () => {
            const container = document.getElementById('apiInputContainer');
            if (container) container.classList.toggle('hidden');
        };
    } else {
        apiStatus.textContent = "⚠️ デモモード";
        apiStatus.className = "text-[10px] text-yellow-400 font-mono";
        if (apiDemoDesc) apiDemoDesc.classList.remove('hidden');
        const apiInputContainer = document.getElementById('apiInputContainer');
        if (apiInputContainer) apiInputContainer.classList.remove('hidden');
        apiStatus.parentElement.onclick = null;
        apiStatus.parentElement.classList.remove('cursor-pointer');
    }
}

function checkAiLimit() {
    if(!apiKeyInput || !apiKeyInput.value.trim() || isHostPrivilegeMode) return true;
    const last = localStorage.getItem('ai_card_gen_last_date');
    if(last !== new Date().toDateString()) { return true; }
    return false;
}

function updateAiStudioUIForPrivilege() {
    const btnEvolve = document.getElementById('btn-ai-evolve');
    if (!btnEvolve) return;
    if (isHostPrivilegeMode) {
        btnEvolve.innerHTML = `<span class="relative z-10">🔥 ホスト特権 覚醒</span><span class="relative z-10 text-[8px] font-normal opacity-70">(確定大成功 / 消費0)</span>`;
        btnEvolve.className = "py-2 bg-gradient-to-r from-yellow-600 to-yellow-500 hover:from-yellow-500 hover:to-yellow-400 text-white rounded text-[11px] font-bold border border-yellow-300 shadow-[0_0_15px_rgba(234,179,8,0.6)] transition flex flex-col items-center justify-center leading-tight relative overflow-hidden";
    } else {
        btnEvolve.innerHTML = `<span class="relative z-10">🔥 上位進化生成</span><span class="relative z-10 text-[8px] font-normal opacity-70">(コスト: 10 COIN)</span>`;
        btnEvolve.className = "py-2 bg-purple-900/80 hover:bg-purple-800 text-purple-100 rounded text-[11px] font-bold border border-purple-500/50 shadow transition flex flex-col items-center justify-center leading-tight relative overflow-hidden";
    }
}

const btnAdminAiStudio = document.getElementById('btn-admin-ai-studio');
if (btnAdminAiStudio) btnAdminAiStudio.onclick = () => { 
    playSE('btn'); 
    isHostPrivilegeMode = true; 
    updateAiStudioUIForPrivilege(); 
    const modalAdmin = document.getElementById('modal-admin');
    if (modalAdmin) modalAdmin.classList.add('hidden'); 
    
    if(myPlayerInfo.cardData && myPlayerInfo.stats) {
        updateAiCardUI(myPlayerInfo.stats, myPlayerInfo.cardData, myPlayerInfo.iconData);
    }
    if (aiModal) aiModal.classList.remove('hidden'); 
};

const btnOpenAiSub = document.getElementById('btn-open-ai-sub');
if (btnOpenAiSub) btnOpenAiSub.onclick = () => {
    playSE('btn');
    isHostPrivilegeMode = false;
    updateAiStudioUIForPrivilege();
    if(myPlayerInfo.cardData && myPlayerInfo.stats) {
        updateAiCardUI(myPlayerInfo.stats, myPlayerInfo.cardData, myPlayerInfo.iconData);
    }
    if (aiModal) aiModal.classList.remove('hidden');
};

const btnAiClose = document.getElementById('btn-ai-close');
if (btnAiClose) btnAiClose.onclick = () => { 
    playSE('btn'); 
    if (aiModal) aiModal.classList.add('hidden'); 
};

const fileToBase64 = (file) => new Promise((resolve) => { const r = new FileReader(); r.readAsDataURL(file); r.onload = () => resolve(r.result); });

const compressImage = (base64Str, maxW, maxH, quality = 0.8) => new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
        let w = img.width, h = img.height;
        if(w > h) { if(w > maxW) { h *= maxW / w; w = maxW; } } else { if(h > maxH) { w *= maxH / h; h = maxH; } }
        const canvasEl = document.createElement('canvas'); canvasEl.width = w; canvasEl.height = h;
        canvasEl.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(canvasEl.toDataURL('image/jpeg', quality));
    };
    img.src = base64Str;
});

const extractCustomIcon = (base64Str, tapXRatio = 0.5, tapYRatio = 0.5, zoom = 1.0) => new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
        const canvasEl = document.createElement('canvas'); canvasEl.width = 100; canvasEl.height = 100;
        const ctxEl = canvasEl.getContext('2d');
        
        const minSide = Math.min(img.width, img.height);
        const cropSize = minSide / zoom;
        
        let sx = (img.width * tapXRatio) - (cropSize / 2);
        let sy = (img.height * tapYRatio) - (cropSize / 2);
        
        if (sx < 0) sx = 0;
        if (sy < 0) sy = 0;
        if (sx + cropSize > img.width) sx = img.width - cropSize;
        if (sy + cropSize > img.height) sy = img.height - cropSize;
        
        ctxEl.drawImage(img, sx, sy, cropSize, cropSize, 0, 0, 100, 100);
        resolve(canvasEl.toDataURL('image/jpeg', 0.8));
    };
    img.src = base64Str;
});

let currentTapX = 0.5; let currentTapY = 0.5; let currentZoom = 1.0;

const cropSlider = document.getElementById('cropSlider');
const cropValText = document.getElementById('cropValText');
const aiImageWrapper = document.getElementById('aiImageWrapper');
const btnToggleZoom = document.getElementById('btn-toggle-zoom');
const zoomLabel = document.getElementById('zoom-label');

if (cropSlider) {
    cropSlider.addEventListener('input', async (e) => {
        currentZoom = e.target.value / 10;
        if (cropValText) cropValText.textContent = `${currentZoom.toFixed(1)}x`;
        if (zoomLabel) zoomLabel.textContent = `x${currentZoom.toFixed(1)}`;
        if (aiTempData && aiTempData.origImage) {
            const newIcon = await extractCustomIcon(aiTempData.origImage, currentTapX, currentTapY, currentZoom);
            const aiCardIcon = document.getElementById('aiCardIcon');
            if (aiCardIcon) aiCardIcon.src = newIcon;
            aiTempData.iconImage = newIcon;
        }
    });
}

if (btnToggleZoom) {
    btnToggleZoom.addEventListener('click', async () => {
        currentZoom += 0.5;
        if (currentZoom > 2.5) currentZoom = 1.0; 
        
        if (cropSlider) cropSlider.value = currentZoom * 10;
        if (cropValText) cropValText.textContent = `${currentZoom.toFixed(1)}x`;
        if (zoomLabel) zoomLabel.textContent = `x${currentZoom.toFixed(1)}`;
        
        if (aiTempData && aiTempData.origImage) {
            const newIcon = await extractCustomIcon(aiTempData.origImage, currentTapX, currentTapY, currentZoom);
            const aiCardIcon = document.getElementById('aiCardIcon');
            if (aiCardIcon) aiCardIcon.src = newIcon;
            aiTempData.iconImage = newIcon;
        }
    });
}

if (aiImageWrapper) {
    aiImageWrapper.addEventListener('click', async (e) => {
        if (!aiTempData || !aiTempData.origImage) return;
        
        const rect = aiImageWrapper.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        
        currentTapX = x / rect.width;
        currentTapY = y / rect.height;
        
        const ripple = document.createElement('div');
        ripple.className = "absolute w-6 h-6 border-2 border-brand-accent rounded-full bg-brand-glow/30 animate-ping pointer-events-none transform -translate-x-1/2 -translate-y-1/2";
        ripple.style.left = `${x}px`;
        ripple.style.top = `${y}px`;
        aiImageWrapper.appendChild(ripple);
        setTimeout(() => ripple.remove(), 1000);

        const newIcon = await extractCustomIcon(aiTempData.origImage, currentTapX, currentTapY, currentZoom);
        const aiCardIcon = document.getElementById('aiCardIcon');
        if (aiCardIcon) aiCardIcon.src = newIcon;
        aiTempData.iconImage = newIcon;
    });
}

function showAiLoading(msg) {
    const aiLoadingText = document.getElementById('aiLoadingText');
    if (aiLoadingText) aiLoadingText.textContent = msg;
    const aiLoadingOverlay = document.getElementById('aiLoadingOverlay');
    if (aiLoadingOverlay) aiLoadingOverlay.classList.remove('hidden');
    const aiCardContent = document.getElementById('aiCardContent');
    if (aiCardContent) aiCardContent.classList.add('opacity-0', 'pointer-events-none');
    const iconCropControl = document.getElementById('iconCropControl');
    if (iconCropControl) iconCropControl.classList.add('hidden'); 
}

function hideAiLoading() {
    const aiLoadingOverlay = document.getElementById('aiLoadingOverlay');
    if (aiLoadingOverlay) aiLoadingOverlay.classList.add('hidden');
    const aiCardContent = document.getElementById('aiCardContent');
    if (aiCardContent) aiCardContent.classList.remove('opacity-0', 'pointer-events-none');
    const aiCardShine = document.getElementById('aiCardShine');
    if (aiCardShine) {
        aiCardShine.classList.remove('hidden');
        setTimeout(() => aiCardShine.classList.add('hidden'), 2000);
    }
    const iconCropControl = document.getElementById('iconCropControl');
    if (iconCropControl) iconCropControl.classList.remove('hidden'); 
}

async function updateAiCardUI(data, b64Img, preIconB64 = null) {
    try {
        aiTempData = { stats: data, origImage: b64Img };
        
        const aiCardPlaceholder = document.getElementById('aiCardPlaceholder');
        if (aiCardPlaceholder) aiCardPlaceholder.classList.add('hidden');
        const aiCardImage = document.getElementById('aiCardImage');
        if (aiCardImage) {
            aiCardImage.src = b64Img;
            aiCardImage.classList.remove('hidden');
        }
        
        let iconB64 = preIconB64;
        if(!iconB64) {
            currentTapX = 0.5; currentTapY = 0.2; currentZoom = 1.0;
            if (cropSlider) cropSlider.value = 10; 
            if (cropValText) cropValText.textContent = "1.0x"; 
            if (zoomLabel) zoomLabel.textContent = "x1.0";
            iconB64 = await extractCustomIcon(b64Img, currentTapX, currentTapY, currentZoom);
        }
        
        const aiCardIcon = document.getElementById('aiCardIcon');
        if (aiCardIcon) {
            aiCardIcon.src = iconB64;
            aiCardIcon.classList.remove('hidden');
        }
        aiTempData.iconImage = iconB64;

        const aiCardName = document.getElementById('aiCardName');
        if (aiCardName) aiCardName.textContent = data.name || '?';
        const aiCardClass = document.getElementById('aiCardClass');
        if (aiCardClass) aiCardClass.textContent = data.jobClass || '?';
        
        const rBadge = document.getElementById('aiCardRarity');
        const rar = data.rarity || 'N';
        const aiCardContainer = document.getElementById('aiCardContainer');
        if (rBadge) {
            rBadge.textContent = rar;
            rBadge.className = "px-1.5 py-0.5 bg-black/80 border rounded text-[10px] font-black italic tracking-wider shadow ";
            
            if (rar === 'UR++') { rBadge.className += "text-red-500 border-red-500 shadow-[0_0_8px_rgba(239,68,68,0.8)] bg-red-500/20"; if (aiCardContainer) aiCardContainer.style.borderColor="#ef4444"; }
            else if (rar === 'UR+') { rBadge.className += "text-orange-500 border-orange-500 shadow-[0_0_8px_rgba(249,115,22,0.8)] bg-orange-500/20"; if (aiCardContainer) aiCardContainer.style.borderColor="#f97316"; }
            else if(typeof rar === 'string' && (rar.includes('UR')||rar.includes('SSR'))) { rBadge.className += "text-brand-rare border-brand-rare shadow-[0_0_8px_rgba(234,179,8,0.6)]"; if (aiCardContainer) aiCardContainer.style.borderColor="#eab308"; }
            else if(typeof rar === 'string' && rar.includes('SR')) { rBadge.className += "text-brand-epic border-brand-epic shadow-[0_0_8px_rgba(168,85,247,0.6)]"; if (aiCardContainer) aiCardContainer.style.borderColor="#a855f7"; }
            else { rBadge.className += "text-slate-300 border-slate-500"; if (aiCardContainer) aiCardContainer.style.borderColor="#334155"; }
        }

        const aiStatHp = document.getElementById('aiStatHp');
        if (aiStatHp) aiStatHp.textContent = data.hp || 0;
        const aiStatAtk = document.getElementById('aiStatAtk');
        if (aiStatAtk) aiStatAtk.textContent = data.atk || 0;
        const aiStatDef = document.getElementById('aiStatDef');
        if (aiStatDef) aiStatDef.textContent = data.def || 0;
        const aiStatSpd = document.getElementById('aiStatSpd');
        if (aiStatSpd) aiStatSpd.textContent = data.spd || 0;

        const btnApply = document.getElementById('btn-ai-apply');
        if (btnApply) {
            btnApply.disabled = false;
            btnApply.classList.remove('opacity-50', 'cursor-not-allowed');
            btnApply.classList.add('animate-pulse');
        }
    } catch(e) { console.warn("AIプレビュー描画エラー", e); }
}

async function analyzeWithGemini(key, base64Img, theme, isEvolution = false, isPrivilege = false) {
    const sys = `あなたはTRPG・カードゲームの熟練データメイカーです。画像からファンタジー風のステータスを出力してください。
ルール (デフレ調整版):
1. レアリティ排出率の目安: N(約45%), R(約35%), SR(約15%), SSR(約4%), UR(約1%)。※UR+やUR++は絶対に出さないでください。
2. HP基準: N(1000-1500), R(1500-2500), SR(2500-3500), SSR(3500-5000), UR(5000-7000)。
3. ステータスを極端に盛りすぎないこと。HPがインフレするとゲームが泥沼化するため、厳格なゲームバランサーとして判定してください。防御力(DEF)も高すぎないよう配慮してください。
JSONフォーマット厳守:
{"name":"キャラ名","jobClass":"職業/通り名","rarity":"N,R,SR,SSR,URのいずれか","hp":数値(1000-7000),"atk":数値(150-700),"def":数値(50-600),"spd":数値(50-600)}
${isEvolution ? (isPrivilege ? '今回は「ホスト特権による確定覚醒」です。無条件でSSR以上(できればUR)の圧倒的な極限ステータスを与えてください。' : '今回は「覚醒」です。ステータスを大幅に強化しますが、極端なインフレは避けてください。') : ''}`;
    
    const parts = [{ text: `画像解析要求。追加テーマ・希望:${theme||'なし'}` }];
    if(base64Img) parts.push({ inlineData: { mimeType: "image/jpeg", data: base64Img.split(',')[1] } });
    
    const payload = { contents:[{parts}], systemInstruction:{parts:[{text:sys}]}, generationConfig:{responseMimeType:"application/json"} };
    
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TEXT_MODEL}:generateContent?key=${key}`, { method: 'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(payload) });
    if(!res.ok) { const err = await res.json(); throw new Error(err.error?.message || "API request failed"); }
    const jsonRes = await res.json();
    return JSON.parse(jsonRes.candidates[0].content.parts[0].text);
}

async function generateImageWithGeminiFlash(key, textPrompt, base64Img = null) {
    let fullPrompt = `${textPrompt}, photorealistic, 3D render style, cinematic lighting, upper body portrait, face focus, highly detailed full environment background, masterpiece, 8k resolution`;
    let parts = [{ text: fullPrompt }];
    
    if (base64Img) {
        fullPrompt = `このキャラクターを究極覚醒・上位進化した姿に描き直してください。より豪華で、オーラを纏ったような強大な力を持つデザインにしてください。追加テーマ: ${fullPrompt}`;
        parts = [
            { text: fullPrompt },
            { inlineData: { mimeType: "image/jpeg", data: base64Img.split(',')[1] } }
        ];
    }

    const payload = {
        contents: [{ parts: parts }],
        generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "3:4" } }
    };
    
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_IMAGE_MODEL}:generateContent?key=${key}`, { method: 'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(payload) });
    if(!res.ok) { const err = await res.json(); throw new Error(err.error?.message || "API request failed"); }
    const jsonRes = await res.json();
    
    const part = jsonRes?.candidates?.[0]?.content?.parts?.find(p => p.inlineData);
    if (!part) throw new Error("画像の生成結果が空でした。プロンプトを見直してください。");
    return `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`;
}

const runAiDemo = async (type, b64, theme) => {
    const isEvo = (type === 'evolve') || (theme && theme.includes('覚醒'));
    
    if (isEvo && !isHostPrivilegeMode) {
        const curCoins = myPlayerInfo.coins !== undefined ? myPlayerInfo.coins : (myPlayerInfo.bp || 0);
        if (curCoins < 10) return alert(`覚醒には 10 COIN が必要です。(現在: ${curCoins} COIN)`);
        myPlayerInfo.bp = curCoins - 10;
        myPlayerInfo.coins = myPlayerInfo.bp;
        saveProfile();
        
        if (Math.random() < 0.2) {
            showAiLoading("EVOLVING... BUT FAILED!");
            await sleep(1500);
            alert("覚醒失敗…！エネルギーが暴走し、ステータスがダウンしてしまった！");
            const prevStats = aiTempData?.stats || myPlayerInfo.stats;
            const failedData = { name: "失敗した " + (prevStats.name||"影"), jobClass: "敗れし者", rarity: "N", hp: Math.max(800, Math.floor(prevStats.hp * 0.7)), atk: Math.max(100, Math.floor(prevStats.atk * 0.7)), def: Math.max(50, Math.floor(prevStats.def * 0.7)), spd: Math.max(50, Math.floor(prevStats.spd * 0.7)) };
            await updateAiCardUI(failedData, b64);
            hideAiLoading();
            return;
        }
    }

    showAiLoading("DEMO MODE..."); await sleep(1500);
    
    const rng = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
    let hp, atk, def, spd, rarity, job;
    const r = Math.random();

    if (isEvo) {
        rarity = isHostPrivilegeMode ? "UR" : (r > 0.5 ? "UR" : "SSR");
        hp = rng(5000, 7000); atk = rng(500, 700); def = rng(400, 600); spd = rng(400, 600);
        job = "覚醒者";
    } else {
        if (r < 0.01) { rarity = "UR"; hp = rng(5000, 7000); atk = rng(600, 700); def = rng(400, 600); spd = rng(400, 600); job = "神々しき者"; }
        else if (r < 0.05) { rarity = "SSR"; hp = rng(3500, 5000); atk = rng(450, 600); def = rng(300, 450); spd = rng(300, 450); job = "英雄"; }
        else if (r < 0.20) { rarity = "SR"; hp = rng(2500, 3500); atk = rng(300, 450); def = rng(200, 350); spd = rng(200, 350); job = "熟練者"; }
        else if (r < 0.55) { rarity = "R"; hp = rng(1500, 2500); atk = rng(200, 300); def = rng(100, 200); spd = rng(100, 200); job = "冒険者"; }
        else { rarity = "N"; hp = rng(1000, 1500); atk = rng(150, 200); def = rng(50, 150); spd = rng(50, 150); job = "村人"; }
    }

    const data = { name: isEvo ? "覚醒せし者" : "名もなき勇者", jobClass: job, rarity: rarity, hp: hp, atk: atk, def: def, spd: spd };
    let img = b64 || (isEvo ? "https://images.unsplash.com/photo-1514316454349-750a7fd3da3a?q=80&w=400&auto=format&fit=crop" : "https://images.unsplash.com/photo-1605806616949-1e87b487cb2a?q=80&w=400&auto=format&fit=crop"); 
    
    if(!b64) {
        try {
            const response = await fetch(img);
            const blob = await response.blob();
            img = await fileToBase64(blob);
        } catch(e) {
            const c = document.createElement('canvas'); c.width=300; c.height=400; const ctx=c.getContext('2d');
            ctx.fillStyle='#1e293b'; ctx.fillRect(0,0,300,400); ctx.fillStyle='#eab308'; ctx.font='20px sans-serif'; ctx.fillText('DEMO IMAGE', 80, 200);
            img = c.toDataURL('image/jpeg');
        }
    }
    await updateAiCardUI(data, img);
    hideAiLoading();
};

const btnAiAnalyze = document.getElementById('btn-ai-analyze');
if (btnAiAnalyze) btnAiAnalyze.onclick = async () => {
    playSE('btn');
    const aiImageInput = document.getElementById('aiImageInput');
    const file = aiImageInput && aiImageInput.files ? aiImageInput.files[0] : null;
    if(!file) return alert("画像をアップロードしてください。");
    const key = apiKeyInput ? apiKeyInput.value.trim() : ''; 
    const aiPromptInput = document.getElementById('aiPromptInput');
    const theme = aiPromptInput ? aiPromptInput.value : '';
    const b64 = await fileToBase64(file);
    if(!key) return runAiDemo('analyze', b64, theme); 
    try { 
        showAiLoading("ANALYZING IMAGE..."); 
        const data = await analyzeWithGemini(key, b64, theme); 
        await updateAiCardUI(data, b64); 
    } catch(e){ 
        alert("エラー: " + e.message); 
    } finally {
        hideAiLoading();
    }
};

const btnAiGenerate = document.getElementById('btn-ai-generate');
if (btnAiGenerate) btnAiGenerate.onclick = async () => {
    playSE('btn');
    const aiPromptInput = document.getElementById('aiPromptInput');
    const theme = aiPromptInput ? aiPromptInput.value.trim() : '';
    if(!theme) return alert("追加テーマを入力してください。");
    const key = apiKeyInput ? apiKeyInput.value.trim() : '';
    if(!key) return runAiDemo('generate', null, theme);
    if(!checkAiLimit()) return alert("1日1回制限に達しています(ホスト特権で制限なし)。");

    try {
        showAiLoading("GENERATING IMAGE...");
        if(!isHostPrivilegeMode) localStorage.setItem('ai_card_gen_last_date', new Date().toDateString());
        
        const b64 = await generateImageWithGeminiFlash(key, theme);
        
        showAiLoading("ANALYZING STATS...");
        const data = await analyzeWithGemini(key, b64, theme);
        await updateAiCardUI(data, b64); 
    } catch(e) { 
        alert("生成エラー: " + e.message); 
    } finally {
        hideAiLoading();
    }
};

const btnAiEvolve = document.getElementById('btn-ai-evolve');
if (btnAiEvolve) btnAiEvolve.onclick = async () => {
    playSE('btn');
    const aiImageInput = document.getElementById('aiImageInput');
    const file = aiImageInput && aiImageInput.files ? aiImageInput.files[0] : null;
    const baseImg = file ? await fileToBase64(file) : myPlayerInfo.cardData; 
    
    if(!baseImg) return alert("ベースとなる画像をアップロードするか、プロフィールにカードを設定してください。");
    
    const curCoins = myPlayerInfo.coins !== undefined ? myPlayerInfo.coins : (myPlayerInfo.bp || 0);
    if (!isHostPrivilegeMode) {
        if (curCoins < 10) return alert(`覚醒には 10 COIN が必要です。(現在: ${curCoins} COIN)`);
    }
    
    const aiPromptInput = document.getElementById('aiPromptInput');
    const theme = aiPromptInput ? aiPromptInput.value.trim() : '';
    const key = apiKeyInput ? apiKeyInput.value.trim() : '';
    
    if(!key) return runAiDemo('evolve', baseImg, theme);
    if(!checkAiLimit()) return alert("1日1回制限に達しています(ホスト特権で制限なし)。");

    if (!isHostPrivilegeMode) {
        myPlayerInfo.bp = curCoins - 10;
        myPlayerInfo.coins = myPlayerInfo.bp;
        saveProfile();
        if (Math.random() < 0.2) {
            showAiLoading("EVOLVING... BUT FAILED!");
            await sleep(1500);
            alert("覚醒失敗…！エネルギーが暴走し、ステータスがダウンしてしまった！");
            const prevStats = aiTempData?.stats || myPlayerInfo.stats;
            const failedData = { name: "失敗した " + (prevStats.name||"影"), jobClass: "敗れし者", rarity: "N", hp: Math.max(800, Math.floor(prevStats.hp * 0.7)), atk: Math.max(100, Math.floor(prevStats.atk * 0.7)), def: Math.max(50, Math.floor(prevStats.def * 0.7)), spd: Math.max(50, Math.floor(prevStats.spd * 0.7)) };
            await updateAiCardUI(failedData, baseImg);
            hideAiLoading();
            return;
        }
    }

    try {
        showAiLoading("EVOLVING IMAGE...");
        if(!isHostPrivilegeMode) localStorage.setItem('ai_card_gen_last_date', new Date().toDateString());
        
        let targetTheme = theme || '覚醒, 神々しい';
        if (isHostPrivilegeMode) targetTheme += ", 最高レアリティ, 圧倒的な力";
        
        const evolvedB64 = await generateImageWithGeminiFlash(key, targetTheme, baseImg);
        
        showAiLoading("ANALYZING EVOLVED STATS...");
        const data = await analyzeWithGemini(key, evolvedB64, theme, true, isHostPrivilegeMode);
        await updateAiCardUI(data, evolvedB64); 
    } catch(e) { 
        alert("進化生成エラー: " + e.message); 
    } finally {
        hideAiLoading();
    }
};

const btnAiApply = document.getElementById('btn-ai-apply');
if (btnAiApply) btnAiApply.onclick = async () => {
    playSE('btn');
    if(!aiTempData) return;
    
    const compressedCard = await compressImage(aiTempData.origImage, 400, 560, 0.7);
    const compressedIcon = await compressImage(aiTempData.iconImage, 100, 100, 0.8);
    
    myPlayerInfo.cardData = compressedCard;
    myPlayerInfo.iconData = compressedIcon;
    myPlayerInfo.stats = aiTempData.stats;
    saveProfile();
    
    const newCardData = { 
        stats: aiTempData.stats, 
        origImage: compressedCard, 
        iconImage: compressedIcon, 
        id: Date.now() 
    };
    await saveToCollection(newCardData);
    alert("プロフィールにAIカードをセットし、図鑑にも追加しました！");

    btnAiApply.classList.remove('animate-pulse');
    if (aiModal) aiModal.classList.add('hidden');
};

async function saveToCollection(newCardData) {
    const isDupe = myCollection.some(c => 
        c.stats && 
        c.stats.name === newCardData.stats.name && 
        c.stats.hp === newCardData.stats.hp
    );
    
    if(!isDupe) {
        if (isCloudMode && currentUserAccount) {
            try {
                const cardRef = doc(db, 'artifacts', appIdStr, 'public', 'data', 'accounts', currentUserAccount.id, 'cards', String(newCardData.id));
                await setDoc(cardRef, JSON.parse(JSON.stringify(newCardData)));
                
                let newDeckIds = [newCardData.id, ...(currentUserAccount.deckIds || [])];
                /* deckIds上限なし: 古いカードを隠さない */ 
                
                await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'accounts', currentUserAccount.id), {
                    deckIds: newDeckIds,
                    cardCount: increment(1)
                });
                
                myCollection.unshift(newCardData);
            } catch(e) { console.error(e); }
        } else {
            myCollection.unshift(newCardData);
            if (myCollection.length >= 80 && !localStorage.getItem('elem_clash_guest_cap_warned')) {
                localStorage.setItem('elem_clash_guest_cap_warned', '1');
                setTimeout(() => alert('ゲスト保存は100枚までです。超えると古いカードから消えます。Googleログインすると上限なしで引き継げます。'), 300);
            }
            if(myCollection.length>100) myCollection=myCollection.slice(0,100); 
            localStorage.setItem('elem_clash_ai_col_v1', JSON.stringify(myCollection));
            
            let vault = JSON.parse(localStorage.getItem('elem_clash_vault_v1') || '[]');
            vault.unshift(newCardData);
            if(vault.length > 100) vault.pop();
            localStorage.setItem('elem_clash_vault_v1', JSON.stringify(vault));
        }
    }
}
// ==========================================
// 【パート1 / 3】ここまで（すぐ下にパート2を貼り付けてください）
// ==========================================
// ==========================================
// 【パート2 / 3】ここからコピーしてパート1のすぐ下に貼り付け
// ==========================================

// --- Player Story Select Logic ---
window.openStorySelectModal = function(silent) {
    if (!silent) playSE('btn');
    const modal = document.getElementById('modal-story-select');
    const list = document.getElementById('story-select-list');
    if (!modal || !list) return;
    list.innerHTML = '';
    
    if(!globalSettings.campaigns || globalSettings.campaigns.length === 0) {
        list.innerHTML = '<div class="text-center text-gray-500 py-4 text-xs font-bold">現在公開されているストーリーはありません</div>';
    } else {
        const linkedCampIds = globalSettings.campaigns
            .map(c => c.nextCampId)
            .filter(id => id); 
            
        const rootCampaigns = globalSettings.campaigns.filter(c => !linkedCampIds.includes(c.id));

        if (rootCampaigns.length === 0) {
            list.innerHTML = '<div class="text-center text-gray-500 py-4 text-xs font-bold">プレイ可能なストーリーがありません</div>';
        }

        rootCampaigns.forEach((rootCamp) => {
            let totalCleared = 0;
            let totalStages = 0;
            let hasNew = false;
            
            let currentCamp = rootCamp;
            while (currentCamp) {
                const cId = currentCamp.id || currentCamp.title;
                const stgs = currentCamp.stages || [];
                totalStages += stgs.length;
                
                stgs.forEach((stg, sIdx) => {
                    const stageKey = `${cId}_stage_${sIdx}`;
                    if (myPlayerInfo.clearCounts && myPlayerInfo.clearCounts[stageKey]) {
                        totalCleared++;
                    }
                });
                
                if (currentCamp.nextCampId) {
                    currentCamp = globalSettings.campaigns.find(c => c.id === currentCamp.nextCampId);
                } else {
                    currentCamp = null;
                }
            }
            
            if (totalCleared < totalStages) hasNew = true;

            const newBadge = hasNew ? `<span class="text-[9px] bg-red-600 text-white px-1.5 rounded animate-pulse shadow-[0_0_5px_rgba(220,38,38,0.8)] ml-2">UP!</span>` : '';

            const btn = document.createElement('button');
            btn.className = "bg-gray-700 hover:bg-gray-600 border border-gray-600 p-3 rounded-lg flex justify-between items-center transition shadow-lg w-full text-left mb-2";
            btn.innerHTML = `
                <div class="flex flex-col">
                    <span class="text-sm font-bold text-white mb-1 flex items-center">${rootCamp.title} ${newBadge}</span>
                    <span class="text-[10px] text-gray-400">総合進行度: ${totalCleared} / ${totalStages} STAGE</span>
                </div>
                <div class="bg-black/50 px-3 py-1.5 rounded-full border border-gray-500 text-xs font-bold text-purple-400 shrink-0 shadow-inner">
                    ${rootCamp.fee > 0 ? rootCamp.fee + ' COIN' : 'FREE'}
                </div>
            `;
            btn.onclick = () => window.startCampaign(rootCamp.id);
            list.appendChild(btn);
        });
    }
    modal.classList.remove('hidden');
};

window.startCampaign = async function(campId) {
    playSE('btn');
    if (!currentUser) return alert("通信準備中です。数秒待ってからもう一度お試しください。");

    const camp = globalSettings.campaigns.find(c => c.id === campId);
    if(!camp || !camp.stages || camp.stages.length === 0) return alert("このストーリーにはまだステージがありません。");
    
    const curCoins = myPlayerInfo.coins !== undefined ? myPlayerInfo.coins : (myPlayerInfo.bp || 0);
    // 途中セーブがあれば続きから（無料）/ REPLAY（再課金）を選べる
    let resumeCamp = null, resumeStage = 0;
    try {
        const saved = JSON.parse(localStorage.getItem('ec_story_progress') || 'null');
        if (saved && saved.campId) {
            // このキャンペーンのチェーン内か確認
            let cur = camp, inChain = false;
            for (let k = 0; k < 10 && cur; k++) { if (cur.id === saved.campId) { inChain = true; break; } cur = globalSettings.campaigns.find(c => c.id === cur.nextCampId); }
            if (inChain && (saved.campId !== camp.id || saved.stage > 0)) {
                resumeCamp = globalSettings.campaigns.find(c => c.id === saved.campId);
                resumeStage = Math.min(saved.stage || 0, (resumeCamp.stages.length - 1));
            }
        }
    } catch(e) {}
    let feeToPay = camp.fee || 0;
    if (resumeCamp) {
        if (confirm(`途中まで進んでいます（${resumeCamp.title} / ステージ${resumeStage + 1}）。\n続きから再開しますか？（無料）\n\nキャンセルすると最初からREPLAY（${feeToPay} COIN）を選べます。`)) {
            feeToPay = 0;
        } else {
            if (!confirm(`最初からREPLAYしますか？\n${feeToPay} COINを消費します。`)) return;
            resumeCamp = null;
        }
    } else if (feeToPay > 0) {
        if (curCoins < feeToPay) {
            return alert(`COINが足りません！\n(必要: ${feeToPay} COIN / 現在: ${curCoins} COIN)`);
        }
        if(!confirm(`「${camp.title}」をプレイします。\n${feeToPay} COINを消費しますがよろしいですか？`)) return;
    } else {
        if(!confirm(`「${camp.title}」をプレイしますか？`)) return;
    }
    if (feeToPay > 0 && curCoins < feeToPay) return alert(`COINが足りません！\n(必要: ${feeToPay} COIN / 現在: ${curCoins} COIN)`);

    const sm = document.getElementById('modal-story-select');
    if (sm) sm.classList.add('hidden');

    currentCampaign = resumeCamp || camp;
    currentStoryStage = resumeCamp ? resumeStage : 0;
    
    isStoryBattle = true;
    isStoryTransition = true; 
    
    // ★ 部屋作成が成功した時のみCOINを消費する（エラー時は減らない安全設計）
    const success = await doCreateRoom(true);
    if (success && feeToPay > 0) {
        myPlayerInfo.bp = curCoins - feeToPay;
        myPlayerInfo.coins = myPlayerInfo.bp;
        saveProfile();
    }
};

// --- Story Admin Methods ---
let currentStoryTagSet = 1;
window.toggleStoryTags = function() {
    playSE('btn');
    const t1 = document.getElementById(`story-tags-${currentStoryTagSet}`);
    if (t1) t1.classList.add('hidden');
    currentStoryTagSet = currentStoryTagSet >= 4 ? 1 : currentStoryTagSet + 1;
    const t2 = document.getElementById(`story-tags-${currentStoryTagSet}`);
    if (t2) t2.classList.remove('hidden');
};

window.insertStoryTag = function(tag) {
    playSE('btn');
    const txtArea = document.getElementById('admin-story-msg');
    if(!txtArea) return;
    
    const start = txtArea.selectionStart;
    const end = txtArea.selectionEnd;
    const text = txtArea.value;
    
    const before = text.substring(0, start);
    const after = text.substring(end, text.length);
    
    txtArea.value = before + tag + after;
    
    txtArea.selectionStart = txtArea.selectionEnd = start + tag.length;
    txtArea.focus();
};

window.onAdminCampaignSelect = function() {
    playSE('btn');
    const adminCampSelect = document.getElementById('admin-campaign-select');
    currentAdminCampId = adminCampSelect ? adminCampSelect.value : null;
    
    if (currentAdminCampId === "-1" || !currentAdminCampId) {
        currentAdminCampId = null;
        const sTitle = document.getElementById('admin-story-title');
        if (sTitle) sTitle.value = "";
        const sFee = document.getElementById('admin-story-fee');
        if (sFee) sFee.value = "";
        renderStoryAdminStages([]);
        
        const selectNext = document.getElementById('admin-story-next');
        if (selectNext) selectNext.value = "";
    } else {
        const camp = globalSettings.campaigns.find(c => c.id === currentAdminCampId);
        if(camp) {
            const sTitle = document.getElementById('admin-story-title');
            if (sTitle) sTitle.value = camp.title || "";
            const sFee = document.getElementById('admin-story-fee');
            if (sFee) sFee.value = camp.fee || 0;
            renderStoryAdminStages(camp.stages || []);
            
            const selectNext = document.getElementById('admin-story-next');
            if (selectNext) selectNext.value = camp.nextCampId || "";
        }
    }
};

window.saveStoryCampaign = async function() {
    playSE('btn');
    const sTitle = document.getElementById('admin-story-title');
    const sFee = document.getElementById('admin-story-fee');
    const selectNext = document.getElementById('admin-story-next');
    
    const title = sTitle ? sTitle.value.trim() : '';
    const fee = sFee ? (parseInt(sFee.value) || 0) : 0;
    const nextCampId = selectNext ? selectNext.value : '';
    
    if(!title) return alert("タイトルを入力してください");
    
    try {
        if (!currentAdminCampId) {
            const newRef = doc(collection(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns'));
            await setDoc(newRef, { id: newRef.id, title: title, fee: fee, nextCampId: nextCampId || null, stages: [] });
            currentAdminCampId = newRef.id;
            alert("ストーリーを作成しました。");
        } else {
            await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns', currentAdminCampId), {
                title: title,
                fee: fee,
                nextCampId: nextCampId || null
            });
            alert("ストーリー情報を保存しました。");
        }
    } catch(e) { alert("エラー: " + e.message); }
};

window.deleteStoryCampaign = async function() {
    playSE('btn');
    if (!currentAdminCampId) return;
    if(!confirm("このストーリー全体を削除しますか？")) return;
    
    const targetId = currentAdminCampId;
    currentAdminCampId = null;
    
    try {
        await deleteDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns', targetId));
        const sTitle = document.getElementById('admin-story-title');
        if (sTitle) sTitle.value = "";
        const sFee = document.getElementById('admin-story-fee');
        if (sFee) sFee.value = "";
    } catch(e) { alert("エラー: " + e.message); }
};

window.renderStoryAdminUI = function() {
    const selectCard = document.getElementById('admin-story-card');
    if(selectCard) {
        selectCard.innerHTML = '<option value="">▼ 敵カードを選択</option><option value="scenario_only" class="text-blue-400 font-bold">📖 [バトルなし] シナリオのみ</option>';
        myCollection.forEach((c, idx) => {
            selectCard.innerHTML += `<option value="${idx}">${c.stats?.name || '不明'}</option>`;
        });
    }
    
    const selectCamp = document.getElementById('admin-campaign-select');
    if(selectCamp) {
        selectCamp.innerHTML = '<option value="-1">＋ 新規ストーリー作成</option>';
        (globalSettings.campaigns || []).forEach((c) => {
            selectCamp.innerHTML += `<option value="${c.id}" ${c.id === currentAdminCampId ? 'selected' : ''}>${c.title}</option>`;
        });
    }
    
    const selectNext = document.getElementById('admin-story-next');
    if (selectNext) {
        selectNext.innerHTML = '<option value="">(なし) 連結しない</option>';
        (globalSettings.campaigns || []).forEach((c) => {
            if (c.id !== currentAdminCampId) { 
                selectNext.innerHTML += `<option value="${c.id}">${c.title}</option>`;
            }
        });
    }
    
    if (currentAdminCampId) {
        const camp = globalSettings.campaigns.find(c => c.id === currentAdminCampId);
        if (camp && selectNext) selectNext.value = camp.nextCampId || "";
        renderStoryAdminStages(camp ? (camp.stages || []) : []);
    } else {
        renderStoryAdminStages([]);
    }
};

function renderStoryAdminStages(stages) {
    const list = document.getElementById('admin-story-list');
    if(!list) return;
    list.innerHTML = '';
    if(!stages || stages.length === 0) {
        list.innerHTML = '<div class="text-[10px] text-gray-500 text-center">ステージ未設定</div>';
    } else {
        stages.forEach((stg, i) => {
            const div = document.createElement('div');
            div.className = "flex justify-between items-center bg-gray-800 p-1.5 rounded mb-1 border border-gray-700";
            const enemyName = stg.enemy ? stg.enemy.stats?.name : '<span class="text-blue-400">シナリオのみ</span>';
            div.innerHTML = `
                <div class="flex items-center gap-2 overflow-hidden">
                    <span class="text-[10px] font-black text-yellow-400 bg-black/50 px-1 rounded border border-yellow-500 shrink-0">ST.${i+1}</span>
                    <span class="text-[11px] text-white truncate font-bold">${enemyName}</span>
                </div>
                <button class="text-[10px] bg-red-600 hover:bg-red-500 text-white px-2 py-0.5 rounded transition shadow shrink-0" onclick="window.deleteStoryStage(${i})">削除</button>
            `;
            list.appendChild(div);
        });
    }
}

window.addStoryStage = async function() {
    playSE('btn');
    if (!currentAdminCampId) return alert("先にストーリーを作成して「保存」してください。");
    
    const cardSelect = document.getElementById('admin-story-card');
    const bgUrlInput = document.getElementById('admin-story-bg-url');
    const bgFileInput = document.getElementById('admin-story-bg-file');
    const msgInput = document.getElementById('admin-story-msg');
    const unlockInput = document.getElementById('admin-stage-unlock');
    const priceInput = document.getElementById('admin-stage-price');
    
    const selIdx = cardSelect ? cardSelect.value : '';
    let bgUrl = bgUrlInput ? bgUrlInput.value.trim() : '';
    const bgFile = bgFileInput && bgFileInput.files ? bgFileInput.files[0] : null;
    const msg = msgInput ? msgInput.value.trim() : '';
    const unlockCount = unlockInput ? (parseInt(unlockInput.value) || 1) : 1;
    const priceBP = priceInput ? (parseInt(priceInput.value) || 0) : 0;
    
    if(selIdx === "") return alert("敵カード（またはシナリオのみ）を選択してください");
    if(msg === "") return alert("登場メッセージを入力してください");
    
    const btnAdd = document.getElementById('btn-add-stage');
    const origText = btnAdd ? btnAdd.textContent : '';
    if (btnAdd) {
        btnAdd.textContent = "処理中...";
        btnAdd.disabled = true;
    }
    
    try {
        if (bgFile) {
            const b64 = await fileToBase64(bgFile);
            bgUrl = await compressImage(b64, 640, 640, 0.5); 
        }
        
        let enemyData = null;
        if (selIdx !== "scenario_only") {
            enemyData = myCollection[selIdx];
            if(!enemyData) throw new Error("カード情報の取得に失敗しました");
        }
        
        const newStage = JSON.parse(JSON.stringify({
            enemy: enemyData,
            bgUrl: bgUrl || 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?q=80&w=1000&auto=format&fit=crop',
            message: msg,
            unlockCount: unlockCount,
            priceBP: priceBP
        }));
        
        const camp = globalSettings.campaigns.find(c => c.id === currentAdminCampId);
        const updatedStages = [...(camp.stages || []), newStage];
        
        await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns', currentAdminCampId), { 
            stages: updatedStages 
        });
        
        alert("ステージを追加しました！");
        
        if (cardSelect) cardSelect.value = "";
        if (bgUrlInput) bgUrlInput.value = "";
        if (bgFileInput) bgFileInput.value = "";
        if (msgInput) msgInput.value = "";
        if (unlockInput) unlockInput.value = "1";
        if (priceInput) priceInput.value = "0";
    } catch(e) {
        alert("エラー: " + e.message);
    } finally {
        if (btnAdd) {
            btnAdd.textContent = origText;
            btnAdd.disabled = false;
        }
    }
};

window.deleteStoryStage = async function(idx) {
    playSE('btn');
    if (!currentAdminCampId) return;
    if(!confirm(`STAGE ${idx+1} を削除しますか？`)) return;
    
    const camp = globalSettings.campaigns.find(c => c.id === currentAdminCampId);
    let updatedStages = [...(camp.stages || [])];
    updatedStages.splice(idx, 1);
    
    try {
        await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns', currentAdminCampId), { 
            stages: updatedStages 
        });
    } catch(e) {
        alert("削除エラー: " + e.message);
    }
};

window.importStoryPack = async function() {
    const fileInput = document.getElementById('admin-story-import-file');
    const status = document.getElementById('admin-story-import-status');
    const btn = document.getElementById('btn-story-import');
    const file = fileInput && fileInput.files ? fileInput.files[0] : null;
    if (status) status.textContent = '開始: file=' + (file ? file.name + ' ' + file.size : 'なし') + ' cloud=' + isCloudMode + ' account=' + (currentUserAccount ? currentUserAccount.id : 'なし');
    if (!file) return;
    if (!isCloudMode || !currentUserAccount) return;
    btn.disabled = true;
    try {
        const pack = JSON.parse(await file.text());
        if (!globalSettings.campaigns || globalSettings.campaigns.length === 0) {
            const csnap = await getDocs(collection(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns'));
            globalSettings.campaigns = csnap.docs.map(d => ({ id: d.id, ...d.data() }));
        }
        let addedCards = 0;
        for (const card of (pack.cards || [])) {
            if (myCollection.some(c => c.stats && c.stats.name === card.stats.name)) continue;
            await setDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'accounts', currentUserAccount.id, 'cards', String(card.id)), JSON.parse(JSON.stringify(card)));
            myCollection.unshift(card); addedCards++;
            if (status) status.textContent = `カード登録中… ${addedCards}`;
        }
        if (addedCards > 0) {
            const ids = (pack.cards || []).map(c => c.id);
            await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'accounts', currentUserAccount.id), {
                deckIds: [...ids, ...(currentUserAccount.deckIds || [])],
                cardCount: increment(addedCards)
            });
        }
        const campIds = [];
        for (const camp of (pack.campaigns || [])) {
            const ref = doc(collection(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns'));
            await setDoc(ref, { id: ref.id, title: camp.title, fee: camp.fee || 0, stages: camp.stages || [], nextCampId: '' });
            campIds.push(ref.id);
            if (status) status.textContent = `キャンペーン登録中… ${campIds.length}/${(pack.campaigns || []).length}`;
        }
        for (let i = 0; i + 1 < campIds.length; i++) {
            await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns', campIds[i]), { nextCampId: campIds[i + 1] });
        }
        let updatedStages = 0;
        for (const up of (pack.updates || [])) {
            const camp = (globalSettings.campaigns || []).find(c => c.title === up.title && (!up.stagesLength || (c.stages || []).length === up.stagesLength));
            if (!camp) continue;
            const stages = JSON.parse(JSON.stringify(camp.stages || []));
            for (const idx of (up.stageIndexes || [])) {
                const img = (up.bgImages && up.bgImages[idx]) || up.bgImage;
                if (stages[idx] && img) { stages[idx].bgImage = img; stages[idx].bgUrl = img; updatedStages++; }
            }
            await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns', camp.id), { stages });
        }
        let replacedCamps = 0;
        for (const rc of (pack.replaceStages || [])) {
            const camp = (globalSettings.campaigns || []).find(c => c.title === rc.title && (!rc.stagesLength || (c.stages || []).length === rc.stagesLength));
            if (!camp) continue;
            await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns', camp.id), { stages: rc.stages });
            replacedCamps++;
        }
        let deletedCamps = 0;
        for (const dc of (pack.deleteCampaigns || [])) {
            const norm = t => (t||'').replace(/[~〜]/g,'~').replace(/[\s　]+/g,''); const camp = (globalSettings.campaigns || []).find(c => norm(c.title) === norm(dc.title) && (!dc.stagesLength || (c.stages || []).length === dc.stagesLength) && (!dc.noNext || !c.nextCampId));
            if (!camp) continue;
            await deleteDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns', camp.id));
            deletedCamps++;
        }
        let renamed = 0;
        if (pack.renames) {
            const applyRename = (txt) => { let t = txt; for (const [a, b] of Object.entries(pack.renames)) t = t.split(a).join(b); return t; };
            for (const camp of (globalSettings.campaigns || [])) {
                if (pack.renameCampaignTitles && !pack.renameCampaignTitles.includes(camp.title)) continue;
                const before = JSON.stringify(camp.stages || []);
                const after = applyRename(before);
                if (after !== before) {
                    await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns', camp.id), { stages: JSON.parse(after) });
                    renamed++;
                }
            }
            for (const card of myCollection) {
                if (card.stats && pack.renames[card.stats.name.replace('聖闘士・', '')]) {
                    card.stats.name = applyRename(card.stats.name);
                    await setDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'accounts', currentUserAccount.id, 'cards', String(card.id)), JSON.parse(JSON.stringify(card)));
                    renamed++;
                }
            }
        }
        let imgReplaced = 0;
        if (pack.cardImages) {
            for (const card of myCollection) {
                const img = card.stats && pack.cardImages[card.stats.name];
                if (img) {
                    card.origImage = img.origImage; card.iconImage = img.iconImage;
                    await setDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'accounts', currentUserAccount.id, 'cards', String(card.id)), JSON.parse(JSON.stringify(card)));
                    imgReplaced++;
                }
            }
            for (const camp of (globalSettings.campaigns || [])) {
                let changed = false;
                const stages = JSON.parse(JSON.stringify(camp.stages || []));
                for (const st of stages) {
                    if (st.enemy && st.enemy.stats && pack.cardImages[st.enemy.stats.name]) {
                        st.enemy.origImage = pack.cardImages[st.enemy.stats.name].origImage;
                        st.enemy.iconImage = pack.cardImages[st.enemy.stats.name].iconImage;
                        changed = true; imgReplaced++;
                    }
                }
                if (changed) await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns', camp.id), { stages });
            }
        }
        let elemSet = 0;
        if (pack.elements) {
            for (const card of myCollection) {
                const el = card.stats && pack.elements[card.stats.name];
                if (el) {
                    card.element = el; card.stats.element = el;
                    await setDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'accounts', currentUserAccount.id, 'cards', String(card.id)), JSON.parse(JSON.stringify(card)));
                    elemSet++;
                }
            }
            for (const camp of (globalSettings.campaigns || [])) {
                let changed = false;
                const stages = JSON.parse(JSON.stringify(camp.stages || []));
                for (const st of stages) {
                    if (st.enemy && st.enemy.stats && pack.elements[st.enemy.stats.name]) {
                        st.enemy.element = pack.elements[st.enemy.stats.name];
                        st.enemy.stats.element = pack.elements[st.enemy.stats.name];
                        changed = true; elemSet++;
                    }
                }
                if (changed) await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns', camp.id), { stages });
            }
        }
        if (status) status.textContent = `完了: カード${addedCards}枚 / キャンペーン${campIds.length}本 / 背景更新${updatedStages}件 / 改名${renamed}件 / 画像差替${imgReplaced}件 / 属性設定${elemSet}件 / ステージ置換${replacedCamps}件 / 削除${deletedCamps}件`;
        alert(`一括登録が完了しました（カード${addedCards}枚 / キャンペーン${campIds.length}本）`);
        window.renderStoryAdminUI();
    } catch (e) {
        if (status) status.textContent = 'エラー: ' + e.message;
        alert('インポートエラー: ' + e.message);
    } finally {
        btn.disabled = false;
    }
};

// Canvas Effects & Classes
class PopUpText {
    constructor(x, y, text, color, scale = 1) { this.x=x; this.y=y; this.text=text; this.color=color; this.scaleBase=scale; this.st=performance.now(); this.isDead=false; }
    update(t) { this.p = (t - this.st) / 1200; if(this.p >= 1) this.isDead = true; }
    draw(ctx) {
        let a = 1, dy = -40 * this.p, s = this.scaleBase * (this.p < 0.2 ? 0.5 + 2.5*this.p : (this.p > 0.8 ? 1 - (this.p-0.8)*5 : 1));
        if (this.p > 0.8) a = 1 - (this.p - 0.8)*5;
        ctx.save(); ctx.globalAlpha = a; ctx.translate(this.x, this.y + dy); ctx.scale(s, s);
        ctx.font = "900 40px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.lineWidth = 6; ctx.strokeStyle = '#000'; ctx.strokeText(this.text, 0, 0);
        ctx.fillStyle = this.color; ctx.shadowColor = this.color; ctx.shadowBlur = 15; ctx.fillText(this.text, 0, 0); ctx.restore();
    }
}
class FlashBang {
    constructor() { this.st = performance.now(); this.isDead = false; }
    update(t) { this.p = (t - this.st) / 300; if (this.p >= 1) this.isDead = true; }
    draw(ctx) { ctx.save(); ctx.fillStyle = `rgba(255,255,255,${this.p < 0.5 ? this.p*2 : 1 - (this.p-0.5)*2})`; ctx.fillRect(0,0,canvas.width,canvas.height); ctx.restore(); }
}
class Projectile {
    constructor(sx, sy, ex, ey, el, onDone) {
        this.sx = sx; this.sy = sy; this.ex = ex; this.ey = ey; this.el = el; this.onDone = onDone;
        this.st = performance.now(); this.isDead = false; this.ang = Math.atan2(ey-sy, ex-sx);
    }
    update(t) { this.p = (t - this.st) / 400; this.p *= this.p; if(this.p >= 1) { this.p=1; this.isDead=true; this.onDone(); }
        this.x = this.sx + (this.ex-this.sx)*this.p; this.y = this.sy + (this.ey-this.sy)*this.p;
    }
    draw(ctx) {
        ctx.save(); ctx.translate(this.x, this.y); ctx.fillStyle = this.el.color; ctx.shadowColor = this.el.shadow; ctx.shadowBlur = 30;
        if (this.el.id === 'FIRE') { ctx.beginPath(); ctx.arc(0,0,30,0,Math.PI*2); ctx.fill(); }
        else if (this.el.id === 'WATER') { 
            ctx.rotate(this.ang); 
            ctx.beginPath(); 
            ctx.arc(0, 0, 20, -Math.PI/2, Math.PI/2); 
            ctx.lineTo(-35, 0); 
            ctx.closePath(); 
            ctx.fill(); 
        }
        ctx.restore();
    }
}
class Lightning {
    constructor(sx, sy, ex, ey, onDone) { this.st = performance.now(); this.isDead = false; this.onDone = onDone;
        this.pts = [{x:sx,y:sy}]; for(let i=1;i<10;i++) this.pts.push({x:sx+(ex-sx)*i/10+(Math.random()-0.5)*60, y:sy+(ey-sy)*i/10+(Math.random()-0.5)*60}); this.pts.push({x:ex,y:ey});
    }
    update(t) { if(t-this.st > 300) { this.isDead = true; this.onDone(); } }
    draw(ctx) {
        let a = 1 - (performance.now()-this.st)/300; ctx.save(); ctx.globalAlpha = a; ctx.beginPath(); ctx.moveTo(this.pts[0].x, this.pts[0].y);
        for(let i=1;i<this.pts.length;i++) ctx.lineTo(this.pts[i].x, this.pts[i].y);
        ctx.strokeStyle='#fff'; ctx.lineWidth=8; ctx.stroke(); ctx.strokeStyle='#fef08a'; ctx.lineWidth=16; ctx.shadowColor='#eab308'; ctx.shadowBlur=30; ctx.stroke(); ctx.restore();
    }
}
class Particle {
    constructor(x, y, el) { this.sx = x; this.sy = y; this.el = el; this.st = performance.now(); this.isDead = false;
        let a = Math.random()*Math.PI*2, d = 40+Math.random()*60; this.sz = 5+Math.random()*10;
        if(el.id==='FIRE'){ this.vx=Math.cos(a)*d*0.8; this.vy=-Math.abs(Math.sin(a)*d)-20; this.dur=600;}
        else if(el.id==='WATER'){ this.vx=Math.cos(a)*d*0.8; this.vy=Math.abs(Math.sin(a)*d)+20; this.dur=600;}
        else { this.vx=Math.cos(a)*d*1.5; this.vy=Math.sin(a)*d*1.5; this.dur=300;}
    }
    update(t) { this.p = (t - this.st) / this.dur; if(this.p>=1){this.p=1; this.isDead=true;} this.x=this.sx+this.vx*(this.el.id==='THUNDER'?this.p:1-(1-this.p)*(1-this.p)); this.y=this.sy+this.vy*(this.el.id==='THUNDER'?this.p:1-(1-this.p)*(1-this.p)); }
    draw(ctx) { ctx.save(); ctx.globalAlpha = 1-this.p; ctx.translate(this.x, this.y); ctx.fillStyle=this.el.color; ctx.shadowColor=this.el.shadow; ctx.shadowBlur=10; ctx.beginPath(); ctx.arc(0,0,this.sz,0,Math.PI*2); ctx.fill(); ctx.restore(); }
}

class CriticalFlash {
    constructor() { this.st = performance.now(); this.isDead = false; }
    update(t) { this.p = (t - this.st) / 1000; if(this.p >= 1) this.isDead = true; }
    draw(ctx) {
        let a = this.p < 0.2 ? this.p * 5 : 1 - (this.p - 0.2) * 1.25;
        ctx.save(); ctx.globalAlpha = Math.max(0, a);
        ctx.fillStyle = 'rgba(255, 0, 0, 0.15)'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.translate(canvas.width/2, canvas.height/2);
        let s = 0.8 + this.p * 0.2; 
        ctx.scale(s, s);
        ctx.font = "900 45px sans-serif"; 
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.lineWidth = 6; ctx.strokeStyle = '#000'; ctx.strokeText("CRITICAL", 0, -40);
        ctx.fillStyle = '#facc15'; ctx.shadowColor = '#ef4444'; ctx.shadowBlur = 15; ctx.fillText("CRITICAL", 0, -40);
        ctx.restore();
    }
}

class ImpactGlow {
    constructor(x, y, color) { this.x=x; this.y=y; this.color=color; this.st=performance.now(); this.isDead=false; }
    update(t) { this.p=(t-this.st)/700; if(this.p>=1) this.isDead=true; }
    draw(ctx) {
        const p=this.p||0;
        const r=20+p*90;
        const a=p<0.25? p/0.25 : 1-(p-0.25)/0.75;
        ctx.save();
        const g=ctx.createRadialGradient(this.x,this.y,0,this.x,this.y,r);
        g.addColorStop(0,'rgba(255,255,255,'+(0.95*a)+')');
        g.addColorStop(0.35,this.color);
        g.addColorStop(1,'rgba(0,0,0,0)');
        ctx.globalAlpha=a; ctx.fillStyle=g;
        ctx.beginPath(); ctx.arc(this.x,this.y,r,0,Math.PI*2); ctx.fill();
        ctx.restore();
    }
}
class HoneycombShield {
    constructor(x, y, color) {
        this.x = x; this.y = y; 
        this.color = color;
        this.st = performance.now();
        this.isDead = false;
        this.fadePhase = 'in'; 
    }
    kill() {
        if (this.fadePhase === 'shatter') return;
        this.fadePhase = 'out';
        this.fadeOutStart = performance.now();
    }
    shatter() {
        // フィールドそのものがガラスのように割れて砕け落ちる
        this.fadePhase = 'shatter';
        this.shatterStart = performance.now();
        this.cells = [];
        const r = 18, dx = r * 1.5, dy = r * Math.sqrt(3);
        for (let row = -4; row <= 4; row++) for (let col = -4; col <= 4; col++) {
            const hx = col * dx, hy = row * dy + (col % 2 !== 0 ? dy / 2 : 0);
            if (Math.hypot(hx, hy) < 100) this.cells.push({
                x: hx, y: hy, r: r * 0.85,
                vx: hx * 0.03 + (Math.random() - 0.5) * 2,
                vy: -1 - Math.random() * 2,
                rot: 0, vr: (Math.random() - 0.5) * 0.25,
                delay: Math.hypot(hx, hy) * 1.6
            });
        }
        playSE('glassBreak');
    }
    update(t) {
        let elapsed = t - this.st;
        if (this.fadePhase === 'in') {
            if (elapsed < 400) {
                let p = elapsed / 400; 
                if (p < 0.3) {
                    this.alphaBase = p / 0.3 * 0.9;
                } else {
                    this.alphaBase = 0.9 - ((p - 0.3) / 0.7) * 0.7;
                }
            } else if (elapsed < 1000) {
                this.alphaBase = 0.2; 
            } else {
                this.fadePhase = 'active';
            }
        } else if (this.fadePhase === 'active') {
            this.alphaBase = 0.2;
        } else if (this.fadePhase === 'shatter') {
            const se = t - this.shatterStart;
            this.alphaBase = 0.85;
            for (const c of this.cells) {
                if (se > 300 + c.delay) { c.x += c.vx; c.vy += 0.45; c.y += c.vy; c.rot += c.vr; }
            }
            if (se > 1300) this.isDead = true;
        } else if (this.fadePhase === 'out') {
            let outElapsed = t - (this.fadeOutStart || t);
            this.alphaBase = Math.max(0, 0.2 - (outElapsed / 500) * 0.2);
            if (outElapsed > 500) this.isDead = true;
        }
        this.pulse = (Math.sin(elapsed / 500) + 1) / 2;
    }
    draw(ctx) {
        ctx.save();
        ctx.globalAlpha = Math.min(1.0, Math.max(0, this.alphaBase + (this.pulse * 0.15))); 
        ctx.translate(this.x, this.y);
        ctx.strokeStyle = this.color;
        ctx.lineWidth = 1.5 + (this.pulse * 1.5);
        ctx.shadowColor = this.color;
        ctx.shadowBlur = (this.alphaBase > 0.4 ? 30 : 10) + this.pulse * 15; 
        
        const drawHex = (hx, hy, r) => {
            ctx.beginPath();
            for(let i=0; i<6; i++) {
                let angle = Math.PI / 3 * i;
                let px = hx + r * Math.cos(angle);
                let py = hy + r * Math.sin(angle);
                if(i===0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
            }
            ctx.closePath();
            ctx.stroke();
        };

        if (this.fadePhase === 'shatter') {
            const se = performance.now() - this.shatterStart;
            // まずヒビが走る
            if (se < 420) {
                ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3.5; ctx.shadowColor = '#fff'; ctx.shadowBlur = 12;
                ctx.globalAlpha = Math.min(1, se / 120);
                for (let i = 0; i < 9; i++) {
                    const a = (Math.PI * 2 / 9) * i + 0.3;
                    ctx.beginPath(); ctx.moveTo(0, 0);
                    let px = 0, py = 0;
                    for (let k = 1; k <= 4; k++) {
                        px += Math.cos(a + (k % 2 ? 0.25 : -0.25)) * 26;
                        py += Math.sin(a + (k % 2 ? 0.25 : -0.25)) * 26;
                        ctx.lineTo(px, py);
                    }
                    ctx.stroke();
                }
            }
            ctx.strokeStyle = this.color; ctx.fillStyle = this.color;
            for (const c of this.cells) {
                const started = se > 300 + c.delay;
                ctx.save();
                ctx.translate(c.x, c.y); ctx.rotate(c.rot);
                ctx.globalAlpha = started ? Math.max(0, 0.85 - (se - 300 - c.delay) / 900) : 0.85;
                ctx.beginPath();
                for (let i = 0; i < 6; i++) {
                    const a = Math.PI / 3 * i;
                    const px = c.r * Math.cos(a), py = c.r * Math.sin(a);
                    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
                }
                ctx.closePath();
                ctx.globalAlpha *= 0.35; ctx.fill();
                ctx.globalAlpha = Math.min(1, ctx.globalAlpha * 2.4); ctx.stroke();
                ctx.restore();
            }
            ctx.restore();
            return;
        }
        const r = 18;
        const dx = r * 1.5;
        const dy = r * Math.sqrt(3);
        for (let row = -4; row <= 4; row++) {
            for (let col = -4; col <= 4; col++) {
                let hx = col * dx;
                let hy = row * dy + (col % 2 !== 0 ? dy / 2 : 0);
                if (Math.hypot(hx, hy) < 100) {
                    drawHex(hx, hy, r * 0.85);
                }
            }
        }
        ctx.restore();
    }
}

class AbsorbFlash {
    constructor(x, y, w, h) {
        this.x = x; this.y = y; this.w = w; this.h = h;
        this.st = performance.now();
        this.isDead = false;
    }
    update(t) {
        this.p = (t - this.st) / 600; 
        if(this.p >= 1) this.isDead = true;
    }
    draw(ctx) {
        let a = this.p < 0.2 ? this.p * 5 : 1 - (this.p - 0.2) * 1.25;
        ctx.save();
        ctx.globalAlpha = Math.max(0, a) * 0.7;
        ctx.fillStyle = '#f97316'; 
        ctx.shadowColor = '#f97316';
        ctx.shadowBlur = 30;
        ctx.beginPath();
        ctx.roundRect(this.x - this.w/2, this.y - this.h/2, this.w, this.h, 10);
        ctx.fill();
        ctx.restore();
    }
}

class ShieldBreakEffect {
    constructor(x, y, color) {
        this.x = x; this.y = y; this.color = color;
        this.st = performance.now();
        this.isDead = false;
        this.shards = [];
        
        for (let i = 0; i < 25; i++) {
            let angle = Math.random() * Math.PI * 2;
            let speed = 4 + Math.random() * 8; 
            let size = 6 + Math.random() * 15; 
            let rotSpeed = (Math.random() - 0.5) * 0.6; 
            this.shards.push({
                x: 0, y: 0,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed,
                size: size,
                angle: Math.random() * Math.PI * 2,
                rotSpeed: rotSpeed
            });
        }
    }
    update(t) {
        this.p = (t - this.st) / 600; 
        if (this.p >= 1) this.isDead = true;
        
        for (let shard of this.shards) {
            shard.x += shard.vx;
            shard.y += shard.vy;
            shard.angle += shard.rotSpeed;
        }
    }
    draw(ctx) {
        let a = 1 - this.p; 
        ctx.save();
        ctx.globalAlpha = Math.max(0, a);
        ctx.translate(this.x, this.y);
        ctx.fillStyle = this.color;
        ctx.shadowColor = this.color;
        ctx.shadowBlur = 15;
        
        for (let shard of this.shards) {
            ctx.save();
            ctx.translate(shard.x, shard.y);
            ctx.rotate(shard.angle);
            ctx.beginPath();
            ctx.moveTo(0, -shard.size);
            ctx.lineTo(shard.size * 0.8, shard.size * 0.5);
            ctx.lineTo(-shard.size * 0.8, shard.size * 0.5);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
        }
        ctx.restore();
    }
}

async function runBattle(c1A, c2A, hp1, hp2, st1, st2) {
    let p1Tot = 0, p2Tot = 0, m1=c1A[0], m2=c2A[0];
    let p1WinCount = 0, p2WinCount = 0; 
    let p1RoundWins = 0, p2RoundWins = 0; 
    
    let p1GuardElement = (c1A[0].element === c1A[1].element && c1A[1].element === c1A[2].element) ? c1A[0].element : null;
    let p2GuardElement = (c2A[0].element === c2A[1].element && c2A[1].element === c2A[2].element) ? c2A[0].element : null;

    let p1ShieldFx = null;
    let p2ShieldFx = null;

    const mk = c => { const e=ELEMENTS.find(x=>x.id===c.element); return `<div class="card-inner">${getCardBackHTML()}<div class="card-front element-${c.element}"><div class="text-xl mb-1">${e.icon}</div><div class="text-2xl font-black text-gray-900 power-val">${c.power}</div></div></div>`; };
    for(let i=0;i<3;i++){ 
        const s1 = document.getElementById(`p1-slot-${i}`);
        const s2 = document.getElementById(`p2-slot-${i}`);
        if (s1) s1.innerHTML=mk(c1A[i]); 
        if (s2) s2.innerHTML=mk(c2A[i]); 
    }
    const slot0 = document.getElementById('p1-slot-0');
    if (slot0) slot0.offsetWidth; 
    await sleep(300);

    const showGuardFx = async (playerPrefix, elId) => {
        const e = ELEMENTS.find(x=>x.id===elId);
        const cardEl = document.getElementById(`${playerPrefix}-player-card`);
        if (!cardEl || !canvas) return;
        const cbox = cardEl.getBoundingClientRect();
        const cv = canvas.getBoundingClientRect();
        const cx = cbox.left - cv.left + cbox.width / 2;
        const cy = cbox.top - cv.top + cbox.height / 2;

        const shield = new HoneycombShield(cx, cy, e.color);
        activeEffects.push(shield);
        if(playerPrefix === 'p1') p1ShieldFx = shield; else p2ShieldFx = shield;

        activeEffects.push(new PopUpText(cx, cy + 30, `[ ${e.icon} Field ${e.icon} ]`, e.color, 0.6));
        playSE('buff');
        await sleep(400);
    };
    
    if(p1GuardElement) await showGuardFx('p1', p1GuardElement);
    if(p2GuardElement) await showGuardFx('p2', p2GuardElement);

    for(let i=0; i<3; i++) {
        playSE('open');
        const s1 = document.getElementById(`p1-slot-${i}`);
        const s2 = document.getElementById(`p2-slot-${i}`);
        if (s1 && s1.querySelector('.card-inner')) s1.querySelector('.card-inner').classList.add('is-flipped'); 
        if (s2 && s2.querySelector('.card-inner')) s2.querySelector('.card-inner').classList.add('is-flipped'); 
        await sleep(500);
        
        let adv = (c1A[i].element==='FIRE'&&c2A[i].element==='THUNDER')||(c1A[i].element==='THUNDER'&&c2A[i].element==='WATER')||(c1A[i].element==='WATER'&&c2A[i].element==='FIRE')?1:(c1A[i].element===c2A[i].element?0:-1);
        let p1=c1A[i].power, p2=c2A[i].power;
        
        const bonus = ((c1A[i].power * 7 + c2A[i].power * 3 + i * 5) % 5) + 1;

        const buff = async (sl, pw, el, bns) => { 
            if (!sl) return;
            playSE('buff'); const f = sl.querySelector('.card-front'); const ed = ELEMENTS.find(e=>e.id===el);
            const flash = document.createElement('div'); flash.className = "glow-overlay";
            f.appendChild(flash); flash.offsetHeight; flash.style.opacity = '1'; await sleep(200);
            f.querySelector('.power-val').textContent = pw; f.querySelector('.power-val').style.color = ed.color; f.style.color = ed.color; f.style.borderColor = ed.color; f.style.borderWidth = '4px';
            if (canvas) {
                const r = sl.getBoundingClientRect(), c = canvas.getBoundingClientRect(); 
                activeEffects.push(new PopUpText(r.left-c.left+r.width/2, r.top-c.top-10, `+${bns}`, ed.color, 0.7)); 
            }
            flash.style.opacity = '0'; await sleep(300); flash.remove();
        };
        
        if (adv===1) { p1+=bonus; p1WinCount++; await buff(s1, p1, c1A[i].element, bonus); } 
        else if (adv===-1) { p2+=bonus; p2WinCount++; await buff(s2, p2, c2A[i].element, bonus); }
        
        p1Tot+=p1; p2Tot+=p2; 
        if(p1>m1.power) m1={element:c1A[i].element,power:p1}; 
        if(p2>m2.power) m2={element:c2A[i].element,power:p2};
        
        const addStar = (slotEl) => {
            if (!slotEl) return;
            const star = document.createElement('div');
            star.className = "absolute -bottom-5 left-1/2 transform -translate-x-1/2 text-yellow-400 text-lg drop-shadow-[0_0_8px_rgba(250,204,21,1)] z-20 animate-pulse";
            star.textContent = "★";
            slotEl.appendChild(star);
            playSE('select');
        };
        
        if (p1 > p2) {
            p1RoundWins++;
            addStar(s1);
        } else if (p2 > p1) {
            p2RoundWins++;
            addStar(s2);
        } else {
            const drawTxt = document.createElement('div');
            drawTxt.className = "absolute -bottom-4 left-1/2 transform -translate-x-1/2 text-gray-500 text-[9px] font-bold z-20 tracking-widest bg-black/60 px-1 rounded border border-gray-700";
            drawTxt.textContent = "DRAW";
            if (s1) s1.appendChild(drawTxt.cloneNode(true));
            if (s2) s2.appendChild(drawTxt);
        }

        const p1TotalEl = document.getElementById('p1-total');
        const p2TotalEl = document.getElementById('p2-total');
        if (p1TotalEl) p1TotalEl.innerHTML = `<span class="text-yellow-400">${p1RoundWins}勝</span> <span class="text-[10px] text-gray-400">(計${p1Tot})</span>`; 
        if (p2TotalEl) p2TotalEl.innerHTML = `<span class="text-yellow-400">${p2RoundWins}勝</span> <span class="text-[10px] text-gray-400">(計${p2Tot})</span>`; 
        await sleep(400);
    }
    await sleep(500);

    let p1Win = false, p2Win = false, isDraw = false;
    if (p1RoundWins > p2RoundWins) p1Win = true;
    else if (p2RoundWins > p1RoundWins) p2Win = true;
    else {
        if (p1Tot > p2Tot) p1Win = true;
        else if (p2Tot > p1Tot) p2Win = true;
        else isDraw = true;
    }

    const atk = (sId, eId, el) => new Promise(res => {
        const sEl = document.getElementById(sId), eEl = document.getElementById(eId);
        if (!sEl || !eEl || !canvas) { res(); return; }
        const s = sEl.getBoundingClientRect(), e = eEl.getBoundingClientRect(), c = canvas.getBoundingClientRect();
        const sx=s.left+s.width/2-c.left, sy=s.top+s.height/2-c.top, ex=e.left+e.width/2-c.left, ey=e.top+e.height/2-c.top;
        const ed=ELEMENTS.find(x=>x.id===el); activeEffects.push(new FlashBang());
        if(el==='THUNDER') playSE('thunder'); else if(el==='FIRE') playSE('fire'); else playSE('water');
        const onHit = () => { document.body.classList.add('earthquake'); setTimeout(()=>document.body.classList.remove('earthquake'), 400); for(let i=0;i<30;i++) activeEffects.push(new Particle(ex, ey, ed)); res(); };
        if(el==='THUNDER') activeEffects.push(new Lightning(sx,sy,ex,ey,onHit)); else activeEffects.push(new Projectile(sx,sy,ex,ey,ed,onHit));
    });

    if (!isDraw) {
        let isCritical = (p1Win && (p1WinCount === 3 || p1RoundWins === 3)) || (!p1Win && (p2WinCount === 3 || p2RoundWins === 3));
        if (isCritical) {
            activeEffects.push(new CriticalFlash());
            playSE('alert');
            await sleep(800);
        }

        await atk(p1Win?'p1-player-card':'p2-player-card', p1Win?'p2-player-card':'p1-player-card', p1Win?m1.element:m2.element);
        
        const targetCard = document.getElementById(p1Win?'p2-player-card':'p1-player-card');
        // 貯め（ヒットストップ）：当たった瞬間に一拍耐えてからダメージ
        if (targetCard && canvas) {
            const rr=targetCard.getBoundingClientRect(), cc=canvas.getBoundingClientRect();
            const ed2=ELEMENTS.find(x=>x.id===(p1Win?m1.element:m2.element));
            activeEffects.push(new ImpactGlow(rr.left-cc.left+rr.width/2, rr.top-cc.top+rr.height/2, ed2?ed2.color:'#ffffff'));
        }
        if (targetCard) {
            targetCard.style.transition = 'transform 0.35s ease, filter 0.35s ease';
            targetCard.style.transform = 'scale(0.96)';
            targetCard.style.filter = 'brightness(1.8)';
        }
        await sleep(380);
        if (targetCard) {
            targetCard.style.transform = '';
            targetCard.style.filter = '';
            targetCard.classList.add('shake');
            setTimeout(()=>targetCard.classList.remove('shake'), 400);
        }
        
        let wStat = p1Win ? st1 : st2; let lStat = p1Win ? st2 : st1;
        
        let diff = Math.abs(p1Tot - p2Tot);
        if (diff === 0) diff = 10;
        let baseDmg = Math.max(diff * 20, (diff * 100) + wStat.atk - Math.floor(lStat.def / 2));
        if (isCritical) baseDmg = Math.floor(baseDmg * 1.5);
        
        let loserGuard = p1Win ? p2GuardElement : p1GuardElement;
        let winnerMainElement = p1Win ? m1.element : m2.element;
        let loserGuardPower = p1Win ? p2Tot : p1Tot; 

        if (loserGuard && targetCard && canvas) {
            let gAdv = 0;
            if ((loserGuard==='FIRE'&&winnerMainElement==='THUNDER')||(loserGuard==='THUNDER'&&winnerMainElement==='WATER')||(loserGuard==='WATER'&&winnerMainElement==='FIRE')) {
                gAdv = 1; 
            } else if (loserGuard === winnerMainElement) {
                gAdv = 0; 
            } else {
                gAdv = -1; 
            }

            const r2 = targetCard.getBoundingClientRect(), c2 = canvas.getBoundingClientRect();
            const cx = r2.left - c2.left + r2.width / 2;
            const cy = r2.top - c2.top + r2.height / 2;
            const guardEl = ELEMENTS.find(e => e.id === loserGuard);
            
            let reduction = 0;
            let guardText = "";

            if (gAdv === 1) {
                let cutPercent = Math.min(loserGuardPower, 90); 
                reduction = Math.floor(baseDmg * (cutPercent / 100));
                guardText = `GUARD! -${cutPercent}%`;
            } else if (gAdv === 0) {
                reduction = loserGuardPower;
                guardText = `GUARD! -${reduction}`;
            } else {
                guardText = "SHIELD BROKEN!";
            }

            if (gAdv === -1) {
                // バリアが一瞬耐えてから砕ける
                await sleep(520);
                if(p1Win && p2ShieldFx) p2ShieldFx.shatter();
                if(!p1Win && p1ShieldFx) p1ShieldFx.shatter();

                playSE('glass'); 
                activeEffects.push(new ShieldBreakEffect(cx, cy, guardEl.color));
                activeEffects.push(new PopUpText(cx, cy + 30, guardText, '#9ca3af', 0.8));
                
                targetCard.classList.add('shake');
                setTimeout(()=>targetCard.classList.remove('shake'), 300);
                await sleep(400);
            } else {
                if (reduction > 0) {
                    activeEffects.push(new AbsorbFlash(cx, cy, r2.width, r2.height));
                    activeEffects.push(new PopUpText(cx, cy + 30, guardText, '#f97316', 0.6));
                    playSE('buff');
                    await sleep(600);
                    baseDmg = Math.max(10, baseDmg - reduction);
                }
            }
        }

        if (targetCard && canvas) {
            const r=targetCard.getBoundingClientRect(), c=canvas.getBoundingClientRect(); 
            activeEffects.push(new PopUpText(r.left-c.left+r.width/2, r.top-c.top-10, `-${baseDmg}`, '#ef4444', 1.2));
        }
        if(p1Win) hp2=Math.max(0,hp2-baseDmg); else hp1=Math.max(0,hp1-baseDmg);
    } else if (canvas) { 
        const c=canvas.getBoundingClientRect(); activeEffects.push(new PopUpText(c.width/2, c.height/2, 'DRAW!', '#9ca3af', 1.5)); 
    }

    const p1HpText = document.getElementById('p1-hp-text');
    const p2HpText = document.getElementById('p2-hp-text');
    const p1HpBar = document.getElementById('p1-hp-bar');
    const p2HpBar = document.getElementById('p2-hp-bar');
    if (p1HpText) p1HpText.textContent = hp1; 
    if (p2HpText) p2HpText.textContent = hp2;
    if (p1HpBar) p1HpBar.style.width = `${Math.max(0, (hp1 / (st1.hp||1500)) * 100)}%`;
    if (p2HpBar) p2HpBar.style.width = `${Math.max(0, (hp2 / (st2.hp||1500)) * 100)}%`;

    if(p1ShieldFx) p1ShieldFx.kill();
    if(p2ShieldFx) p2ShieldFx.kill();

    await sleep(1500);
    return { hp1: hp1, hp2: hp2 };
}

// Result Controls
const btnRestart = document.getElementById('btn-restart');
if (btnRestart) btnRestart.onclick = async () => {
    playSE('btn'); 
    const hostControls = document.getElementById('host-controls');
    if (hostControls) {
        hostControls.classList.add('hidden'); 
        hostControls.classList.remove('flex');
    }
    const rematchNotice = document.getElementById('host-rematch-notice');
    if (rematchNotice) rematchNotice.classList.add('hidden');
    
    const hp1 = (myPlayerInfo.stats && myPlayerInfo.stats.hp) ? Number(myPlayerInfo.stats.hp) : 1500; 
    const ref = doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId);
    
    if (isPlayingVsCpu) {
        isPlayingVsCpu = false;
        await updateDoc(ref, { 
            guestId: null, 
            p2Info: null, 
            p1Cards: null, 
            p2Cards: null, 
            p1Hp: hp1, 
            p2Hp: 1500, 
            phase: 'waiting', 
            guestWantsRematch: false, 
            updatedAt: new Date() 
        });
        
        const qrc = document.getElementById('waiting-qr-container');
        const btnQr = document.getElementById('btn-wait-show-qr');
        if(qrc && btnQr) {
            qrc.classList.add('hidden');
            qrc.classList.remove('flex');
            btnQr.textContent = 'QRコード表示';
        }
        
    } else {
        const snap = await getDoc(ref);
        const d = snap.exists() ? snap.data() : null;
        
        if (d && d.guestId) {
            const hp2 = (d.p2Info && d.p2Info.stats) ? (Number(d.p2Info.stats.hp) || 1500) : 1500;
            await updateDoc(ref, { 
                p1Hp: hp1, 
                p2Hp: hp2, 
                p1Cards: null, 
                p2Cards: null, 
                phase: 'waiting', 
                guestWantsRematch: false, 
                updatedAt: new Date() 
            });
        } else {
            await updateDoc(ref, { 
                guestId: null, 
                p2Info: null, 
                p1Cards: null, 
                p2Cards: null, 
                p1Hp: hp1, 
                p2Hp: 1500, 
                phase: 'waiting', 
                guestWantsRematch: false, 
                updatedAt: new Date() 
            });
            
            const qrc = document.getElementById('waiting-qr-container');
            const btnQr = document.getElementById('btn-wait-show-qr');
            if(qrc && btnQr) {
                qrc.classList.add('hidden');
                qrc.classList.remove('flex');
                btnQr.textContent = 'QRコード表示';
            }
        }
    }
};

const btnRestartCpu = document.getElementById('btn-restart-cpu');
if (btnRestartCpu) btnRestartCpu.onclick = () => window.continueCpuBattle(); 

const btnExitHost = document.getElementById('btn-exit-host');
if (btnExitHost) btnExitHost.onclick = async () => {
    playSE('btn'); if(confirm("解散しますか？")) { await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId), { phase: 'closed', updatedAt: new Date() }); location.reload(); }
};
const btnReqRematch = document.getElementById('btn-request-rematch');
if (btnReqRematch) btnReqRematch.onclick = async () => {
    playSE('btn'); 
    btnReqRematch.classList.add('hidden'); 
    const waitRestartText = document.getElementById('wait-restart-text');
    if (waitRestartText) waitRestartText.classList.remove('hidden');
    await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId), { guestWantsRematch: true, updatedAt: new Date() });
};
const btnExitGuest = document.getElementById('btn-exit-guest');
if (btnExitGuest) btnExitGuest.onclick = async () => {
    playSE('btn'); if(confirm("退出しますか？")) { await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId), { guestId: null, p2Info: null, p2Cards: null, updatedAt: new Date() }); location.reload(); }
};
const btnWaitExit = document.getElementById('btn-wait-exit');
if (btnWaitExit) btnWaitExit.onclick = () => { if (btnExitHost) btnExitHost.click(); };

const btnWaitShowQr = document.getElementById('btn-wait-show-qr');
if (btnWaitShowQr) btnWaitShowQr.onclick = () => { 
    const qrc = document.getElementById('waiting-qr-container');
    if (qrc) {
        qrc.classList.toggle('hidden'); 
        qrc.classList.toggle('flex'); 
        
        if (qrc.classList.contains('hidden')) {
            btnWaitShowQr.textContent = 'QRコード表示';
        } else {
            btnWaitShowQr.textContent = 'QRコード閉じる';
        }
    }
};

const btnWaitCopyLink = document.getElementById('btn-wait-copy-link');
if (btnWaitCopyLink) btnWaitCopyLink.onclick = () => { if (copyUrlBtn) copyUrlBtn.click(); };

let isDisconnecting = false;
const handleDisconnect = () => {
    if (isDisconnecting || !currentRoomId) return;
    isDisconnecting = true;
    const ref = doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId);
    if (isHost) { updateDoc(ref, { phase: 'closed', updatedAt: new Date() }).catch(()=>{}); } 
    else { updateDoc(ref, { guestId: null, p2Info: null, p2Cards: null, updatedAt: new Date() }).catch(()=>{}); }
};
window.addEventListener('pagehide', handleDisconnect);
window.addEventListener('beforeunload', handleDisconnect);

function renderSubpassList() {
    const list = document.getElementById('subpass-list');
    if (!list) return;
    list.innerHTML = '';
    if (!globalSettings.subPasswords || globalSettings.subPasswords.length === 0) {
        list.innerHTML = '<div class="text-[10px] text-gray-500 text-center">登録なし</div>';
        return;
    }
    globalSettings.subPasswords.forEach((hash, idx) => {
        const pass = shiftDecode(hash);
        const d = document.createElement('div');
        d.className = "flex justify-between items-center bg-gray-800 p-1 px-2 rounded mb-1";
        d.innerHTML = `<span class="text-xs text-white font-mono">${pass}</span>
                       <button class="text-[10px] bg-red-600 hover:bg-red-500 text-white px-2 py-0.5 rounded transition" data-idx="${idx}">削除</button>`;
        d.querySelector('button').onclick = async (e) => {
            const i = e.target.getAttribute('data-idx');
            playSE('btn');
            if (confirm(`「${pass}」を削除しますか？`)) {
                const newArray = [...globalSettings.subPasswords];
                newArray.splice(i, 1);
                try {
                    await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'global', 'settings'), { subPasswords: newArray });
                } catch(err) { alert("削除エラー: " + err.message); }
            }
        };
        list.appendChild(d);
    });
}

let unsubscribeRooms = null;

function startPublicRoomsListener() {
    if(unsubscribeRooms) unsubscribeRooms();
    const listEl = document.getElementById('public-rooms-list');
    if (!listEl) return;
    
    const q = query(
        collection(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL),
        where('isPublic', '==', true)
    );

    unsubscribeRooms = onSnapshot(q, (snapshot) => {
        listEl.innerHTML = '';
        
        const tenMinsAgo = Date.now() - 600000;
        let activeRooms = [];
        
        snapshot.forEach(docSnap => {
            try {
                const d = docSnap.data();
                if(!d) return;
                
                let lastTime = 0;
                try {
                    if (d.updatedAt) {
                        lastTime = typeof d.updatedAt.toMillis === 'function' ? d.updatedAt.toMillis() : (typeof d.updatedAt.getTime === 'function' ? d.updatedAt.getTime() : Date.now());
                    } else if (d.createdAt) {
                        lastTime = typeof d.createdAt.toMillis === 'function' ? d.createdAt.toMillis() : (typeof d.createdAt.getTime === 'function' ? d.createdAt.getTime() : Date.now());
                    }
                } catch(e) { lastTime = Date.now() - 99999999; }
                
                if (isNaN(lastTime)) lastTime = 0;

                if (d.phase !== 'closed' && (d.phase === 'waiting' || d.phase === 'action') && (!d.guestId || d.guestId === 'CPU_BOT') && lastTime >= tenMinsAgo) {
                    activeRooms.push({ id: docSnap.id, data: d, time: lastTime });
                }
            } catch (err) { console.warn("壊れた部屋データをスキップしました", err); }
        });
        
        activeRooms.sort((a, b) => b.time - a.time);
        activeRooms = activeRooms.slice(0, 10);

        if(activeRooms.length === 0) {
            listEl.innerHTML = '<div class="text-[10px] text-gray-600 text-center py-4 font-bold tracking-widest absolute inset-0 flex items-center justify-center">NO ROOMS AVAILABLE</div>';
            return;
        }

        activeRooms.forEach(roomInfo => {
            try {
                const d = roomInfo.data;
                const roomId = roomInfo.id;
                
                const p1 = d.p1Info || {};
                const safeName = (p1.name && typeof p1.name === 'string' && p1.name.trim() !== '') ? p1.name : 'UNKNOWN';
                const safeStats = p1.stats || defaultStats;
                
                let rColor = 'text-gray-400 border-gray-500 bg-black';
                const rar = safeStats.rarity || 'N';
                
                if (rar === 'EX') rColor = 'text-white border-white bg-gradient-to-r from-purple-500 via-pink-500 to-red-500';
                else if (rar === 'UR++') rColor = 'text-red-500 border-red-500 bg-red-500/20';
                else if (rar === 'UR+') rColor = 'text-orange-500 border-orange-500 bg-orange-500/20';
                else if (typeof rar === 'string' && (rar.includes('UR') || rar.includes('SSR'))) rColor = 'text-brand-rare border-brand-rare bg-brand-rare/20';
                else if (typeof rar === 'string' && rar.includes('SR')) rColor = 'text-brand-epic border-brand-epic bg-brand-epic/20';
                
                let iconHtml = `<div class="w-full h-full flex items-center justify-center text-[10px] font-bold text-white">${safeName.charAt(0).toUpperCase()}</div>`;
                if (p1.iconData && typeof p1.iconData === 'string') {
                    if (p1.iconData.startsWith('http') || p1.iconData.startsWith('data:image')) {
                        iconHtml = `<img src="${p1.iconData}" class="w-full h-full object-cover" onerror="this.style.display='none'">`;
                    } else {
                        iconHtml = `<div class="w-full h-full flex items-center justify-center text-sm">${p1.iconData}</div>`;
                    }
                }
                
                const el = document.createElement('div');
                el.className = "flex items-center justify-between bg-gray-800 p-1.5 rounded mb-1.5 border border-gray-600 shadow-sm hover:border-blue-500 transition";
                el.innerHTML = `
                    <div class="flex items-center gap-2">
                        <div class="w-8 h-8 rounded-full bg-gray-700 overflow-hidden border border-gray-500 shrink-0 relative shadow-inner">
                            ${iconHtml}
                            <div class="absolute bottom-0 right-0 bg-black/80 ${rColor.split(' ')[0]} text-[7px] font-black px-1 rounded-sm border ${rColor.split(' ')[1]} shadow-sm">${rar}</div>
                        </div>
                        <div class="flex flex-col leading-none">
                            <span class="text-[11px] font-bold text-white truncate max-w-[100px] mb-0.5">${safeName}</span>
                            <div class="flex gap-1 items-center">
                                <span class="text-[8px] px-1 rounded border font-bold ${rColor}">${rar}</span>
                                <span class="text-[8px] text-gray-400 font-mono">ID: ${roomId}</span>
                            </div>
                        </div>
                    </div>
                    <button class="bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-bold px-4 py-2 rounded shadow transition btn-quick-join" data-id="${roomId}">参加</button>
                `;
                el.querySelector('.btn-quick-join').onclick = (e) => {
                    playSE('btn');
                    const inputRoom = document.getElementById('input-room');
                    if (inputRoom) inputRoom.value = e.target.getAttribute('data-id');
                    const btnJoin = document.getElementById('btn-join');
                    if (btnJoin) btnJoin.click();
                };
                listEl.appendChild(el);
            } catch(err) { console.warn("部屋のUI描画エラーを回避", err); }
        });
    });
}

function generateSafeQR(elementId, text) {
    const el = document.getElementById(elementId);
    if (!el) return;
    el.innerHTML = ''; 
    try {
        if (text.length > 1000) {
            el.innerHTML = '<div class="text-[10px] text-red-500 text-center p-2 bg-gray-200 rounded flex items-center justify-center h-full">制限のためQR不可</div>';
            return;
        }
        new QRCode(el, { text: text, width: 128, height: 128, correctLevel: QRCode.CorrectLevel.L });
    } catch (e) {
        console.error("QR Code Error:", e);
        el.innerHTML = '<div class="text-[10px] text-red-500 text-center p-2 bg-gray-200 rounded flex items-center justify-center h-full">QR生成エラー</div>';
    }
}
window.generateSafeQR = generateSafeQR;

const appUrl = window.location.origin + window.location.pathname;
const urlParams2 = new URLSearchParams(window.location.search);
const roomParam2 = urlParams2.get('room');
if (roomParam2) { 
    const inputRoom = document.getElementById('input-room');
    if (inputRoom) inputRoom.value = roomParam2; 
}

const toggleBgmBtn = document.getElementById('btn-toggle-bgm');
if (toggleBgmBtn) toggleBgmBtn.onclick = () => {
    playSE('btn');
    isBgmMuted = !isBgmMuted;
    toggleBgmBtn.textContent = isBgmMuted ? "🔇" : "🔊";
    if(isBgmMuted) battleBgm.pause();
    else if(!bgmRestartTimer && (bgmContext === 'lobby' || bgmContext === 'battle' || bgmContext === 'story')) { battleBgm.volume(bgmContext === 'story' ? 0.15 : BGM_VOLUME); if(!battleBgm.playing()) battleBgm.play(); }
};

const showQrBtn = document.getElementById('btn-show-qr');
if (showQrBtn) showQrBtn.onclick = () => { 
    playSE('btn'); 
    const modalQr = document.getElementById('modal-qr');
    if (modalQr) modalQr.classList.remove('hidden'); 
    const inputAppUrl = document.getElementById('input-app-url');
    if (inputAppUrl) inputAppUrl.value = appUrl;
    generateSafeQR("qrcode-app", appUrl);
};

const qrCloseBtn = document.getElementById('btn-qr-close');
if (qrCloseBtn) qrCloseBtn.onclick = () => { 
    playSE('btn'); 
    const modalQr = document.getElementById('modal-qr');
    if (modalQr) modalQr.classList.add('hidden'); 
};

const copyUrlBtn = document.getElementById('btn-copy-url');
if (copyUrlBtn) copyUrlBtn.onclick = async () => { 
    playSE('btn');
    const inputAppUrl = document.getElementById('input-app-url');
    const u = inputAppUrl ? inputAppUrl.value : appUrl;
    try {
        if(navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(u); }
        else { const t = document.createElement("textarea"); t.value = u; t.style.position = "fixed"; t.style.left = "-999999px"; t.style.top = "-999999px"; document.body.appendChild(t); t.focus(); t.select(); document.execCommand('copy'); t.remove(); }
        setTimeout(() => alert("URLをコピーしました！"), 100);
    } catch(e) { alert("コピーに失敗しました。URLを長押しして手動でコピーしてください。"); }
};

const adminCloseBtn = document.getElementById('btn-admin-close');
if (adminCloseBtn) adminCloseBtn.onclick = () => { 
    playSE('btn'); 
    const modalAdmin = document.getElementById('modal-admin');
    if (modalAdmin) modalAdmin.classList.add('hidden'); 
};

// ==========================================
// ★ グリーンバック完全復旧＆「配信中」表示の自動非表示処理
// ==========================================
let isGreenbackActive = false;

function ensureGreenbackStyle() {
    if (document.getElementById('gb-override-style')) return;
    const style = document.createElement('style');
    style.id = 'gb-override-style';
    style.innerHTML = `
        body.gb-mode,
        body.gb-mode .app-container,
        body.gb-mode #battle-area,
        body.gb-mode #battle-field,
        body.gb-mode #lobby-ui {
            background-color: #00FF00 !important;
            background-image: none !important;
        }
        /* 背景画像要素（テーブルマット等の透過・全画面背景）をグリーンバック中は隠す */
        body.gb-mode #battle-area > img,
        body.gb-mode #battle-field > img,
        body.gb-mode .app-container > img,
        body.gb-mode .bg-mat-img,
        body.gb-mode [id*="bg-img"],
        body.gb-mode [class*="bg-[url"] {
            background-image: none !important;
        }
        body.gb-mode .gb-hidden-target {
            display: none !important;
            opacity: 0 !important;
            pointer-events: none !important;
        }
    `;
    document.head.appendChild(style);
}

function toggleStreamIndicatorsForGreenback(hide) {
    // 1. 「配信中」「LIVE」「ON AIR」などの文字を含むバッジ・表示要素を自動検出して隠す
    const allEls = document.querySelectorAll('div, span, p, header, badge');
    allEls.forEach(el => {
        if (el.children.length <= 2) {
            const txt = (el.textContent || '').trim();
            if (txt === '配信中' || txt === '🔴 配信中' || txt === '● 配信中' || txt === 'LIVE' || txt === '🔴 LIVE' || txt === 'ON AIR' || (txt.includes('配信中') && txt.length <= 12)) {
                if (hide) {
                    el.classList.add('gb-hidden-target');
                    if (el.parentElement && el.parentElement.children.length <= 2 && el.parentElement.id !== 'battle-area' && el.parentElement.id !== 'lobby-ui') {
                        el.parentElement.classList.add('gb-hidden-target');
                    }
                } else {
                    el.classList.remove('gb-hidden-target');
                    if (el.parentElement) el.parentElement.classList.remove('gb-hidden-target');
                }
            }
        }
    });

    // 2. 背景として敷かれている全画面の <img> タグ（プレイヤーカードやアイコン以外）を自動判別して隠す
    const containers = [document.querySelector('.app-container'), document.getElementById('battle-area'), document.getElementById('battle-field')];
    containers.forEach(c => {
        if (!c) return;
        Array.from(c.children).forEach(child => {
            if (child.tagName === 'IMG' || (child.classList && (child.classList.contains('inset-0') || child.classList.contains('pointer-events-none')) && child.id !== 'effect-canvas' && child.id !== 'waiting-overlay' && child.id !== 'result-message' && child.id !== 'story-overlay')) {
                if (!child.querySelector('#p1-player-card') && !child.querySelector('#hand-cards')) {
                    if (hide) child.classList.add('gb-hidden-target');
                    else child.classList.remove('gb-hidden-target');
                }
            }
        });
    });
}

const greenbackBtn = document.getElementById('btn-greenback');
if (greenbackBtn) {
    greenbackBtn.onclick = () => { 
        playSE('btn'); 
        ensureGreenbackStyle();
        isGreenbackActive = !isGreenbackActive;

        const ba = document.getElementById('battle-area'); 
        const bf = document.getElementById('battle-field');
        const lu = document.getElementById('lobby-ui');
        const appEl = document.querySelector('.app-container');
        
        if (!isGreenbackActive) {
            // グリーンバック OFF（元の背景画像・表示に戻す）
            document.body.classList.remove('gb-mode');
            if (ba) {
                ba.classList.remove('bg-[#00FF00]');
                ba.style.backgroundColor = '';
                ba.style.backgroundImage = '';
            }
            if (bf) {
                bf.style.backgroundColor = '';
                bf.style.backgroundImage = '';
            }
            if (appEl) {
                appEl.style.backgroundColor = '';
                appEl.style.backgroundImage = '';
            }
            if (lu) {
                lu.classList.remove('bg-transparent');
                lu.style.backgroundColor = '';
                lu.style.backgroundImage = '';
            }
            toggleStreamIndicatorsForGreenback(false);
            greenbackBtn.classList.remove('bg-green-700', 'text-white', 'opacity-100');
            greenbackBtn.classList.add('bg-gray-800/50', 'text-transparent', 'opacity-50');
        } else {
            // グリーンバック ON（背景画像を消して #00FF00 に強制統一＆「配信中」表示を消す）
            document.body.classList.add('gb-mode');
            if (ba) {
                ba.classList.remove('bg-transparent');
                ba.classList.add('bg-[#00FF00]');
                ba.style.setProperty('background-color', '#00FF00', 'important');
                ba.style.setProperty('background-image', 'none', 'important');
            }
            if (bf) {
                bf.style.setProperty('background-color', '#00FF00', 'important');
                bf.style.setProperty('background-image', 'none', 'important');
            }
            if (appEl) {
                appEl.style.setProperty('background-color', '#00FF00', 'important');
                appEl.style.setProperty('background-image', 'none', 'important');
            }
            if (lu) {
                lu.classList.remove('bg-gray-900/95');
                lu.classList.add('bg-transparent');
                lu.style.setProperty('background-color', '#00FF00', 'important');
                lu.style.setProperty('background-image', 'none', 'important');
            }
            toggleStreamIndicatorsForGreenback(true);
            greenbackBtn.classList.add('bg-green-700', 'text-white', 'opacity-100');
            greenbackBtn.classList.remove('bg-gray-800/50', 'text-transparent', 'opacity-50');
        }
    };
}

const showAdminBtn = document.getElementById('btn-show-admin');
if (showAdminBtn) showAdminBtn.onclick = async () => { 
    playSE('btn'); 
    
    window.renderStoryAdminUI();
    
    const aiStudioBtn = document.getElementById('btn-admin-ai-studio');
    const modalAdmin = document.getElementById('modal-admin');

    if (globalSettings.adminUid && currentUserAccount && currentUserAccount.id === globalSettings.adminUid) {
        isMainHost = true;
        if (aiStudioBtn) aiStudioBtn.classList.remove('hidden');
        if (modalAdmin) modalAdmin.classList.remove('hidden');
        return;
    }
    
    const savedAuth = sessionStorage.getItem('elem_clash_host_auth');
    if (savedAuth === 'main') {
        isMainHost = true;
        if (aiStudioBtn) aiStudioBtn.classList.remove('hidden');
        if (modalAdmin) modalAdmin.classList.remove('hidden');
        return;
    } else if (savedAuth === 'sub') {
        isSubHost = true;
        if (aiStudioBtn) aiStudioBtn.classList.add('hidden'); 
        if (modalAdmin) modalAdmin.classList.remove('hidden');
        return;
    }

    if (!globalSettings.adminUid) {
        if (!currentUserAccount) {
            alert("【初期設定】\nまずは「DORA-PASS連携」からGoogleアカウントでログインしてください。\n最初のログイン者が管理者として登録されます。");
            return;
        }
        if (confirm(`【初期設定】\n現在のアカウント（${currentUserAccount.name}）を管理者として登録しますか？`)) {
            const settingsRef = doc(db, 'artifacts', appIdStr, 'public', 'data', 'global', 'settings');
            await setDoc(settingsRef, { adminUid: currentUserAccount.id }, { merge: true });
            alert("管理者として登録されました！\n緊急用パスワードも必ず設定しておいてください。");
            isMainHost = true;
            if (aiStudioBtn) aiStudioBtn.classList.remove('hidden');
            if (modalAdmin) modalAdmin.classList.remove('hidden');
        }
        return;
    }

    authAction = 'admin';
    const inputEmergencyPass = document.getElementById('input-emergency-pass');
    if (inputEmergencyPass) inputEmergencyPass.value = '';
    const modalEmergencyAuth = document.getElementById('modal-emergency-auth');
    if (modalEmergencyAuth) modalEmergencyAuth.classList.remove('hidden');
};

const toggleAnyoneBtn = document.getElementById('btn-toggle-anyone');
if (toggleAnyoneBtn) toggleAnyoneBtn.onclick = async () => {
    playSE('btn');
    const newVal = !globalSettings.anyoneCanHost;
    try { 
        await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'global', 'settings'), { anyoneCanHost: newVal }); 
    } catch(e) { alert("切替エラー: " + e.message); }
};

const addSubpassBtn = document.getElementById('btn-add-subpass');
if (addSubpassBtn) addSubpassBtn.onclick = async () => {
    playSE('btn');
    const inputSubpass = document.getElementById('input-subpass');
    const pass = inputSubpass ? inputSubpass.value.trim() : '';
    if(!pass) return alert("パスワードを入力してください");
    const hashed = shiftEncode(pass);
    if(globalSettings.subPasswords && globalSettings.subPasswords.includes(hashed)) return alert("すでに追加されています");
    
    const newArray = [...(globalSettings.subPasswords || []), hashed];
    try {
        await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'global', 'settings'), { subPasswords: newArray });
        alert("サブホストパスワードを追加しました。");
        if (inputSubpass) inputSubpass.value = '';
    } catch(e) { alert("追加エラー: " + e.message); }
};

const deleteZombiesBtn = document.getElementById('btn-delete-zombies');
if (deleteZombiesBtn) deleteZombiesBtn.onclick = async () => {
    playSE('btn');
    if(!confirm("古い部屋（5分以上更新がない部屋）や、解散済みの部屋を一括削除しますか？")) return;
    try {
        const snap = await getDocs(collection(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL));
        let count = 0;
        const promises = [];
        const fiveMinsAgo = Date.now() - 300000;
        
        snap.forEach(d => { 
            const data = d.data();
            const lastTime = data.updatedAt ? (data.updatedAt.toMillis ? data.updatedAt.toMillis() : data.updatedAt.getTime()) : 
                            (data.createdAt ? (data.createdAt.toMillis ? data.createdAt.toMillis() : data.createdAt.getTime()) : 0);
            
            if (data.phase === 'closed' || (lastTime > 0 && lastTime < fiveMinsAgo)) {
                promises.push(deleteDoc(d.ref)); 
                count++;
            }
        });
        
        if (count === 0) {
            alert("削除対象の部屋はありませんでした。");
            return;
        }
        
        await Promise.all(promises);
        alert(`${count}件の古い部屋を削除しました。`);
    } catch(e) {
        alert("削除エラー: " + e.message);
    }
};

const resetRankingBtn = document.getElementById('btn-reset-ranking');
if (resetRankingBtn) resetRankingBtn.onclick = async () => {
    playSE('btn');
    if(!confirm("本当にランキングデータをすべてリセットしますか？")) return;
    try {
        const snap = await getDocs(collection(db, 'artifacts', appIdStr, 'public', 'data', 'rankings'));
        const promises = [];
        snap.forEach(d => { promises.push(deleteDoc(d.ref)); });
        await Promise.all(promises);
        alert("ランキングをリセットしました。");
    } catch(e) { alert("リセットエラー: " + e.message); }
};

const showRankingBtn = document.getElementById('btn-show-ranking');
if (showRankingBtn) showRankingBtn.onclick = async () => { 
    playSE('btn'); 
    const modalRanking = document.getElementById('modal-ranking');
    if (modalRanking) modalRanking.classList.remove('hidden'); 
    const listEl = document.getElementById('ranking-list');
    if (!listEl) return;
    listEl.innerHTML = '<div class="text-center text-gray-500 py-4 text-sm animate-pulse">読み込み中...</div>';
    
    try {
        const q = query(collection(db, 'artifacts', appIdStr, 'public', 'data', 'rankings'), orderBy('wins', 'desc'), limit(15));
        const snap = await getDocs(q);
        if(snap.empty) {
            listEl.innerHTML = '<div class="text-center text-gray-500 py-4 text-sm font-bold">まだ対戦記録がありません</div>';
            return;
        }
        let html = '';
        let rank = 1;
        snap.forEach(documentSnapshot => {
            const d = documentSnapshot.data();
            let rankColor = 'text-gray-500';
            if(rank === 1) rankColor = 'text-yellow-400 drop-shadow-[0_0_8px_rgba(250,204,21,0.8)]';
            else if(rank === 2) rankColor = 'text-gray-300 drop-shadow-[0_0_5px_rgba(209,213,219,0.8)]';
            else if(rank === 3) rankColor = 'text-orange-400 drop-shadow-[0_0_5px_rgba(251,146,60,0.8)]';
            
            html += `
                <div class="flex items-center justify-between bg-gray-900 p-3 rounded mb-2 border border-gray-700 shadow-md">
                    <div class="flex items-center gap-3">
                        <div class="text-xl font-black ${rankColor} w-6 text-center italic">${rank}</div>
                        <div class="w-10 h-10 rounded-full bg-gray-700 overflow-hidden border-2 border-gray-50 flex items-center justify-center shadow-inner relative">
                            ${d.iconData ? (d.iconData.startsWith('http') || d.iconData.startsWith('data:image') ? `<img src="${d.iconData}" class="w-full h-full object-cover">` : `<div class="w-full h-full flex items-center justify-center text-xl">${d.iconData}</div>`) : `<span class="text-xs font-bold text-white">${(d.name||'?').charAt(0).toUpperCase()}</span>`}
                        </div>
                        <div class="font-bold text-sm text-white truncate max-w-[120px]">${d.name || 'UNKNOWN'}</div>
                    </div>
                    <div class="font-black text-yellow-400 drop-shadow-md text-xl">${d.wins} <span class="text-[10px] text-gray-500 font-bold">WINS</span></div>
                </div>
            `;
            rank++;
        });
        listEl.innerHTML = html;
    } catch(e) {
        listEl.innerHTML = '<div class="text-center text-red-500 py-4 text-sm">エラーが発生しました</div>';
        console.error(e);
    }
};

const rankingCloseBtn = document.getElementById('btn-ranking-close');
if (rankingCloseBtn) rankingCloseBtn.onclick = () => {
    playSE('btn'); 
    const modalRanking = document.getElementById('modal-ranking');
    if (modalRanking) modalRanking.classList.add('hidden'); 
};

async function updateRankingStats(uid, name, iconData) {
    if(!uid || uid === 'CPU_BOT') return; 
    try {
        const ref = doc(db, 'artifacts', appIdStr, 'public', 'data', 'rankings', uid);
        await setDoc(ref, { 
            name: name || 'NO NAME', 
            iconData: iconData || null, 
            wins: increment(1), 
            lastUpdate: new Date() 
        }, { merge: true });
    } catch(e) { console.error("Ranking update failed:", e); }
}

const showEmotesBtn = document.getElementById('btn-show-emotes');
if (showEmotesBtn) showEmotesBtn.onclick = () => {
    playSE('btn');
    const modalEmotes = document.getElementById('modal-emotes');
    if (modalEmotes) modalEmotes.classList.toggle('hidden');
};
const closeEmotesBtn = document.getElementById('btn-close-emotes');
if (closeEmotesBtn) closeEmotesBtn.onclick = () => {
    playSE('btn');
    const modalEmotes = document.getElementById('modal-emotes');
    if (modalEmotes) modalEmotes.classList.add('hidden');
};

document.querySelectorAll('.emote-btn').forEach(btn => {
    btn.onclick = async (e) => {
        playSE('btn');
        const modalEmotes = document.getElementById('modal-emotes');
        if (modalEmotes) modalEmotes.classList.add('hidden');
        if(!currentRoomId) return;
        const emote = e.target.getAttribute('data-emote');
        const field = isHost ? 'p1Emote' : 'p2Emote';
        
        try {
            await setDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId, 'emotes', 'latest'), {
                [field]: { emoji: emote, time: Date.now() }
            }, { merge: true });
        } catch(err) { console.error("Emote error", err); }
    };
});

let emoteUnsub = null;
let lastP1EmoteTime = 0;
let lastP2EmoteTime = 0;

function startEmoteListener(roomId) {
    if(emoteUnsub) emoteUnsub();
    lastP1EmoteTime = 0; lastP2EmoteTime = 0;
    
    emoteUnsub = onSnapshot(doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, roomId, 'emotes', 'latest'), snap => {
        const d = snap.data();
        if(!d) return;

        if (d.p1Emote && d.p1Emote.time > lastP1EmoteTime) {
            lastP1EmoteTime = d.p1Emote.time;
            if (Date.now() - d.p1Emote.time < 5000) showEmote('p1', d.p1Emote.emoji);
        }
        if (d.p2Emote && d.p2Emote.time > lastP2EmoteTime) {
            lastP2EmoteTime = d.p2Emote.time;
            if (Date.now() - d.p2Emote.time < 5000) showEmote('p2', d.p2Emote.emoji);
        }
    });
}

function showEmote(player, emoji) {
    const container = document.getElementById(`${player}-area`);
    if(!container) return;
    const bubble = document.createElement('div');
    bubble.className = 'emote-bubble';
    bubble.textContent = emoji;
    bubble.style.left = '50%';
    bubble.style.top = '-10px';
    bubble.style.marginLeft = '-1rem'; 
    container.appendChild(bubble);
    setTimeout(() => { if(bubble.parentNode) bubble.remove(); }, 2000);
}

function switchView(v) {
    const lobbyUi = document.getElementById('lobby-ui');
    const battleField = document.getElementById('battle-field');
    const handUi = document.getElementById('hand-ui');
    const topBtns = document.getElementById('top-buttons');
    
    if (lobbyUi) lobbyUi.classList.add('hidden'); 
    if (battleField) battleField.classList.add('hidden'); 
    if (handUi) handUi.classList.add('hidden');
    
    if(v==='lobby') { 
        if (lobbyUi) lobbyUi.classList.remove('hidden'); 
        showWaiting(false); 
        const btnSurrender = document.getElementById('btn-surrender');
        if (btnSurrender) btnSurrender.classList.add('hidden'); 
        const btnShowEmotes = document.getElementById('btn-show-emotes');
        if (btnShowEmotes) btnShowEmotes.classList.add('hidden');
        if(topBtns) topBtns.classList.remove('hidden');
    }
    else if(v==='hand') { 
        if (battleField) battleField.classList.remove('hidden'); 
        if (handUi) handUi.classList.remove('hidden'); 
        showWaiting(false); 
        const btnShowEmotes = document.getElementById('btn-show-emotes');
        if (btnShowEmotes) btnShowEmotes.classList.remove('hidden');
        if(topBtns) topBtns.classList.add('hidden');
    }
    
    // ★ 画面切り替え（ロビー ⇔ バトル）時にもグリーンバック状態を維持
    if (isGreenbackActive) {
        toggleStreamIndicatorsForGreenback(true);
    }
}

function showWaiting(s, withQR = false) { 
    const ov = document.getElementById('waiting-overlay'); 
    const ctr = document.getElementById('waiting-invite-controls');
    if (!ov) return;
    s ? ov.classList.remove('hidden') : ov.classList.add('hidden');
    if(withQR) { 
        if (ctr) ctr.classList.remove('hidden'); 
        const waitingRoomDisplay = document.getElementById('waiting-room-display');
        if (waitingRoomDisplay) waitingRoomDisplay.classList.remove('hidden');
        const waitingRoomText = document.getElementById('waiting-room-text');
        if (waitingRoomText) waitingRoomText.textContent = currentRoomId;
        generateSafeQR("qrcode-room", appUrl + "?room=" + currentRoomId); 
    }
    else { 
        if (ctr) ctr.classList.add('hidden'); 
        const waitingRoomDisplay = document.getElementById('waiting-room-display');
        if (waitingRoomDisplay) waitingRoomDisplay.classList.add('hidden');
    }

    const waitingTitle = document.getElementById('waiting-title');
    if (s && isHost && isStoryBattle) {
        if (waitingTitle) waitingTitle.textContent = "WAITING FOR BATTLE...";
        if (ctr) ctr.classList.add('hidden');
    } else {
        if (waitingTitle) waitingTitle.textContent = "WAITING FOR OPPONENT...";
    }
}
// ==========================================
// 【パート2 / 3】ここまで（すぐ下にパート3を貼り付けてください）
// ==========================================
// ==========================================
// 【パート3 / 3】ここからコピーしてパート2のすぐ下に貼り付け
// ==========================================

function drawHand() { myHand = [rndCard(), rndCard(), rndCard(), rndCard(), rndCard()]; selectedIndices = []; renderHand(); }

function renderHand() {
    const hc = document.getElementById('hand-cards'); 
    if (!hc) return;
    hc.innerHTML = '';
    
    const isActive = (
        currentPhase === 'waiting' && 
        !isAnimating && 
        currentRoomData && 
        currentRoomData.guestId && 
        (isHost ? !currentRoomData.p1Cards : !currentRoomData.p2Cards)
    );
    
    myHand.forEach((c, i) => {
        const el = ELEMENTS.find(e => e.id === c.element); const d = document.createElement('div');
        d.className = `hand-card element-${c.element} ${!isActive?'disabled':''}`;
        let idx = selectedIndices.indexOf(i);
        d.innerHTML = `<div class="text-2xl leading-none mb-1">${el.icon}</div><div class="text-3xl font-black text-gray-900 leading-none">${c.power}</div>`;
        if(idx !== -1) { d.classList.add('selected'); d.innerHTML += `<div class="absolute -top-2 -right-2 bg-red-600 text-white font-black rounded-full w-6 h-6 flex items-center justify-center text-xs shadow border-2 border-white z-10">${idx + 1}</div>`; }
        
        d.onclick = () => {
            if(!isActive) return; playSE('select');
            if(idx !== -1) selectedIndices.splice(idx,1); else if(selectedIndices.length<3) selectedIndices.push(i); renderHand();
        };
        hc.appendChild(d);
    });
    
    const bc = document.getElementById('btn-confirm');
    if (!bc) return;
    if(selectedIndices.length === 3 && isActive) { 
        bc.disabled = false; 
        bc.className = "w-full max-w-sm bg-blue-600 hover:bg-blue-500 text-white font-bold py-3 rounded-lg shadow-[0_0_15px_rgba(59,130,246,0.8)] transition-all"; 
        bc.textContent = "CONFIRM 3 CARDS"; 
    } else { 
        bc.disabled = true; 
        bc.className = "w-full max-w-sm bg-gray-800 text-gray-500 font-bold py-3 rounded-lg cursor-not-allowed"; 
        bc.textContent = `SELECT CARDS (${selectedIndices.length}/3)`; 
    }
}

const btnConfirm = document.getElementById('btn-confirm');
if (btnConfirm) btnConfirm.addEventListener('click', async () => {
    playSE('btn'); if(selectedIndices.length !== 3 || currentPhase !== 'waiting') return;
    const sCards = selectedIndices.map(i => myHand[i]);
    
    if (currentRoomData) { if (isHost) currentRoomData.p1Cards = sCards; else currentRoomData.p2Cards = sCards; }
    renderHand();

    for(let i=0;i<3;i++) {
        const slot = document.getElementById(isHost?`p1-slot-${i}`:`p2-slot-${i}`);
        if (slot) slot.innerHTML = `<div class="card-inner">${getCardBackHTML()}</div>`;
    }
    
    showWaiting(true, (!currentRoomData?.guestId && isHost)); 
    if (btnConfirm) {
        btnConfirm.textContent = "SET COMPLETED"; 
        btnConfirm.disabled = true;
    }
    
    const ref = doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId);
    await updateDoc(ref, Object.assign(isHost ? { p1Cards: sCards } : { p2Cards: sCards }, { updatedAt: new Date() }));
});

const btnCreate = document.getElementById('btn-create');
if (btnCreate) btnCreate.addEventListener('click', () => {
    playSE('btn'); if(!currentUser) return; saveProfile();
    
    if (globalSettings.anyoneCanHost || isMainHost || isSubHost) {
        doCreateRoom();
        return;
    }
    
    if (globalSettings.adminUid && currentUserAccount && currentUserAccount.id === globalSettings.adminUid) {
        isMainHost = true;
        doCreateRoom();
        return;
    }
    
    authAction = 'create'; 
    const inputEmergencyPass = document.getElementById('input-emergency-pass');
    if (inputEmergencyPass) inputEmergencyPass.value = '';
    const modalEmergencyAuth = document.getElementById('modal-emergency-auth');
    if (modalEmergencyAuth) modalEmergencyAuth.classList.remove('hidden'); 
});

async function doCreateRoom(isStoryMode = false) {
    window.showLoading("CREATING ROOM...");
    
    try {
        // ★ 先に新しい部屋IDを決める
        const newRoomId = Math.floor(1000 + Math.random() * 9000).toString(); 
        currentRoomId = newRoomId;
        isHost = true; 
        currentPhase = 'waiting'; 
        currentRoomData = null;
        isPlayingVsCpu = false; 

        // ★ 今作った新しい部屋（d.id !== newRoomId）は絶対に閉じないように除外して裏で掃除する
        if (currentUser && currentUser.uid) {
            const q = query(collection(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL), where('hostId', '==', currentUser.uid));
            getDocs(q).then(snap => {
                snap.forEach(d => {
                    if (d.id !== newRoomId && d.data().phase !== 'closed') {
                        updateDoc(d.ref, { phase: 'closed', updatedAt: new Date() }).catch(()=>{});
                    }
                });
            }).catch(e => console.warn("Cleanup error", e));
        }
        
        const roomIdText = document.getElementById('room-id-text');
        if (roomIdText) roomIdText.textContent = currentRoomId; 
        const roomDisplay = document.getElementById('room-display');
        if (roomDisplay) roomDisplay.classList.remove('hidden');
        
        const hp = (myPlayerInfo.stats && myPlayerInfo.stats.hp) ? Number(myPlayerInfo.stats.hp) : 1500;
        const checkPublic = document.getElementById('check-public');
        const isPublic = checkPublic ? checkPublic.checked : true;
        
        const curCoins = myPlayerInfo.coins !== undefined ? myPlayerInfo.coins : (myPlayerInfo.bp || 0);
        const safeP1Info = JSON.parse(JSON.stringify({
            name: myPlayerInfo.name || "PLAYER",
            iconData: myPlayerInfo.iconData || null,
            cardData: myPlayerInfo.cardData || null,
            stats: myPlayerInfo.stats || defaultStats,
            coins: curCoins,
            bp: curCoins,
            clearCounts: myPlayerInfo.clearCounts || {}
        }));

        const initialRoomData = { 
            hostId: currentUser ? currentUser.uid : 'anon', 
            guestId: null, 
            p1Info: safeP1Info, 
            p2Info: null, 
            p1Hp: hp, p2Hp: hp, p1MaxHp: hp, p2MaxHp: hp, 
            p1Cards: null, p2Cards: null, 
            phase: 'waiting',
            isPublic: isStoryMode ? false : isPublic, 
            createdAt: new Date(),
            updatedAt: new Date()
        };

        await setDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId), initialRoomData);
        currentRoomData = initialRoomData;
        
        const p1Status = document.getElementById('p1-status');
        const p2Status = document.getElementById('p2-status');
        if (p1Status) {
            p1Status.textContent="YOU"; 
            p1Status.className="text-[10px] font-black bg-blue-900/80 px-2 py-0.5 rounded border border-blue-500 mb-2";
        }
        if (p2Status) {
            p2Status.textContent="OPPONENT";
            p2Status.className="text-[10px] font-black bg-red-900/80 px-2 py-0.5 rounded border border-red-500 mb-2 opacity-0";
        }
        
        startListener(currentRoomId); 
        startEmoteListener(currentRoomId); 
        drawHand(); 
        switchView('hand'); 
        
        if (isStoryMode) {
            showWaiting(false);
            window.startStoryStage();
        } else {
            showWaiting(true, true); 
            playBattleBgm();
        }
        
        return true;
    } catch (e) {
        console.error("Room creation error:", e);
        alert("部屋の作成に失敗しました: " + e.message);
        isStoryBattle = false;
        isStoryTransition = false;
        return false;
    } finally {
        window.hideLoading();
    }
}

const btnJoin = document.getElementById('btn-join');
if (btnJoin) btnJoin.addEventListener('click', async () => {
    playSE('btn'); if(!currentUser) return; saveProfile();
    const inputRoom = document.getElementById('input-room');
    const id = inputRoom ? inputRoom.value.trim() : ''; 
    if(!id) return;
    
    window.showLoading("JOINING ROOM...");

    try {
        const ref = doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, id);
        const snap = await getDoc(ref);
        
        if (snap.exists() && snap.data().phase !== 'closed') {
            const d = snap.data();
            
            if (!d.guestId || d.guestId === 'CPU_BOT') {
                isHost = false; currentRoomId = id; currentPhase = 'waiting'; currentRoomData = null;
                isPlayingVsCpu = false;
                isStoryBattle = false;
                
                const roomIdText = document.getElementById('room-id-text');
                if (roomIdText) roomIdText.textContent = id; 
                const roomDisplay = document.getElementById('room-display');
                if (roomDisplay) roomDisplay.classList.remove('hidden');
                
                const p1Status = document.getElementById('p1-status');
                const p2Status = document.getElementById('p2-status');
                if (p1Status) {
                    p1Status.textContent="OPPONENT"; 
                    p1Status.className="text-[10px] font-black bg-red-900/80 px-2 py-0.5 rounded border border-red-500 mb-2";
                }
                if (p2Status) {
                    p2Status.textContent="YOU";
                    p2Status.className="text-[10px] font-black bg-blue-900/80 px-2 py-0.5 rounded border border-blue-500 mb-2";
                }
                
                const myHp = (myPlayerInfo.stats && myPlayerInfo.stats.hp) ? Number(myPlayerInfo.stats.hp) : 1500;
                const curCoins = myPlayerInfo.coins !== undefined ? myPlayerInfo.coins : (myPlayerInfo.bp || 0);
                
                const safeP2Info = JSON.parse(JSON.stringify({
                    name: myPlayerInfo.name || "PLAYER",
                    iconData: myPlayerInfo.iconData || null,
                    cardData: myPlayerInfo.cardData || null,
                    stats: myPlayerInfo.stats || defaultStats,
                    coins: curCoins,
                    bp: curCoins,
                    clearCounts: myPlayerInfo.clearCounts || {}
                }));

                await updateDoc(ref, { 
                    guestId: currentUser.uid, 
                    p2Info: safeP2Info, 
                    p2Hp: myHp, p2MaxHp: myHp,
                    p1Hp: d.p1Hp, 
                    p1Cards: null, p2Cards: null, phase: 'waiting',
                    updatedAt: new Date()
                });
                
                startListener(id); 
                startEmoteListener(id); 
                drawHand(); switchView('hand'); playBattleBgm();
            } else {
                alert("満員です");
            }
        } else {
            alert("部屋が存在しません");
        }
    } catch(e) {
        console.error(e);
        alert("通信エラーが発生しました");
    } finally {
        window.hideLoading();
    }
});

function applyPlayerUI(prefix, info, defName) {
    try {
        const nameEl = document.getElementById(`${prefix}-name`);
        const iconEl = document.getElementById(`${prefix}-icon`);
        const cardImgEl = document.getElementById(`${prefix}-card-img`);
        const statsBadgeEl = document.getElementById(`${prefix}-stats-badge`);
        const rarityBadgeEl = document.getElementById(`${prefix}-rarity-badge`);
        const p2StatusEl = document.getElementById('p2-status');

        if(!info) {
            if (nameEl) nameEl.textContent = defName;
            if (iconEl) iconEl.innerHTML = `<span class="text-[8px] text-white font-bold">${defName.charAt(0)}</span>`;
            if (cardImgEl) cardImgEl.classList.add('hidden');
            if (statsBadgeEl) statsBadgeEl.classList.add('hidden');
            if (rarityBadgeEl) rarityBadgeEl.classList.add('hidden');
            if(prefix === 'p2' && p2StatusEl) p2StatusEl.classList.add('opacity-0');
            return;
        }
        if(prefix === 'p2' && p2StatusEl) p2StatusEl.classList.remove('opacity-0');
        
        const safeName = (info.name && typeof info.name === 'string' && info.name.trim() !== '') ? info.name : defName;
        if (nameEl) nameEl.textContent = safeName;
        
        let iconHtml = `<span class="text-[8px] text-white font-bold">${safeName.charAt(0).toUpperCase()}</span>`;
        if(info.iconData && typeof info.iconData === 'string') {
            if(info.iconData.startsWith('http') || info.iconData.startsWith('data:image')) {
                iconHtml = `<img src="${info.iconData}" class="w-full h-full object-cover" onerror="this.style.display='none'">`;
            } else {
                iconHtml = `<span class="text-[12px]">${info.iconData}</span>`;
            }
        }
        if (iconEl) iconEl.innerHTML = iconHtml;
        
        if(info.cardData && cardImgEl) { 
            cardImgEl.src = info.cardData; 
            cardImgEl.classList.remove('hidden'); 
        } else if (cardImgEl) {
            cardImgEl.classList.add('hidden');
        }
        
        const stats = info.stats || defaultStats;
        if (statsBadgeEl) statsBadgeEl.classList.remove('hidden');
        const atkVal = document.getElementById(`${prefix}-atk-val`);
        if (atkVal) atkVal.textContent = stats.atk || 0;
        const defVal = document.getElementById(`${prefix}-def-val`);
        if (defVal) defVal.textContent = stats.def || 0;
        const spdVal = document.getElementById(`${prefix}-spd-val`);
        if (spdVal) spdVal.textContent = stats.spd || 0;
        
        const rar = stats.rarity || 'N';
        if (rarityBadgeEl) {
            rarityBadgeEl.textContent = rar; 
            rarityBadgeEl.classList.remove('hidden');
            rarityBadgeEl.className = "text-[8px] px-1 bg-black rounded border font-black ";
            
            if (rar === 'EX') rarityBadgeEl.className += "bg-gradient-to-r from-purple-500 via-pink-500 to-red-500 text-white border-white shadow-[0_0_15px_rgba(236,72,153,1)] animate-pulse";
            else if(rar === 'UR++') rarityBadgeEl.className += "text-red-500 border-red-500 shadow-[0_0_5px_rgba(239,68,68,0.8)]";
            else if(rar === 'UR+') rarityBadgeEl.className += "text-orange-500 border-orange-500 shadow-[0_0_5px_rgba(249,115,22,0.8)]";
            else if(typeof rar === 'string' && (rar.includes('UR') || rar.includes('SSR'))) rarityBadgeEl.className += "text-brand-rare border-brand-rare shadow-[0_0_5px_rgba(234,179,8,0.8)]";
            else if(typeof rar === 'string' && rar.includes('SR')) rarityBadgeEl.className += "text-brand-epic border-brand-epic shadow-[0_0_5px_rgba(168,85,247,0.8)]";
            else rarityBadgeEl.className += "text-gray-400 border-gray-600";
        }
    } catch(e) { console.warn("Player UI Apply Error:", e); }
}

function startListener(id) {
    if(window._roomUnsub) window._roomUnsub();
    window._roomUnsub = onSnapshot(doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, id), async snap => {
        const d = snap.data(); if(!d) return;
        
        if (isHost && (isPlayingVsCpu || isStoryBattle) && d.guestId && d.guestId !== 'CPU_BOT') {
            isPlayingVsCpu = false;
            isStoryBattle = false;
            document.documentElement.style.removeProperty('--battle-bg-image');
            
            cancelStoryType = true;
            const overlay = document.getElementById('story-overlay');
            if (overlay) {
                overlay.classList.add('hidden');
                overlay.classList.remove('flex');
            }

            playSE('alert');
            playBattleBgm();
            if(navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 500, 200, 500]); 
            
            const flash = document.createElement('div');
            flash.className = "fixed inset-0 bg-red-600/90 z-[9999] flex flex-col items-center justify-center pointer-events-none transition-opacity duration-300 alert-siren backdrop-blur-sm";
            flash.innerHTML = `
                <div class="text-7xl font-black text-white tracking-widest drop-shadow-[0_0_20px_rgba(0,0,0,1)] mb-4">NEW CHALLENGER!</div>
                <div class="text-2xl font-bold text-yellow-400 drop-shadow-[0_0_10px_rgba(0,0,0,0.8)]">乱入者が現れました！仕切り直します！</div>
            `;
            document.body.appendChild(flash);
            
            isAnimating = false;
            currentPhase = 'interrupted';
            pendingSnapshot = null;
            
            await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId), {
                p1Cards: null,
                p2Cards: null,
                phase: 'waiting',
                updatedAt: new Date()
            });

            setTimeout(() => {
                flash.style.opacity = '0';
                setTimeout(() => flash.remove(), 500);
            }, 3000); 
        }

        if (isHost && !isPlayingVsCpu && !currentRoomData?.guestId && d.guestId) {
            playSE('alert');
            if(navigator.vibrate) navigator.vibrate([100, 50, 100]); 
        }

        if(isAnimating) {
            pendingSnapshot = d;
            return;
        }
        
        await processGameData(d);
    });
}

async function processGameData(d) {
    currentRoomData = d; 
    applyPlayerUI('p1', d.p1Info, 'HOST');
    applyPlayerUI('p2', d.p2Info, 'GUEST');

    if(d.phase === 'closed' && !isHost) { alert("解散されました。"); location.reload(); return; }

    const surrenderBtn = document.getElementById('btn-surrender');
    if (surrenderBtn) {
        if (currentRoomId && currentPhase !== 'lobby' && d.phase !== 'result' && d.phase !== 'closed') { 
            surrenderBtn.classList.remove('hidden'); 
        } else { 
            surrenderBtn.classList.add('hidden'); 
        }
    }

    if (d.phase !== 'action') {
        const safeP1Hp = typeof d.p1Hp === 'number' && !isNaN(d.p1Hp) ? d.p1Hp : 0;
        const safeP2Hp = typeof d.p2Hp === 'number' && !isNaN(d.p2Hp) ? d.p2Hp : 0;
        const safeP1MaxHp = typeof d.p1MaxHp === 'number' && !isNaN(d.p1MaxHp) && d.p1MaxHp > 0 ? d.p1MaxHp : 1500;
        const safeP2MaxHp = typeof d.p2MaxHp === 'number' && !isNaN(d.p2MaxHp) && d.p2MaxHp > 0 ? d.p2MaxHp : 1500;

        const p1HpText = document.getElementById('p1-hp-text');
        if (p1HpText) p1HpText.textContent = Math.max(0, safeP1Hp);
        const p2HpText = document.getElementById('p2-hp-text');
        if (p2HpText) p2HpText.textContent = Math.max(0, safeP2Hp);
        const p1HpBar = document.getElementById('p1-hp-bar');
        if (p1HpBar) p1HpBar.style.width = `${Math.max(0, (safeP1Hp / safeP1MaxHp) * 100)}%`;
        const p2HpBar = document.getElementById('p2-hp-bar');
        if (p2HpBar) p2HpBar.style.width = `${Math.max(0, (safeP2Hp / safeP2MaxHp) * 100)}%`;
    }

    if (!isStoryTransition && (d.p1Hp <= 0 || d.p2Hp <= 0) && d.phase !== 'result' && d.phase !== 'closed' && !isAnimating) {
        if(isHost) {
            let hostWon = d.p1Hp > 0;
            if(hostWon && !isStoryBattle && !isPlayingVsCpu) {
                await updateRankingStats(currentUser.uid, myPlayerInfo.name, myPlayerInfo.iconData);
            } else if(!hostWon && d.guestId && d.guestId !== 'CPU_BOT') {
                const guestName = d.p2Info ? d.p2Info.name : 'GUEST';
                const guestIcon = d.p2Info ? d.p2Info.iconData : null;
                await updateRankingStats(d.guestId, guestName, guestIcon);
            }
            await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId), { phase: 'result', updatedAt: new Date() }); 
        }
        return; 
    }

    if (d.phase === 'waiting') {
        battleResolved = false; 
        
        if (currentPhase !== 'waiting') {
            if (currentPhase === 'result' && !isStoryTransition && !isStoryBattle) playBattleBgm(); 
            
            currentPhase = 'waiting';
            const resMsg = document.getElementById('result-message');
            if (resMsg) resMsg.classList.add('hidden', 'opacity-0');
            for(let i=0;i<3;i++){ 
                const s1 = document.getElementById(`p1-slot-${i}`);
                const s2 = document.getElementById(`p2-slot-${i}`);
                if (s1) s1.innerHTML=''; 
                if (s2) s2.innerHTML=''; 
            }
            const p1Total = document.getElementById('p1-total');
            if (p1Total) p1Total.textContent="0"; 
            const p2Total = document.getElementById('p2-total');
            if (p2Total) p2Total.textContent="0";
            drawHand(); switchView('hand');

            const bc = document.getElementById('btn-confirm');
            if (bc) {
                bc.disabled = true;
                bc.className = "w-full max-w-sm bg-gray-800 text-gray-500 font-bold py-3 rounded-lg cursor-not-allowed text-sm transition-all duration-200 tracking-widest";
                bc.textContent = `SELECT CARDS (0/3)`;
            }
        }
        
        if(isHost) {
            if (!d.guestId) {
                if (!isStoryBattle) showWaiting(true, true);
                else showWaiting(false);
            } else if (d.p1Cards && !d.p2Cards) {
                showWaiting(true, false);
            } else {
                showWaiting(false);
            }

            if(d.p1Cards && d.p2Cards) await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId), { phase: 'action', updatedAt: new Date() });
        } else { 
            if (d.p2Cards && !d.p1Cards) {
                showWaiting(true, false);
            } else {
                showWaiting(false); 
            }
        }
        
        renderHand(); 

        if (d.p1Cards) for(let i=0;i<3;i++) {
            const slot = document.getElementById(`p1-slot-${i}`);
            if (slot && !slot.innerHTML.includes('card-inner')) slot.innerHTML = `<div class="card-inner">${getCardBackHTML()}</div>`;
        }
        if (d.p2Cards) for(let i=0;i<3;i++) {
            const slot = document.getElementById(`p2-slot-${i}`);
            if (slot && !slot.innerHTML.includes('card-inner')) slot.innerHTML = `<div class="card-inner">${getCardBackHTML()}</div>`;
        }
    }

    if(d.phase === 'action' && d.p1Cards && d.p2Cards && currentPhase !== 'action') {
        currentPhase = 'action'; isAnimating = true; showWaiting(false); renderHand(); 
        
        const resultHPs = await runBattle(d.p1Cards, d.p2Cards, d.p1Hp, d.p2Hp, d.p1Info?.stats||defaultStats, d.p2Info?.stats||defaultStats);
        
        isAnimating = false;

        if(isHost) {
            if (resultHPs.hp1 > 0 && resultHPs.hp2 > 0) {
                await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId), { 
                    p1Hp: resultHPs.hp1, p2Hp: resultHPs.hp2, p1Cards: null, p2Cards: null, phase: 'waiting', updatedAt: new Date() 
                });
                
                if (isPlayingVsCpu || isStoryBattle) {
                    setTimeout(async () => {
                        await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId), { p2Cards: getCpuHand(), updatedAt: new Date() });
                    }, 500);
                }
            } else {
                await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId), { 
                    p1Hp: resultHPs.hp1, p2Hp: resultHPs.hp2, updatedAt: new Date()
                });
            }
        }

        if (pendingSnapshot) {
            const ns = pendingSnapshot;
            pendingSnapshot = null;
            if (ns.phase !== 'action') {
                await processGameData(ns);
            }
        }
    }

    if(d.phase === 'result') {
        currentPhase = 'result';
        
        showWaiting(false);
        fadeOutBattleBgm();
        
        let win = isHost ? d.p1Hp > 0 : d.p2Hp > 0;
        
        if(!battleResolved) {
            battleResolved = true;
            if (!isPlayingVsCpu && !isStoryBattle) {
                const curCoins = myPlayerInfo.coins !== undefined ? myPlayerInfo.coins : (myPlayerInfo.bp || 0);
                myPlayerInfo.bp = curCoins + 1;
                myPlayerInfo.coins = myPlayerInfo.bp;
                saveProfile();
            }
        }

        const resMsg = document.getElementById('result-message');
        if (resMsg) resMsg.classList.remove('hidden');
        setTimeout(() => {
            if (resMsg) resMsg.classList.remove('opacity-0');
            playSE(win ? 'win' : 'lose');
            const resTextMain = document.getElementById('result-text-main');
            if (resTextMain) {
                resTextMain.textContent = win ? "WIN!" : "LOSE...";
                resTextMain.className = win ? "text-6xl font-black text-yellow-400 drop-shadow-[0_0_20px_#facc15]" : "text-6xl font-black text-blue-400 drop-shadow-[0_0_20px_#60a5fa]";
            }
            
            const storyControls = document.getElementById('story-controls');
            const hostControls = document.getElementById('host-controls');
            const guestControls = document.getElementById('guest-controls');

            if (isHost && isStoryBattle) {
                if (storyControls) {
                    storyControls.classList.remove('hidden');
                    storyControls.classList.add('flex');
                }
                if (hostControls) {
                    hostControls.classList.add('hidden');
                    hostControls.classList.remove('flex');
                }
                
                const btnNext = document.getElementById('btn-next-stage');
                const btnClear = document.getElementById('btn-story-clear');
                const btnNextCamp = document.getElementById('btn-next-campaign');
                const btnBuy = document.getElementById('btn-buy-boss-card');
                
                if (btnBuy) btnBuy.classList.add('hidden');
                
                if (win) {
                    const campId = currentCampaign.id || currentCampaign.title;
                    const stageInfo = currentCampaign.stages[currentStoryStage];
                    const stageKey = `${campId}_stage_${currentStoryStage}`;
                    
                    myPlayerInfo.clearCounts = myPlayerInfo.clearCounts || {};
                    myPlayerInfo.clearCounts[stageKey] = (myPlayerInfo.clearCounts[stageKey] || 0) + 1;
                    saveProfile();
                    
                    if (currentStoryStage + 1 < currentCampaign.stages.length) {
                        if (btnNext) btnNext.classList.remove('hidden');
                        if (btnClear) btnClear.classList.add('hidden');
                        if (btnNextCamp) btnNextCamp.classList.add('hidden');
                    } else {
                        if (btnNext) btnNext.classList.add('hidden');
                        if (currentCampaign.nextCampId) {
                            if (btnNextCamp) btnNextCamp.classList.remove('hidden');
                            if (btnClear) btnClear.classList.add('hidden');
                        } else {
                            if (btnNextCamp) btnNextCamp.classList.add('hidden');
                            if (btnClear) btnClear.classList.remove('hidden');
                        }
                    }
                    
                    if (stageInfo && stageInfo.priceBP > 0 && myPlayerInfo.clearCounts[stageKey] >= (stageInfo.unlockCount || 1)) {
                        if (btnBuy) {
                            btnBuy.textContent = `💳 BOSSカードを入手 (${stageInfo.priceBP} COIN)`;
                            btnBuy.classList.remove('hidden');
                        }
                    }
                } else {
                    if (btnNext) btnNext.classList.add('hidden');
                    if (btnNextCamp) btnNextCamp.classList.add('hidden');
                    if (btnClear) {
                        btnClear.classList.remove('hidden');
                        btnClear.textContent = "敗北 (帰還)";
                    }
                }

            } else if (isHost) {
                if (storyControls) {
                    storyControls.classList.add('hidden');
                    storyControls.classList.remove('flex');
                }
                if (hostControls) {
                    hostControls.classList.remove('hidden'); 
                    hostControls.classList.add('flex');
                }
                
                const notice = document.getElementById('host-rematch-notice'); 
                const br = document.getElementById('btn-restart');
                const bCpu = document.getElementById('btn-restart-cpu');
                
                if(isPlayingVsCpu) {
                    if (notice) notice.classList.add('hidden'); 
                    if (br) br.textContent = "部屋で待機"; 
                    if(bCpu) bCpu.classList.remove('hidden'); 
                } else if(!d.guestId) { 
                    if (notice) {
                        notice.textContent = "対戦相手が退出しました"; 
                        notice.className = "text-red-400 font-bold text-sm"; 
                        notice.classList.remove('hidden'); 
                    }
                    if (br) br.textContent = "次を募集"; 
                    if(bCpu) bCpu.classList.add('hidden');
                } else if(d.guestWantsRematch) { 
                    if (notice) {
                        notice.textContent = "対戦相手が再戦を希望！"; 
                        notice.className = "text-yellow-400 font-bold text-sm animate-pulse"; 
                        notice.classList.remove('hidden'); 
                    }
                    if (br) br.textContent = "再戦する"; 
                    if(bCpu) bCpu.classList.add('hidden');
                } else { 
                    if (notice) notice.classList.add('hidden'); 
                    if (br) br.textContent = "もう一度プレイ"; 
                    if(bCpu) bCpu.classList.add('hidden');
                }
            } else {
                if (storyControls) storyControls.classList.add('hidden');
                if (guestControls) {
                    guestControls.classList.remove('hidden'); 
                    guestControls.classList.add('flex');
                }
            }
        }, 100);
    }
}

// --- 1. 緊急用パスワード認証 ---
window.submitEmergencyAuth = function() {
    playSE('btn');
    const inputEmergencyPass = document.getElementById('input-emergency-pass');
    const pass = inputEmergencyPass ? inputEmergencyPass.value : '';
    const hashed = shiftEncode(pass);
    
    const modalEmergencyAuth = document.getElementById('modal-emergency-auth');
    const aiStudioBtn = document.getElementById('btn-admin-ai-studio');
    const modalAdmin = document.getElementById('modal-admin');

    if (globalSettings.adminPassHash && hashed === globalSettings.adminPassHash) {
        isMainHost = true;
        sessionStorage.setItem('elem_clash_host_auth', 'main');
        if (modalEmergencyAuth) modalEmergencyAuth.classList.add('hidden');
        if (authAction === 'admin') {
            if (aiStudioBtn) aiStudioBtn.classList.remove('hidden');
            if (modalAdmin) modalAdmin.classList.remove('hidden');
        } else if (authAction === 'create') {
            doCreateRoom();
        }
    } else if (globalSettings.subPasswords && globalSettings.subPasswords.includes(hashed)) {
        isSubHost = true;
        sessionStorage.setItem('elem_clash_host_auth', 'sub');
        if (modalEmergencyAuth) modalEmergencyAuth.classList.add('hidden');
        if (authAction === 'admin') {
            if (aiStudioBtn) aiStudioBtn.classList.add('hidden');
            if (modalAdmin) modalAdmin.classList.remove('hidden');
        } else if (authAction === 'create') {
            doCreateRoom();
        }
    } else {
        alert("パスワードが違います。");
    }
};

// --- 2. ストーリーモード進行処理 ---
window.startStoryStage = async function() {
    if(!currentCampaign || !currentCampaign.stages || currentCampaign.stages.length === 0) {
        alert("ステージが設定されていません。");
        return;
    }
    
    if (currentStoryStage >= currentCampaign.stages.length) {
        if (!currentCampaign.nextCampId) { try { localStorage.removeItem('ec_story_progress'); } catch(e) {} }
        currentStoryStage = 0;
    }

    const stage = currentCampaign.stages[currentStoryStage];
    duckBgmForStory();
    try { localStorage.setItem('ec_story_progress', JSON.stringify({ campId: currentCampaign.id, stage: currentStoryStage })); } catch(e) {}
    const overlay = document.getElementById('story-overlay');
    if (!overlay) return;
    overlay.classList.remove('hidden');
    overlay.classList.add('flex');
    
    const storyBg = document.getElementById('story-bg');
    if (storyBg) storyBg.src = stage.bgUrl || 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?q=80&w=1000&auto=format&fit=crop';
    
    const imgEl = document.getElementById('story-enemy-img');
    const enemyNameEl = document.getElementById('story-enemy-name');
    if (stage.enemy && stage.enemy.origImage && imgEl) {
        imgEl.src = stage.enemy.origImage;
        imgEl.style.transform = "translateY(0)";
        imgEl.style.opacity = "1";
        imgEl.classList.remove('hidden');
        if (enemyNameEl) enemyNameEl.textContent = stage.enemy.stats?.name || '???';
    } else if (imgEl) {
        imgEl.classList.add('hidden');
        if (enemyNameEl) enemyNameEl.innerHTML = '<span class="text-blue-400">SCENARIO</span>';
    }
    
    const msgBox = document.getElementById('story-message');
    if (!msgBox) return;
    msgBox.innerHTML = '';
    
    cancelStoryType = true;
    isWaitingForNext = false;
    await sleep(50);
    cancelStoryType = false;
    isStoryTyping = true;

    const text = stage.message || '......';
    let i = 0;
    let currentHTML = "";

    while(i < text.length) {
        if(cancelStoryType) {
            let remaining = text.substring(i);
            remaining = remaining.replace(/\[.*?\]/g, ''); 
            currentHTML += remaining.replace(/\n/g, '<br>');
            msgBox.innerHTML = currentHTML;
            msgBox.scrollTop = msgBox.scrollHeight;
            if(stage.enemy && imgEl) {
                imgEl.style.opacity = "1";
                imgEl.style.transition = "";
            }
            break;
        }

        if (text.charAt(i) === '[') {
            let endIndex = text.indexOf(']', i);
            if (endIndex !== -1) {
                let tag = text.substring(i + 1, endIndex);
                i = endIndex + 1;
                const _r = await processActionTag(tag, imgEl, msgBox, currentHTML, !!stage.enemy); if (_r !== undefined) currentHTML = _r;
                continue;
            }
        }

        currentHTML += text.charAt(i) === '\n' ? '<br>' : text.charAt(i);
        msgBox.innerHTML = currentHTML;
        i++;
        await sleep(60); 
    }
    isStoryTyping = false;
};

async function processActionTag(tag, imgEl, msgBox, currentHTML, hasEnemy) {
    const t = tag.toLowerCase();
    if (t === 'shake') {
        document.body.classList.add('earthquake');
        playSE('alert');
        setTimeout(()=>document.body.classList.remove('earthquake'), 400);
    } else if (t === 'flash') {
        activeEffects.push(new FlashBang());
        playSE('thunder');
    } else if (t === 'boom') {
        document.body.classList.add('earthquake');
        setTimeout(()=>document.body.classList.remove('earthquake'), 400);
        playSE('fire');
        if (canvas) {
            const c = canvas.getBoundingClientRect();
            const ed = ELEMENTS.find(x=>x.id==='FIRE');
            for(let i=0;i<30;i++) activeEffects.push(new Particle(c.width/2, c.height/2 - 50, ed));
        }
    } else if (t === 'splash') {
        playSE('water');
        if (canvas) {
            const c = canvas.getBoundingClientRect();
            const ed = ELEMENTS.find(x=>x.id==='WATER');
            for(let i=0;i<30;i++) activeEffects.push(new Particle(c.width/2, c.height/2, ed));
        }
    } else if (t === 'walk') {
        playSE('walk');
    } else if (t === 'run') {
        playSE('run');
    } else if (t === 'water') {
        playSE('water_step');
    } else if (t === 'rain') {
        playSE('rain');
    } else if (t === 'wind') {
        playSE('wind');
    } else if (t === 'blizzard') {
        playSE('blizzard');
    } else if (t === 'danger') {
        playSE('alert');
        const flash = document.createElement('div');
        flash.className = "absolute inset-0 bg-red-600/50 z-50 pointer-events-none transition-opacity duration-100";
        const overlay = document.getElementById('story-overlay');
        if (overlay) overlay.appendChild(flash);
        document.body.classList.add('earthquake');
        setTimeout(() => { flash.style.opacity = '0'; document.body.classList.remove('earthquake'); }, 200);
        setTimeout(() => flash.remove(), 400);
    } else if (t === 'jump' && hasEnemy && imgEl) {
        imgEl.style.transition = "transform 0.1s ease-out";
        imgEl.style.transform = "translateY(-40px)"; 
        setTimeout(() => { imgEl.style.transform = "translateY(0)"; }, 150); 
    } else if (t === 'hide' && hasEnemy && imgEl) {
        imgEl.style.transition = "opacity 0.2s";
        imgEl.style.opacity = "0";
    } else if (t === 'fadein' && hasEnemy && imgEl) {
        imgEl.style.transition = "opacity 1s ease-in";
        imgEl.style.opacity = "1";
    } else if (t === 'next') {
        isWaitingForNext = true;
        const nextMarker = document.createElement('span');
        nextMarker.id = "next-marker";
        nextMarker.className = "animate-pulse text-yellow-400";
        nextMarker.textContent = " ▼";
        msgBox.innerHTML = currentHTML + nextMarker.outerHTML;
        msgBox.scrollTop = msgBox.scrollHeight;
        while(isWaitingForNext && !cancelStoryType) {
            await sleep(100);
        }
        const marker = document.getElementById('next-marker');
        if(marker) marker.remove();
        const anchor = document.createElement('span');
        anchor.id = 'story-anchor';
        msgBox.innerHTML = currentHTML + anchor.outerHTML;
        const a = document.getElementById('story-anchor');
        if (a) msgBox.scrollTop = a.offsetTop - 8;
    } else if (t.startsWith('wait')) {
        let ms = 1000;
        let parts = t.split(':');
        if (parts.length > 1) ms = parseInt(parts[1]) || 1000;
        let waited = 0;
        while(waited < ms && !cancelStoryType && !isWaitingForNext) {
            await sleep(50);
            waited += 50;
        }
    }
}

window.startStoryBattle = async function() {
    if (isWaitingForNext) {
        playSE('select');
        isWaitingForNext = false;
        return;
    }
    if (isStoryTyping) {
        cancelStoryType = true;
        return;
    }

    playSE('btn');
    
    if(!currentRoomId || !isHost || !currentCampaign) return;
    const stage = currentCampaign.stages[currentStoryStage];

    if (!stage.enemy) {
        const overlay = document.getElementById('story-overlay');
        if (overlay) {
            overlay.classList.add('hidden');
            overlay.classList.remove('flex');
        }
        
        const campId = currentCampaign.id || currentCampaign.title;
        const stageKey = `${campId}_stage_${currentStoryStage}`;
        myPlayerInfo.clearCounts = myPlayerInfo.clearCounts || {};
        myPlayerInfo.clearCounts[stageKey] = (myPlayerInfo.clearCounts[stageKey] || 0) + 1;
        saveProfile();
        
        if (currentStoryStage + 1 < currentCampaign.stages.length) {
            currentStoryStage++;
            window.startStoryStage();
        } else {
            showWaiting(false); 
            if (currentCampaign.nextCampId) {
                window.goNextCampaign(); 
            } else {
                const fin = document.getElementById('story-fin'); if (fin && fin.parentElement !== document.body) document.body.appendChild(fin);
                const ov2 = document.getElementById('story-overlay');
                if (ov2) { ov2.classList.remove('hidden'); ov2.classList.add('flex'); }
                if (fin) { fin.classList.remove('hidden'); fin.classList.add('flex'); requestAnimationFrame(() => { fin.style.background = 'rgba(0,0,0,0.92)'; const t = fin.querySelector('div'); if (t) t.style.opacity = '1'; }); const finDone = () => { try { localStorage.removeItem('ec_story_progress'); } catch(e) {} window.exitStoryMode(); };
                fin.onclick = finDone;
                setTimeout(() => { fin.style.background = 'rgba(0,0,0,1)'; const t2 = fin.querySelector('div'); if (t2) t2.style.opacity = '0'; setTimeout(finDone, 1800); }, 3200); }
                else window.exitStoryMode();
            }
        }
        return;
    }
    
    const overlay = document.getElementById('story-overlay');
    if (overlay) {
        overlay.classList.add('hidden');
        overlay.classList.remove('flex');
    }
    
    isPlayingVsCpu = true;
    isStoryBattle = true;
    isStoryTransition = false;
    currentPhase = 'waiting';
    if (stage.bgUrl) document.documentElement.style.setProperty('--battle-bg-image', `url("${stage.bgUrl}")`);
    playBattleBgm();
    
    const enemyStats = (stage.enemy && stage.enemy.stats) ? stage.enemy.stats : defaultStats;
    const cpuInfo = JSON.parse(JSON.stringify({
        name: `[BOSS] ${enemyStats.name || 'BOSS'}`,
        iconData: stage.enemy.iconImage || null,
        cardData: stage.enemy.origImage || null,
        stats: enemyStats
    }));
    const cpuHp = Number(cpuInfo.stats.hp) || 2000;
    const hp1 = (myPlayerInfo.stats && myPlayerInfo.stats.hp) ? Number(myPlayerInfo.stats.hp) : 1500;
    const cpuCards = getCpuHand();

    // ★ 通信を待たずに手元の画面でも即座に手札のグレーを解除して選べるようにする
    showWaiting(false);
    currentRoomData = {
        ...(currentRoomData || {}),
        guestId: 'CPU_BOT',
        p1Hp: hp1,
        p1MaxHp: hp1,
        p2Info: cpuInfo,
        p2Hp: cpuHp,
        p2MaxHp: cpuHp,
        p1Cards: null,
        p2Cards: cpuCards,
        phase: 'waiting'
    };
    applyPlayerUI('p2', cpuInfo, 'BOSS');
    renderHand();
    
    const ref = doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId);
    await updateDoc(ref, { 
        guestId: 'CPU_BOT',
        p1Hp: hp1,
        p1MaxHp: hp1,
        p2Info: cpuInfo, 
        p2Hp: cpuHp, 
        p2MaxHp: cpuHp,
        p1Cards: null,
        p2Cards: cpuCards,
        phase: 'waiting',
        updatedAt: new Date()
    });
};

window.buyBossCard = async function() {
    playSE('btn');
    const stageInfo = currentCampaign.stages[currentStoryStage];
    if (!stageInfo) return;
    
    const curCoins = myPlayerInfo.coins !== undefined ? myPlayerInfo.coins : (myPlayerInfo.bp || 0);
    if (curCoins < stageInfo.priceBP) {
        return alert(`COINが足りません！\n(必要: ${stageInfo.priceBP} COIN / 現在: ${curCoins} COIN)`);
    }
    if (!confirm(`ボスのカードを ${stageInfo.priceBP} COIN で購入しますか？`)) return;
    
    myPlayerInfo.bp = curCoins - stageInfo.priceBP;
    myPlayerInfo.coins = myPlayerInfo.bp;
    saveProfile();
    
    const newCardData = { 
        stats: stageInfo.enemy.stats, 
        origImage: stageInfo.enemy.origImage, 
        iconImage: stageInfo.enemy.iconImage, 
        id: Date.now() 
    };
    
    await saveToCollection(newCardData);
    const btnBuy = document.getElementById('btn-buy-boss-card');
    if (btnBuy) btnBuy.classList.add('hidden');
    alert("ボスのカードを図鑑に追加しました！");
};

function coverWithStoryOverlay() {
    const ov = document.getElementById('story-overlay');
    if (ov) { ov.classList.remove('hidden'); ov.classList.add('flex'); }
    duckBgmForStory();
}
window.goNextStage = async function() {
    playSE('btn');
    coverWithStoryOverlay();
    isStoryTransition = true;
    
    const resMsg = document.getElementById('result-message');
    if (resMsg) resMsg.classList.add('hidden', 'opacity-0');
    const storyCtrls = document.getElementById('story-controls');
    if (storyCtrls) {
        storyCtrls.classList.add('hidden');
        storyCtrls.classList.remove('flex');
    }
    
    const hp1 = (myPlayerInfo.stats && myPlayerInfo.stats.hp) ? Number(myPlayerInfo.stats.hp) : 1500;
    
    const ref = doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId);
    await updateDoc(ref, { 
        guestId: null, 
        p1Hp: hp1, 
        p2Hp: 9999, 
        p2Info: null, 
        p1Cards: null,
        p2Cards: null, 
        phase: 'waiting', 
        updatedAt: new Date() 
    });
    
    currentStoryStage++;
    window.startStoryStage();
};

window.goNextCampaign = async function() {
    playSE('btn');
    coverWithStoryOverlay();
    isStoryTransition = true;
    
    const nextId = currentCampaign.nextCampId;
    const nextCamp = globalSettings.campaigns.find(c => c.id === nextId);
    
    if(!nextCamp || !nextCamp.stages || nextCamp.stages.length === 0) {
        alert("次のストーリーデータが見つかりませんでした。\nロビーに戻ります。");
        return window.exitStoryMode();
    }
    
    const curCoins = myPlayerInfo.coins !== undefined ? myPlayerInfo.coins : (myPlayerInfo.bp || 0);
    if (nextCamp.fee > 0) {
        if (curCoins < nextCamp.fee) {
            alert(`次の章に進むためのCOINが足りません！\n(必要: ${nextCamp.fee} COIN / 現在: ${curCoins} COIN)\nロビーに帰還します。`);
            return window.exitStoryMode();
        }
        if(!confirm(`次の章「${nextCamp.title}」へ進みます。\n${nextCamp.fee} COINを消費しますがよろしいですか？`)) return window.exitStoryMode();
        myPlayerInfo.bp = curCoins - nextCamp.fee;
        myPlayerInfo.coins = myPlayerInfo.bp;
        saveProfile();
    } else {
        if(!confirm(`次の章「${nextCamp.title}」へ進みますか？`)) return window.exitStoryMode();
    }
    
    const resMsg = document.getElementById('result-message');
    if (resMsg) resMsg.classList.add('hidden', 'opacity-0');
    const storyCtrls = document.getElementById('story-controls');
    if (storyCtrls) {
        storyCtrls.classList.add('hidden');
        storyCtrls.classList.remove('flex');
    }
    const btnNextCamp = document.getElementById('btn-next-campaign');
    if (btnNextCamp) btnNextCamp.classList.add('hidden');
    
    currentCampaign = nextCamp;
    currentStoryStage = 0;
    
    const hp1 = (myPlayerInfo.stats && myPlayerInfo.stats.hp) ? Number(myPlayerInfo.stats.hp) : 1500;
    
    const ref = doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId);
    await updateDoc(ref, { 
        guestId: null, 
        p1Hp: hp1, 
        p2Hp: 9999, 
        p2Info: null, 
        p1Cards: null,
        p2Cards: null, 
        phase: 'waiting', 
        updatedAt: new Date() 
    });
    
    window.startStoryStage();
};

window.exitStoryMode = async function() {
    coverWithStoryOverlay();
    document.documentElement.style.removeProperty('--battle-bg-image');
    playSE('btn');
    const ref = doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId);
    await updateDoc(ref, { phase: 'closed', updatedAt: new Date() });
    location.reload();
};

// --- 3. CPU対戦 & 降伏処理 ---
const btnPlayCpu = document.getElementById('btn-play-cpu');
if (btnPlayCpu) btnPlayCpu.onclick = async () => {
    playSE('btn');
    if(!currentRoomId || !isHost) return;
    isPlayingVsCpu = true;
    isStoryBattle = false;
    currentPhase = 'waiting';
    
    const cpuInfo = getCpuPlayer();
    const cpuHp = Number(cpuInfo.stats.hp) || 2000;
    const hp1 = (myPlayerInfo.stats && myPlayerInfo.stats.hp) ? Number(myPlayerInfo.stats.hp) : 1500;
    const cpuCards = getCpuHand();

    // ★ ボタンを押した瞬間に待機オーバーレイを消して手札を有効化する
    showWaiting(false);
    currentRoomData = {
        ...(currentRoomData || {}),
        guestId: 'CPU_BOT',
        p1Hp: hp1,
        p1MaxHp: hp1,
        p2Info: cpuInfo,
        p2Hp: cpuHp,
        p2MaxHp: cpuHp,
        p1Cards: null,
        p2Cards: cpuCards,
        phase: 'waiting'
    };
    applyPlayerUI('p2', cpuInfo, 'CPU');
    renderHand();
    
    const ref = doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId);
    await updateDoc(ref, { 
        guestId: 'CPU_BOT', 
        p1Hp: hp1,
        p1MaxHp: hp1,
        p2Info: cpuInfo, 
        p2Hp: cpuHp, 
        p2MaxHp: cpuHp,
        p1Cards: null,
        p2Cards: cpuCards,
        phase: 'waiting',
        updatedAt: new Date()
    });
};

window.continueCpuBattle = async function() {
    playSE('btn');
    const resMsg = document.getElementById('result-message');
    if (resMsg) resMsg.classList.add('hidden', 'opacity-0');
    const hostCtrls = document.getElementById('host-controls');
    if (hostCtrls) {
        hostCtrls.classList.add('hidden'); 
        hostCtrls.classList.remove('flex');
    }
    const btnRestartCpu = document.getElementById('btn-restart-cpu');
    if (btnRestartCpu) btnRestartCpu.classList.add('hidden'); 
    
    if(!currentRoomId || !isHost) return;
    isPlayingVsCpu = true;
    isStoryBattle = false;
    
    const cpuInfo = getCpuPlayer();
    const cpuHp = Number(cpuInfo.stats.hp) || 2000;
    const hp1 = (myPlayerInfo.stats && myPlayerInfo.stats.hp) ? Number(myPlayerInfo.stats.hp) : 1500;
    const cpuCards = getCpuHand();
    
    const ref = doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId);
    await updateDoc(ref, { 
        guestId: 'CPU_BOT', 
        p1Hp: hp1,
        p1MaxHp: hp1,
        p2Info: cpuInfo, 
        p2Hp: cpuHp, 
        p2MaxHp: cpuHp,
        p1Cards: null,
        p2Cards: cpuCards,
        phase: 'waiting',
        updatedAt: new Date()
    });
};

const btnSurrender = document.getElementById('btn-surrender');
if (btnSurrender) btnSurrender.onclick = async () => {
    playSE('btn');
    if (isAnimating) return alert("バトル中は降伏できません！\nターン終了をお待ちください。");
    if (!confirm("降伏して退出しますか？（相手の勝利になります）")) return;
    if (!currentRoomId) return;
    const ref = doc(db, 'artifacts', appIdStr, 'public', 'data', ROOM_COL, currentRoomId);
    await updateDoc(ref, Object.assign(isHost ? { p1Hp: 0 } : { p2Hp: 0 }, { updatedAt: new Date() }));
};

// ==========================================
// ★ クラウドの共通アカウント(accounts)と直結するヘルパー関数
// ==========================================
let accountUnsub = null;

function bindCloudAccount(accountId) {
    if (!accountId) return;
    if (accountUnsub) accountUnsub();
    
    isCloudMode = true;
    localStorage.setItem('dora_account_id', accountId);
    const userRef = doc(db, 'artifacts', appIdStr, 'public', 'data', 'accounts', accountId);
    
    accountUnsub = onSnapshot(userRef, async (docSnap) => {
        if (docSnap.exists()) {
            const data = docSnap.data();
            currentUserAccount = { id: accountId, ...data };
            coinsSyncedFromCloud = true;
            
            // ★ クラウドの coins を絶対の基準（正）として取り込み、ローカルの古い数値を強制上書きする
            const unifiedCoins = (data.coins !== undefined) ? Number(data.coins) : (Number(data.bp) || 0);
            
            const saved = localStorage.getItem('elem_clash_ai_profile_v3');
            if(saved) {
                try {
                    const p = JSON.parse(saved);
                    myPlayerInfo = { 
                        ...p, 
                        name: data.name || p.name || "PLAYER", 
                        coins: unifiedCoins,
                        bp: unifiedCoins,
                        iconData: data.icon || p.iconData || null,
                        clearCounts: data.clearCounts || p.clearCounts || {}
                    };
                } catch(e) {}
            } else {
                myPlayerInfo.name = data.name || '';
                myPlayerInfo.coins = unifiedCoins;
                myPlayerInfo.bp = unifiedCoins;
                myPlayerInfo.iconData = data.icon || null;
                myPlayerInfo.clearCounts = data.clearCounts || {};
            }
            
            // ★ ローカルストレージ側も即座に正しい coins で更新してズレの復活を防ぐ
            localStorage.setItem('elem_clash_ai_profile_v3', JSON.stringify(myPlayerInfo));
            
            updateLobbyPreview();
            updateLoginUI();
            checkAndShowWelcome(); 
            
            if (isInitialLoad) { window.hideLoading(); isInitialLoad = false; }

            getDocs(collection(db, 'artifacts', appIdStr, 'public', 'data', 'accounts', accountId, 'cards')).then(async snap => {
                const order = new Map((currentUserAccount.deckIds||[]).map((id,i)=>[String(id),i]));
                myCollection = snap.docs.map(d=>d.data()).sort((a,b)=>(order.get(String(a.id))??9999)-(order.get(String(b.id))??9999));
                window.renderStoryAdminUI();
                // ゲスト時代のカードをクラウドへ引き継ぐ（1回だけ確認）
                if (!window.__guestMigrated) {
                    window.__guestMigrated = true;
                    try {
                        const guest = JSON.parse(localStorage.getItem('elem_clash_ai_col_v1') || '[]');
                        const missing = guest.filter(g => g && g.stats && !myCollection.some(c => c.stats && c.stats.name === g.stats.name && c.stats.hp === g.stats.hp));
                        if (missing.length > 0 && confirm(`ゲスト時代のカードが${missing.length}枚あります。クラウドに引き継ぎますか？`)) {
                            for (const card of missing) {
                                const cid = String(card.id || Date.now());
                                await setDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'accounts', accountId, 'cards', cid), JSON.parse(JSON.stringify({ ...card, id: card.id || Number(cid) })));
                                myCollection.unshift(card);
                            }
                            await updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'accounts', accountId), {
                                deckIds: [...missing.map(c => c.id), ...(currentUserAccount.deckIds || [])],
                                cardCount: increment(missing.length)
                            });
                            localStorage.removeItem('elem_clash_ai_col_v1');
                            alert(`ゲストカード${missing.length}枚を引き継ぎました！`);
                        }
                    } catch(e) { console.warn("Guest migration error:", e); }
                }
            }).catch(e => console.warn("Deck load error:", e));
        } else {
            if (!(docSnap.metadata && docSnap.metadata.fromCache)) {
                // ★ 残高リセット事故防止（2026-11-24）: サーバーで実データを確認し、本当に口座がない時だけ初期化する
                const serverSnap = await getDocFromServer(userRef).catch(() => null);
                if (serverSnap && !serverSnap.exists()) {
                    const initCoins = myPlayerInfo.coins !== undefined ? Number(myPlayerInfo.coins) : (Number(myPlayerInfo.bp) || 0);
                    await setDoc(userRef, {
                        name: myPlayerInfo.name || "PLAYER",
                        coins: initCoins,
                        icon: myPlayerInfo.iconData || "👤",
                        deckIds: [],
                        cardCount: 0,
                        clearCounts: {}
                    }, { merge: true });
                }
            }
            if (isInitialLoad) { window.hideLoading(); isInitialLoad = false; }
        }
    }, (err) => {
        console.warn("Account snapshot error:", err);
        if (isInitialLoad) { window.hideLoading(); isInitialLoad = false; }
    });
}

// ★ DORA-PASS等のログイン状態やプレイヤー名からクラウドアカウントを自動検出する
function detectStoredAccountId() {
    const keys = ['dora_account_id', 'dora_pass_id', 'dora_user_id', 'current_account_id', 'accountId', 'userAccountId'];
    for (const k of keys) {
        const val = localStorage.getItem(k);
        if (val && typeof val === 'string' && val.trim() !== '') return val.trim();
    }
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || k === 'elem_clash_ai_profile_v3') continue;
        try {
            const raw = localStorage.getItem(k);
            if (raw && raw.startsWith('{')) {
                const obj = JSON.parse(raw);
                if (obj && obj.id && (obj.coins !== undefined || obj.stamps !== undefined || obj.deckIds !== undefined)) {
                    return String(obj.id);
                }
            }
        } catch(e) {}
    }
    return null;
}

window.tryLinkAccountByName = async function(playerName) {
    if (!playerName || playerName === "PLAYER") return false;
    try {
        const q = query(collection(db, 'artifacts', appIdStr, 'public', 'data', 'accounts'), where('name', '==', playerName.trim()), limit(1));
        const snap = await getDocs(q);
        if (!snap.empty) {
            const matchedDoc = snap.docs[0];
            bindCloudAccount(matchedDoc.id);
            return true;
        }
    } catch(e) {
        console.warn("Name link error:", e);
    }
    return false;
};

// --- 初回読み込み（強制解除フェイルセーフ付き） ---
let isInitialLoad = true;
async function initAuth() { 
    loadProfile();
    myCollection = JSON.parse(localStorage.getItem('elem_clash_ai_col_v1') || '[]');

    if (isInitialLoad) window.showLoading("LOADING DATA...");
    
    // ★ 通信が遅くても最大2.5秒で必ずローディング画面を強制解除する安全タイマー
    setTimeout(() => {
        if (isInitialLoad) {
            window.hideLoading();
            isInitialLoad = false;
        }
    }, 2500);

    try {
        onSnapshot(doc(db, 'artifacts', appIdStr, 'public', 'data', 'global', 'settings'), async snap => {
            if(snap.exists()) {
                globalSettings = { ...globalSettings, ...snap.data() };
                
                if (globalSettings.campaigns && globalSettings.campaigns.length > 0) {
                    const oldCamps = [...globalSettings.campaigns];
                    globalSettings.campaigns = []; 
                    for (const camp of oldCamps) {
                        const cid = camp.id || Date.now().toString() + Math.random().toString(36).substr(2, 5);
                        await setDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns', cid), { ...camp, id: cid });
                    }
                    updateDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'global', 'settings'), { campaigns: [] }).catch(()=>{});
                }

                if (globalSettings.cardBackUrl !== undefined) {
                    globalCardBackUrl = globalSettings.cardBackUrl;
                    updateAllCardBacks(); 
                }

                const tgl = document.getElementById('btn-toggle-anyone');
                if(tgl && tgl.firstChild) {
                    if(globalSettings.anyoneCanHost) { tgl.classList.replace('bg-red-500', 'bg-green-500'); tgl.firstChild.classList.replace('left-1', 'left-7'); } 
                    else { tgl.classList.replace('bg-green-500', 'bg-red-500'); tgl.firstChild.classList.replace('left-7', 'left-1'); }
                }
                
                renderSubpassList(); 
            } else { 
                setDoc(doc(db, 'artifacts', appIdStr, 'public', 'data', 'global', 'settings'), { anyoneCanHost: false, subPasswords: [] }); 
            }
        });

        onSnapshot(collection(db, 'artifacts', appIdStr, 'public', 'data', 'campaigns'), snap => {
            let camps = [];
            snap.forEach(d => { camps.push(d.data()); });
            camps.sort((a,b) => a.id.localeCompare(b.id)); 
            globalSettings.campaigns = camps;
            window.renderStoryAdminUI();
            
            const storyModal = document.getElementById('modal-story-select');
            if(storyModal && !storyModal.classList.contains('hidden')) {
                window.openStorySelectModal(); 
            }
        });
        
        startPublicRoomsListener(); 

        onAuthStateChanged(auth, async (user) => {
            if (user) {
                currentUser = user; 
                
                if (!user.isAnonymous) {
                    // 1. Googleログイン済みの場合
                    bindCloudAccount(user.uid);
                } else {
                    // 2. 匿名状態でも、DORA-PASS等のログインIDまたはプレイヤー名（ハイミー等）が一致すればクラウドの coins と自動直結する！
                    const storedId = detectStoredAccountId();
                    if (storedId) {
                        bindCloudAccount(storedId);
                    } else if (myPlayerInfo.name && myPlayerInfo.name.trim() !== "") {
                        const linked = await window.tryLinkAccountByName(myPlayerInfo.name);
                        if (!linked) {
                            isCloudMode = false;
                            currentUserAccount = null;
                            loadProfile(); 
                            myCollection = JSON.parse(localStorage.getItem('elem_clash_ai_col_v1') || '[]');
                            updateLoginUI();
                            if (isInitialLoad) { window.hideLoading(); isInitialLoad = false; }
                        }
                    } else {
                        isCloudMode = false;
                        currentUserAccount = null;
                        loadProfile(); 
                        myCollection = JSON.parse(localStorage.getItem('elem_clash_ai_col_v1') || '[]');
                        updateLoginUI();
                        if (isInitialLoad) { window.hideLoading(); isInitialLoad = false; }
                    }
                }
            } else {
                isCloudMode = false;
                currentUserAccount = null;
                signInAnonymously(auth).catch(err => {
                    console.warn("Anon auth error:", err);
                    if (isInitialLoad) { window.hideLoading(); isInitialLoad = false; }
                });
            }
        });
    } catch(e){ 
        console.error(e);
        if (isInitialLoad) { window.hideLoading(); isInitialLoad = false; }
    } 
}

// ===== 召喚 (code / coin / balls) =====
const SUMMON_COIN_COST=50;
const SUMMON_THEMES=['fire','water','thunder','sakura','cosmic','cosmic2','pink-twintail','male-fire','male-dark','male-holy'];
const SUMMON_ELEM={fire:'fire',water:'water',thunder:'thunder',sakura:'fire',cosmic:'water',cosmic2:'water','pink-twintail':'fire','male-fire':'fire','male-dark':'thunder','male-holy':'thunder'};
const SUMMON_NAMES={fire:['炎華','焔姫','紅蓮'],water:['蒼流','水鏡','深海'],thunder:['雷閃','紫電','轟雷'],sakura:['桜霞','花守','緋桜'],cosmic:['星詠','銀河','天聖'],cosmic2:['星詠','銀河','天聖'],'pink-twintail':['桃恋','夢見','苺姫'],'male-fire':['焔牙','紅騎士','炎将'],'male-dark':['闇月','影葬','冥府'],'male-holy':['聖槍','白銀','天騎士']};
const SUMMON_JOBS=['VALKYRIE','MAGE','KNIGHT','PALADIN','SORCERER','GUARDIAN'];
let summonBusy=false,lastSummonCard=null,summonAssetsPromise=null,summonBannerPromise=null,modeBannerPromise=null;
function summonSeed(){const a=new Uint32Array(2);crypto.getRandomValues(a);return a[0].toString(36)+a[1].toString(36);}
function summonRng(seed){let h=2166136261;for(const c of seed){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}return()=>{h+=0x6D2B79F5;let t=h;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};}
function summonPick(rng,arr){return arr[Math.floor(rng()*arr.length)];}
function summonRoll(kind,seed){
 const rng=summonRng(seed),roll=rng();
 const rarity=kind==='code'?(roll<.70?'R':roll<.95?'SR':'SSR'):(roll<.75?'R':'SR');
 const parts={bg:summonPick(rng,SUMMON_THEMES),char:summonPick(rng,SUMMON_THEMES),back:summonPick(rng,SUMMON_THEMES),magic:summonPick(rng,SUMMON_THEMES)};
 const element=SUMMON_ELEM[parts.char];
 const elements=[SUMMON_ELEM[parts.char],SUMMON_ELEM[parts.magic],SUMMON_ELEM[parts.back]];
 const base=summonPick(rng,SUMMON_NAMES[parts.char]),suffix=summonPick(rng,['・ノア','・ルナ','・セラ','・リオ','・ミラ','・カイ','・ユナ','・レン']);
 const band={R:[1500,1800,240,300,190,250,180,250],SR:[1750,2100,290,360,240,310,230,320],SSR:[2050,2450,350,430,300,380,290,390]}[rarity];
 const ri=(a,b)=>Math.round(a+rng()*(b-a));
 return {seed,rarity,parts,element,elements,magicMode:rng()<.5?'feet':'behind',stats:{name:base+suffix,jobClass:summonPick(rng,SUMMON_JOBS),rarity,element,elements,hp:ri(band[0],band[1]),atk:ri(band[2],band[3]),def:ri(band[4],band[5]),spd:ri(band[6],band[7])}};
}
function loadSummonBanner(){const apply=()=>{if(!window.EC_SUMMON_BANNER)return;document.querySelectorAll('img[data-summon-banner]').forEach(im=>{im.onload=()=>im.classList.remove('opacity-0');im.src=window.EC_SUMMON_BANNER;});};if(window.EC_SUMMON_BANNER){apply();return Promise.resolve();}if(!summonBannerPromise)summonBannerPromise=new Promise(res=>{const sc=document.createElement('script');sc.src='./summon-banner.js?v=001';sc.onload=()=>{apply();res();};sc.onerror=()=>res();document.head.appendChild(sc);});return summonBannerPromise;}
function loadModeBanners(){const apply=()=>{if(!window.EC_MODE_BANNERS)return;document.querySelectorAll('img[data-mode-banner]').forEach(im=>{const src=window.EC_MODE_BANNERS[im.dataset.modeBanner];if(!src)return;im.onload=()=>im.classList.remove('opacity-0');im.src=src;});};if(window.EC_MODE_BANNERS){apply();return Promise.resolve();}if(!modeBannerPromise)modeBannerPromise=new Promise(res=>{const sc=document.createElement('script');sc.src='./mode-banners.js?v=001';sc.onload=()=>{apply();res();};sc.onerror=()=>res();document.head.appendChild(sc);});return modeBannerPromise;}
function loadSummonAssets(){if(window.EC_SUMMON_ASSETS)return Promise.resolve(window.EC_SUMMON_ASSETS);if(!summonAssetsPromise)summonAssetsPromise=new Promise((res,rej)=>{const sc=document.createElement('script');sc.src='./summon-assets.js?v=001';sc.onload=()=>res(window.EC_SUMMON_ASSETS);sc.onerror=()=>rej(new Error('召喚素材の読込に失敗しました'));document.head.appendChild(sc);});return summonAssetsPromise;}
function loadImg(src){return new Promise((res,rej)=>{const i=new Image();i.onload=()=>res(i);i.onerror=rej;i.src=src;});}
async function composeSummonCard(roll){
 const A=await loadSummonAssets();
 const [bg,back,magic,char]=await Promise.all(['bg','back','magic','char'].map(k=>loadImg(A[k][roll.parts[k]])));
 const cv=document.createElement('canvas');cv.width=400;cv.height=560;const x=cv.getContext('2d');
 const cover=(im)=>{const sc=Math.max(400/im.width,560/im.height),w=im.width*sc,h=im.height*sc;x.drawImage(im,(400-w)/2,(560-h)/2,w,h);};
 const contain=(im,w,cx,cy,alpha=1)=>{const h=w*im.height/im.width;x.save();x.globalAlpha=alpha;x.drawImage(im,cx-w/2,cy-h/2,w,h);x.restore();};
 cover(bg);x.fillStyle='rgba(0,0,20,.18)';x.fillRect(0,0,400,560);
 if(roll.magicMode==='behind')contain(magic,320,200,238,.55);
 contain(back,376,200,232,.96);
 if(roll.magicMode==='feet'){x.save();x.translate(200,450);x.scale(1,.38);x.globalAlpha=.9;x.drawImage(magic,-170,-170,340,340);x.restore();}
 // Fit the WHOLE character (incl. weapons) inside the art area above the name band (band starts y=468).
 const art={x:12,y:14,w:376,h:446}; // bottom = 460, 8px clear of band
 const csc=Math.min(art.w/char.width,art.h/char.height),cw=char.width*csc,ch=char.height*csc;
 const cx=200-cw/2,cy=art.y+art.h-ch; // feet anchored just above band
 x.drawImage(char,cx,cy,cw,ch);
 const col={R:'#38bdf8',SR:'#c084fc',SSR:'#fbbf24'}[roll.rarity];
 const grad=x.createLinearGradient(0,0,400,560);grad.addColorStop(0,'rgba(255,255,255,.35)');grad.addColorStop(.5,'rgba(255,255,255,0)');grad.addColorStop(1,col+'55');x.fillStyle=grad;x.fillRect(0,0,400,560);
 x.strokeStyle=col;x.lineWidth=10;x.strokeRect(5,5,390,550);x.strokeStyle='rgba(255,255,255,.75)';x.lineWidth=2;x.strokeRect(14,14,372,532);
 x.fillStyle='rgba(0,0,0,.72)';x.fillRect(14,468,372,78);
 x.fillStyle=col;x.font='900 24px sans-serif';x.textAlign='left';x.fillText(roll.rarity,24,498);
 x.fillStyle='#fff';x.font='900 25px sans-serif';x.fillText(roll.stats.name,92,498);
 x.font='700 15px sans-serif';x.fillStyle='#e2e8f0';x.fillText(`${{fire:'🔥FIRE',water:'💧WATER',thunder:'⚡THUNDER'}[roll.element]}  ${roll.stats.jobClass}`,24,524);
 x.textAlign='right';x.fillText(`HP${roll.stats.hp} ATK${roll.stats.atk}`,376,524);
 const icon=document.createElement('canvas');icon.width=icon.height=100;const isz=Math.min(170,cw),isx=Math.max(0,Math.min(400-isz,200-isz/2)),isy=Math.max(0,Math.min(560-isz,cy+ch*.04));icon.getContext('2d').drawImage(cv,isx,isy,isz,isz,0,0,100,100);
 return {origImage:cv.toDataURL('image/jpeg',.86),iconImage:icon.toDataURL('image/jpeg',.86)};
}
function summonAccount(){return (currentUser&&!currentUser.isAnonymous&&currentUserAccount&&currentUserAccount.id===currentUser.uid)?currentUserAccount:null;}
function summonStatus(t){const e=document.getElementById('summon-status');if(e)e.textContent=t||'';}
function refreshSummonBalances(){const e=document.getElementById('summon-balances');if(!e)return;const a=summonAccount();e.textContent=a?`🪙 ${Number(a.coins||0).toLocaleString()}G`:'Googleログインが必要です（ゲストでは召喚できません）';}
async function openSummon(code){const m=document.getElementById('modal-summon');if(m){m.classList.remove('hidden');m.classList.add('flex');const sp=document.getElementById('summon-panel');if(sp)sp.scrollTop=0;}if(code)document.getElementById('summon-code').value=code;refreshSummonBalances();loadSummonBanner();loadSummonAssets().catch(e=>summonStatus(e.message));}
// Gemini Arcana Summon演出を実カード画像・既存ミュート仕様へ適応
function playSummonReveal(card,roll){
 return new Promise(resolve=>{
  const root=document.getElementById('ec-summon-fx');
  const reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(!root||reduced){if(!isBgmMuted)try{playSE('open');}catch(e){}resolve();return;}
  const rig=document.getElementById('ec-sfx-rig'),stage=document.getElementById('ec-sfx-stage'),float=document.getElementById('ec-sfx-float'),cardEl=document.getElementById('ec-sfx-card'),img=document.getElementById('ec-sfx-img'),burst=document.getElementById('ec-sfx-burst'),rarityEl=document.getElementById('ec-sfx-rarity'),subEl=document.getElementById('ec-sfx-sub'),flash=document.getElementById('ec-sfx-flash');
  const cb=document.getElementById('ec-sfx-back'),cf=document.getElementById('ec-sfx-front'),xb=cb.getContext('2d'),xf=cf.getContext('2d');
  const rarity=roll.rarity,element=roll.element==='thunder'?'lightning':roll.element;
  const cfg={fire:{p:'#ff4229',s:'#ffae38'},water:{p:'#1ea8ff',s:'#7cf2ff'},lightning:{p:'#ffd438',s:'#b967ff'}}[element]||{p:'#ffd438',s:'#b967ff'};
  img.src=card.origImage;root.dataset.rarity=rarity;root.dataset.element=element;
  rarityEl.textContent=rarity;rarityEl.className=rarity;
  subEl.textContent={R:'RARE SUMMON',SR:'SUPER RARE SUMMON',SSR:'LEGENDARY SUMMON'}[rarity];
  let W=390,H=844;
  const resize=()=>{const r=rig.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);W=r.width;H=r.height;[cb,cf].forEach(c=>{c.width=W*dpr;c.height=H*dpr;});xb.setTransform(dpr,0,0,dpr,0,0);xf.setTransform(dpr,0,0,dpr,0,0);};
  // --- WebAudio synth (respect existing BGM mute toggle) ---
  let actx=null,nodes=[];
  const audio=()=>{if(isBgmMuted)return null;try{if(!actx)actx=new (window.AudioContext||window.webkitAudioContext)();if(actx.state==='suspended')actx.resume();return actx;}catch(e){return null;}};
  const track=n=>{nodes.push(n);return n;};
  const tone=(f,t0,dur,type,vol,slide)=>{const c=audio();if(!c)return;const o=track(c.createOscillator()),g=track(c.createGain()),t=c.currentTime+t0;o.type=type;o.frequency.setValueAtTime(f,t);if(slide)o.frequency.exponentialRampToValueAtTime(slide,t+dur);g.gain.setValueAtTime(.001,t);g.gain.linearRampToValueAtTime(vol,t+.02);g.gain.exponentialRampToValueAtTime(.0008,t+dur);o.connect(g);g.connect(c.destination);o.start(t);o.stop(t+dur+.05);};
  const noiseSweep=()=>{const c=audio();if(!c)return;const now=c.currentTime,buf=c.createBuffer(1,c.sampleRate*.85,c.sampleRate),d=buf.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;const src=track(c.createBufferSource());src.buffer=buf;const bp=track(c.createBiquadFilter());bp.type='bandpass';bp.Q.value=3.5;bp.frequency.setValueAtTime(180,now);bp.frequency.exponentialRampToValueAtTime(rarity==='SSR'?2400:1400,now+.75);const g=track(c.createGain());g.gain.setValueAtTime(.01,now);g.gain.linearRampToValueAtTime(.24,now+.35);g.gain.exponentialRampToValueAtTime(.001,now+.82);src.connect(bp);bp.connect(g);g.connect(c.destination);src.start(now);src.stop(now+.85);};
  const sfxCircle=()=>{tone(55,0,.95,'sawtooth',.12,82.4);[523.25,659.25,783.99,1046.5,1318.5].forEach((f,i)=>tone(f,i*.13,.45,'sine',.07));};
  const sfxPillar=()=>{noiseSweep();tone(146.8,0,.8,'triangle',.13,rarity==='SSR'?880:587.3);};
  const sfxTame=()=>tone(660,0,.33,'sine',.12,95);
  const sfxReveal=()=>{tone(150,0,.6,'sine',.38,34);(rarity==='SSR'?[1046.5,1318.5,1567.98,2093,2637]:rarity==='SR'?[880,1108.73,1318.5,1760]:[659.25,880,1318.5]).forEach((f,i)=>tone(f,i*.04,.75,'sine',.1));
   if(rarity==='SSR')[[.05,[261.63,329.63,392,523.25],.26],[.28,[293.66,369.99,440,587.33],.26],[.52,[329.63,415.3,493.88,659.25,987.77],1.35]].forEach(([t,fs,dur])=>fs.forEach(f=>tone(f,t,dur,'sawtooth',.045)));};
  const stopAudio=()=>{nodes.forEach(n=>{try{n.stop&&n.stop();n.disconnect&&n.disconnect();}catch(e){}});nodes=[];};
  // --- particles ---
  let inward=[],streaks=[],burstP=[],waves=[];
  const spawnInward=n=>{const cx=W*.5,cy=H*.68;for(let i=0;i<n;i++){const a=Math.random()*Math.PI*2,dist=110+Math.random()*190;inward.push({x:cx+Math.cos(a)*dist,y:cy+Math.sin(a)*dist*.65,tx:cx,ty:cy,sp:.035+Math.random()*.045,size:1.5+Math.random()*3,color:Math.random()>.35?cfg.s:'#ffe699',alpha:.3+Math.random()*.7});}};
  const spawnStreaks=n=>{for(let i=0;i<n;i++)streaks.push({x:W*.5+(Math.random()-.5)*(rarity==='SSR'?190:130),y:H*.75+Math.random()*120,vy:-(16+Math.random()*22),len:45+Math.random()*95,w:1.5+Math.random()*3,color:rarity==='SSR'?`hsl(${(i*37)%360},95%,70%)`:(Math.random()>.4?cfg.s:cfg.p),alpha:.6+Math.random()*.4});};
  const explode=()=>{const cx=W*.5,cy=H*.48,count=rarity==='SSR'?120:rarity==='SR'?75:45;waves.push({x:cx,y:cy,r:15,maxR:340,alpha:1,color:'#fff',w:6},{x:cx,y:cy,r:10,maxR:280,alpha:.9,color:cfg.s,w:4});if(rarity==='SSR')waves.push({x:cx,y:cy,r:5,maxR:390,alpha:.85,color:'#ff85e4',w:5});
   for(let i=0;i<count;i++){const a=Math.random()*Math.PI*2,sp=2.5+Math.random()*(rarity==='SSR'?13:9);burstP.push({x:cx,y:cy,vx:Math.cos(a)*sp,vy:Math.sin(a)*sp-1.5,g:.06+Math.random()*.06,size:2.5+Math.random()*4.5,rot:Math.random()*6.28,vr:(Math.random()-.5)*.2,petal:rarity==='SSR'&&i%3===0,color:rarity==='SSR'?`hsl(${(i*29)%360},95%,72%)`:(Math.random()>.3?cfg.s:'#fff3b8'),alpha:1,decay:.008+Math.random()*.012});}};
  const drawCircle=(cx,cy,prog,rot)=>{const radius=148*Math.min(1,prog*1.25);xb.save();xb.translate(cx,cy);xb.scale(1,.42);xb.rotate(rot);xb.globalAlpha=Math.min(1,prog*1.6);const main=rarity==='SSR'?'#ffe885':cfg.s,sub=rarity==='SSR'?'#d08aff':cfg.p;xb.shadowBlur=22;xb.shadowColor=sub;xb.strokeStyle=main;xb.lineWidth=2.5;xb.beginPath();xb.arc(0,0,radius,0,6.283);xb.stroke();xb.lineWidth=1.2;xb.beginPath();xb.arc(0,0,radius*.88,0,6.283);xb.stroke();xb.save();xb.rotate(-rot*2.2);xb.setLineDash([10,8]);xb.strokeStyle=sub;xb.lineWidth=3;xb.beginPath();xb.arc(0,0,radius*.74,0,6.283);xb.stroke();xb.restore();xb.strokeStyle=main;xb.lineWidth=2;for(let t=0;t<2;t++){xb.beginPath();for(let i=0;i<3;i++){const a=i*2.094+t*1.047,px=Math.cos(a)*radius*.86,py=Math.sin(a)*radius*.86;i?xb.lineTo(px,py):xb.moveTo(px,py);}xb.closePath();xb.stroke();}const g=xb.createRadialGradient(0,0,2,0,0,radius*.45);g.addColorStop(0,'#fff');g.addColorStop(.4,main);g.addColorStop(1,'transparent');xb.fillStyle=g;xb.beginPath();xb.arc(0,0,radius*.45,0,6.283);xb.fill();xb.restore();};
  const drawPillar=(cx,bottom,inten,t)=>{if(inten<=.01)return;const bw=(rarity==='SSR'?165:125)*inten;xb.save();xb.globalCompositeOperation='lighter';const g=xb.createLinearGradient(cx-bw,0,cx+bw,0);
   if(rarity==='SSR'){const sh=(t*240)%360;g.addColorStop(0,'transparent');g.addColorStop(.2,`hsla(${sh},95%,62%,${.55*inten})`);g.addColorStop(.38,`hsla(${(sh+90)%360},95%,72%,${.85*inten})`);g.addColorStop(.5,`rgba(255,255,255,${.98*inten})`);g.addColorStop(.62,`hsla(${(sh+210)%360},95%,72%,${.85*inten})`);g.addColorStop(.8,`hsla(${(sh+300)%360},95%,62%,${.55*inten})`);g.addColorStop(1,'transparent');}
   else{g.addColorStop(0,'transparent');g.addColorStop(.22,cfg.p);g.addColorStop(.42,cfg.s);g.addColorStop(.5,'#fff');g.addColorStop(.58,cfg.s);g.addColorStop(.78,cfg.p);g.addColorStop(1,'transparent');}
   xb.globalAlpha=Math.min(1,inten);xb.fillStyle=g;xb.fillRect(cx-bw,0,bw*2,bottom+40);
   if(rarity==='SSR'&&inten>.35){xb.strokeStyle='rgba(255,255,255,.85)';xb.lineWidth=2;for(let b=0;b<3;b++){xb.beginPath();let bx=cx+(Math.random()-.5)*bw*.9;xb.moveTo(bx,bottom);for(let y=bottom;y>40;y-=55){bx+=(Math.random()-.5)*44;xb.lineTo(bx,y);}xb.stroke();}}
   xb.restore();};
  const drawParticles=revealed=>{
   for(let i=inward.length-1;i>=0;i--){const p=inward[i];p.x+=(p.tx-p.x)*p.sp;p.y+=(p.ty-p.y)*p.sp;if(Math.hypot(p.tx-p.x,p.ty-p.y)<12){inward.splice(i,1);continue;}xb.save();xb.globalCompositeOperation='lighter';xb.fillStyle=p.color;xb.globalAlpha=p.alpha;xb.beginPath();xb.arc(p.x,p.y,p.size,0,6.283);xb.fill();xb.restore();}
   for(let i=streaks.length-1;i>=0;i--){const s=streaks[i];s.y+=s.vy;s.alpha-=.025;if(s.alpha<=0||s.y+s.len<0){streaks.splice(i,1);continue;}xf.save();xf.globalCompositeOperation='lighter';xf.strokeStyle=s.color;xf.lineWidth=s.w;xf.globalAlpha=s.alpha;xf.beginPath();xf.moveTo(s.x,s.y);xf.lineTo(s.x,s.y+s.len);xf.stroke();xf.restore();}
   for(let i=waves.length-1;i>=0;i--){const w=waves[i];w.r+=(w.maxR-w.r)*.14;w.alpha-=.032;if(w.alpha<=0){waves.splice(i,1);continue;}xf.save();xf.globalCompositeOperation='lighter';xf.strokeStyle=w.color;xf.lineWidth=w.w*w.alpha;xf.globalAlpha=w.alpha;xf.beginPath();xf.arc(w.x,w.y,w.r,0,6.283);xf.stroke();xf.restore();}
   for(let i=burstP.length-1;i>=0;i--){const p=burstP[i];p.vx*=.965;p.vy=p.vy*.965+p.g;p.x+=p.vx;p.y+=p.vy;p.rot+=p.vr;p.alpha-=p.decay;if(p.alpha<=0){burstP.splice(i,1);continue;}xf.save();xf.globalCompositeOperation='lighter';xf.translate(p.x,p.y);xf.rotate(p.rot);xf.fillStyle=p.color;xf.globalAlpha=p.alpha;xf.beginPath();if(p.petal)xf.ellipse(0,0,p.size*1.6,p.size*.75,0,0,6.283);else xf.arc(0,0,p.size,0,6.283);xf.fill();xf.restore();}
   if(revealed&&Math.random()<(rarity==='SSR'?.38:.18))burstP.push({x:W*(.15+Math.random()*.7),y:H*.72,vx:(Math.random()-.5)*.8,vy:-(.8+Math.random()*1.4),g:-.01,size:1.8+Math.random()*2.5,rot:Math.random()*3.14,vr:.03,petal:rarity==='SSR'&&Math.random()>.5,color:rarity==='SSR'?`hsl(${(Date.now()*.15)%360},95%,74%)`:cfg.s,alpha:.85,decay:.007});
  };
  // --- timeline ---
  let done=false,revealed=false,raf=0;const marks={};const t0=performance.now();
  root.classList.remove('ec-sfx-hidden');resize();
  float.classList.remove('ec-sfx-levitate');stage.style.opacity=0;stage.style.transform='translateY(220px) scale(.2)';cardEl.style.transform='rotateY(180deg)';flash.style.opacity=0;burst.classList.remove('ec-sfx-show');
  const finish=()=>{if(done)return;done=true;cancelAnimationFrame(raf);stopAudio();root.removeEventListener('click',skip);window.removeEventListener('resize',resize);rig.style.transform='';root.classList.add('ec-sfx-hidden');resolve();};
  const revealNow=()=>{if(marks.reveal)return;marks.reveal=true;revealed=true;sfxReveal();explode();burst.classList.remove('ec-sfx-show');void burst.offsetWidth;burst.classList.add('ec-sfx-show');};
  const skip=()=>{if(done)return;stopAudio();revealNow();stage.style.opacity=1;stage.style.transform='scale(1)';cardEl.style.transform='rotateY(0deg)';float.classList.add('ec-sfx-levitate');flash.style.opacity=0;setTimeout(finish,650);};
  root.addEventListener('click',skip);window.addEventListener('resize',resize);
  const loop=now=>{
   if(done)return;const el=(now-t0)/1000;xb.clearRect(0,0,W,H);xf.clearRect(0,0,W,H);
   const cx=W*.5,floorY=H*.70;let shake=0;
   if(!marks.p1){marks.p1=true;sfxCircle();spawnInward(55);}
   if(el<1.1&&Math.random()<.65)spawnInward(4);
   const fade=el>2.45?Math.max(0,1-(el-2.45)/.35):1;
   if(fade>0){xb.save();xb.globalAlpha=fade;drawCircle(cx,floorY,Math.min(1,el/.65),el*2.4);xb.restore();}
   let inten=0;
   if(el>=.9&&el<2.45){if(!marks.p2){marks.p2=true;sfxPillar();spawnStreaks(rarity==='SSR'?45:28);}if(el<2.15&&Math.random()<.7)spawnStreaks(3);
    inten=el<1.2?(el-.9)/.3:el<2.2?1+Math.sin(el*28)*.08:Math.max(.08,1-(el-2.2)/.25);
    if(el<1.75)shake=(rarity==='SSR'?11:7)*(1-(el-.9)/.85);}
   drawPillar(cx,floorY,inten,el);
   if(el>=1.55&&el<2.25){const t=(el-1.55)/.7,e=1-Math.pow(1-t,3);stage.style.opacity=Math.min(1,t*2.2);stage.style.transform=`translateY(${220*(1-e)}px) scale(${.22+.82*e})`;cardEl.style.transform=`rotateY(${540-360*e}deg) rotateZ(${(1-e)*-14}deg)`;}
   if(el>=2.25&&el<2.55){if(!marks.tame){marks.tame=true;sfxTame();}const t=(el-2.25)/.3;stage.style.opacity=1;stage.style.transform=`translate(${Math.sin(el*95)*2.5}px,0) scale(${1.04-.08*t})`;cardEl.style.transform='rotateY(180deg)';}
   if(el>=2.55){revealNow();const t=Math.min(1,(el-2.55)/.38),e=1-Math.pow(1-t,4);flash.style.opacity=Math.max(0,1-(el-2.55)/.42);if(el<2.95)shake=(rarity==='SSR'?14:9)*(1-(el-2.55)/.4);stage.style.opacity=1;stage.style.transform=`scale(${.96+.08*Math.sin(t*Math.PI)+.04*e})`;cardEl.style.transform=`rotateY(${180*(1-e)}deg)`;}
   rig.style.transform=shake>.1?`translate(${(Math.random()-.5)*2*shake}px,${(Math.random()-.5)*2*shake}px)`:'';
   drawParticles(revealed&&el>=3.35);
   if(el>=3.35){float.classList.add('ec-sfx-levitate');stage.style.transform='scale(1)';cardEl.style.transform='rotateY(0deg)';}
   if(el>=4.15){finish();return;}
   raf=requestAnimationFrame(loop);
  };
  raf=requestAnimationFrame(loop);
 });
}

async function doSummon(kind){
 if(summonBusy)return;const acct=summonAccount();
 if(!acct){summonStatus('Googleログインが必要です');window.openLoginModal();return;}
 const code=kind==='code'?document.getElementById('summon-code').value.trim().toUpperCase():'';
 if(kind==='code'&&!/^[A-Z2-9]{6,16}$/.test(code)){summonStatus('コードを確認してください');return;}
 summonBusy=true;summonStatus('召喚中…');
 try{
  const seed=summonSeed(),roll=summonRoll(kind,seed),imgs=await composeSummonCard(roll);
  const cardId=kind==='code'?`summon_${code}`:`summon_${Date.now()}_${seed}`;
  const card={id:cardId,stats:roll.stats,origImage:imgs.origImage,iconImage:imgs.iconImage,source:'summon',summonKind:kind,gachaCode:code||null,seed,poolVersion:2,parts:roll.parts,element:roll.element,createdAt:Date.now()};
  const uid=acct.id,acctRef=doc(db,'artifacts',appIdStr,'public','data','accounts',uid);
  const cardRef=doc(db,'artifacts',appIdStr,'public','data','accounts',uid,'cards',cardId);
  await runTransaction(db,async tx=>{
   const aSnap=await tx.get(acctRef);if(!aSnap.exists())throw new Error('アカウントが見つかりません');
   const a=aSnap.data();let patch={deckIds:[cardId,...(a.deckIds||[]).filter(id=>String(id)!==cardId)],cardCount:Number(a.cardCount||0)+1};
   if(kind==='coin'){if(Number(a.coins||0)<SUMMON_COIN_COST)throw new Error('コインが足りません（50G必要）');patch.coins=Number(a.coins)-SUMMON_COIN_COST;}
   if(kind==='code'){
    const codeRef=doc(db,'artifacts',appIdStr,'public','data','gacha_codes',code);
    const redeemRef=doc(db,'artifacts',appIdStr,'public','data','accounts',uid,'gacha_redeems',code);
    const [cSnap,rSnap]=await Promise.all([tx.get(codeRef),tx.get(redeemRef)]);
    if(!cSnap.exists())throw new Error('コードが見つかりません');
    const c=cSnap.data(),now=Date.now();
    const ms=v=>v?(v.toMillis?v.toMillis():Number(v)):0;
    if(c.enabled===false)throw new Error('このコードは無効です');
    if(ms(c.startsAt)&&now<ms(c.startsAt))throw new Error('このコードはまだ開始前です');
    if(ms(c.endsAt)&&now>ms(c.endsAt))throw new Error('このコードは期限切れです');
    if(rSnap.exists())throw new Error('このコードは受け取り済みです');
    tx.set(redeemRef,{code,cardId,seed,rarity:roll.rarity,claimedAt:serverTimestamp()});
    tx.update(codeRef,{redeemCount:Number(c.redeemCount||0)+1});
   }
   tx.set(cardRef,card);tx.update(acctRef,patch);
  });
  lastSummonCard=card;myCollection=[card,...myCollection.filter(c=>String(c.id)!==cardId)];
  if(kind==='coin'){myPlayerInfo.coins=myPlayerInfo.bp=Math.max(0,Number(myPlayerInfo.coins||0)-SUMMON_COIN_COST);updateLobbyPreview();}
  const img=document.getElementById('summon-result-img');img.src=card.origImage;
  document.getElementById('summon-result-name').textContent=`${roll.rarity} ${roll.stats.name}（${roll.element.toUpperCase()}）`;
  const r=document.getElementById('summon-result');r.classList.add('hidden');
  summonStatus('召喚成功！');
  await playSummonReveal(card,roll); // animation only after Firestore transaction has committed
  r.classList.remove('hidden');r.firstElementChild.classList.remove('summon-flash');void r.offsetWidth;r.firstElementChild.classList.add('summon-flash');setTimeout(()=>r.scrollIntoView({behavior:'smooth',block:'nearest'}),60);
  summonStatus('召喚成功！図鑑に追加しました');
 }catch(e){console.error(e);summonStatus(e.message||'召喚に失敗しました（消費されていません）');}
 finally{summonBusy=false;refreshSummonBalances();}
}
function isSummonAdmin(){return currentUser&&!currentUser.isAnonymous&&globalSettings.adminUid&&currentUser.uid===globalSettings.adminUid;}
async function adminCreateSummonCode(){
 if(!isSummonAdmin())return alert('管理者Googleアカウント本人でログインしてください');
 const label=document.getElementById('admin-summon-label').value.trim()||'召喚コード';
 const days=Number(document.getElementById('admin-summon-days').value);
 const chars='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';let code='';const a=new Uint32Array(8);crypto.getRandomValues(a);for(const n of a)code+=chars[n%chars.length];
 try{await setDoc(doc(db,'artifacts',appIdStr,'public','data','gacha_codes',code),{label,enabled:true,startsAt:Date.now(),endsAt:days?Date.now()+days*86400000:0,poolVersion:1,redeemCount:0,createdAt:serverTimestamp(),createdBy:currentUser.uid});
 await navigator.clipboard.writeText(`${location.origin}${location.pathname}?GACHA=${code}`).catch(()=>{});
 alert(`コード ${code} を発行し、リンクをコピーしました`);adminListSummonCodes();
 }catch(e){alert('発行失敗: '+e.message+'\nFirestoreルール更新が必要な場合があります');}
}
async function adminListSummonCodes(){
 const box=document.getElementById('admin-summon-list');if(!box)return;
 if(!isSummonAdmin()){box.textContent='管理者Googleアカウント本人でログインしてください';return;}
 try{const snap=await getDocs(collection(db,'artifacts',appIdStr,'public','data','gacha_codes'));box.innerHTML='';
  const rows=[];snap.forEach(d=>rows.push({code:d.id,...d.data()}));rows.sort((a,b)=>(b.startsAt||0)-(a.startsAt||0));
  if(!rows.length)box.textContent='コードはまだありません';
  rows.forEach(c=>{const div=document.createElement('div');div.className='bg-black/40 rounded p-2 flex flex-wrap gap-1 items-center';
   div.innerHTML=`<b class="font-mono">${c.code}</b><span>${c.label||''}</span><span>${c.enabled===false?'無効':'有効'}</span><span>受取${c.redeemCount||0}</span><span>${c.endsAt?new Date(c.endsAt).toLocaleDateString()+'まで':'無期限'}</span>`;
   const copy=document.createElement('button');copy.textContent='リンクコピー';copy.className='bg-cyan-800 px-2 py-1 rounded';copy.onclick=()=>navigator.clipboard.writeText(`${location.origin}${location.pathname}?GACHA=${c.code}`);
   const tog=document.createElement('button');tog.textContent=c.enabled===false?'有効化':'無効化';tog.className='bg-slate-700 px-2 py-1 rounded';tog.onclick=async()=>{await updateDoc(doc(db,'artifacts',appIdStr,'public','data','gacha_codes',c.code),{enabled:c.enabled===false});adminListSummonCodes();};
   div.append(copy,tog);box.appendChild(div);});
 }catch(e){box.textContent='一覧取得失敗: '+e.message+'（Firestoreルール更新が必要な場合があります）';}
}
document.getElementById('btn-open-summon')?.addEventListener('click',()=>{openSummon();}); // arcade coin+jingle handled by lobby lighting script
document.getElementById('btn-summon-close')?.addEventListener('click',()=>{const m=document.getElementById('modal-summon');m.classList.add('hidden');m.classList.remove('flex');});
document.getElementById('btn-summon-again')?.addEventListener('click',()=>document.getElementById('btn-summon-close').click());
document.getElementById('btn-code-summon')?.addEventListener('click',()=>doSummon('code'));
document.getElementById('btn-coin-summon')?.addEventListener('click',()=>doSummon('coin'));
document.getElementById('btn-summon-equip')?.addEventListener('click',()=>{if(!lastSummonCard)return;myPlayerInfo.cardData=lastSummonCard.origImage;myPlayerInfo.iconData=lastSummonCard.iconImage;myPlayerInfo.stats=lastSummonCard.stats;saveProfile();summonStatus('ファイターに設定しました');});
document.getElementById('btn-admin-summon-create')?.addEventListener('click',adminCreateSummonCode);
document.getElementById('btn-admin-summon-list')?.addEventListener('click',adminListSummonCodes);

async function repairSummonCards(){
 if(summonBusy)return;const acct=summonAccount();
 if(!acct){summonStatus('Googleログインが必要です');window.openLoginModal();return;}
 const targets=(myCollection||[]).filter(c=>c&&c.source==='summon'&&c.seed&&c.parts&&c.stats);
 if(!targets.length){summonStatus('修復できる召喚カードがありません');return;}
 summonBusy=true;let done=0,failed=0;
 try{
  for(const c of targets){
   try{
    summonStatus(`カード画像を修復中… ${done+failed+1}/${targets.length}`);
    // seed+kind deterministically reproduces parts/stats/magicMode; fall back to stored metadata
    let roll=summonRoll(c.summonKind||'coin',c.seed);
    if(JSON.stringify(roll.parts)!==JSON.stringify(c.parts))roll={seed:c.seed,rarity:c.stats.rarity,parts:c.parts,element:c.element||c.stats.element,magicMode:'feet',stats:c.stats};
    else roll.stats=c.stats; // never change owned stats/name
    const imgs=await composeSummonCard(roll);
    await updateDoc(doc(db,'artifacts',appIdStr,'public','data','accounts',acct.id,'cards',String(c.id)),{origImage:imgs.origImage,iconImage:imgs.iconImage,poolVersion:2,repairedAt:Date.now()});
    if(myPlayerInfo.cardData===c.origImage){myPlayerInfo.cardData=imgs.origImage;myPlayerInfo.iconData=imgs.iconImage;saveProfile();}
    c.origImage=imgs.origImage;c.iconImage=imgs.iconImage;c.poolVersion=2;done++;
   }catch(e){console.error(e);failed++;}
  }
  try{renderCollection();}catch(e){}
  try{updateLobbyPreview();}catch(e){}
  summonStatus(failed?`修復完了 ${done}枚（失敗${failed}枚）`:`✨ 召喚カード${done}枚の画像を修復しました`);
 }finally{summonBusy=false;}
}
document.getElementById('btn-summon-repair')?.addEventListener('click',repairSummonCards);
window.openSummon=openSummon;
if('requestIdleCallback' in window)requestIdleCallback(()=>{loadModeBanners();loadSummonBanner();},{timeout:1800});else setTimeout(()=>{loadModeBanners();loadSummonBanner();},900);
const __summonCodeParam=new URLSearchParams(location.search).get('GACHA');
if(__summonCodeParam)setTimeout(()=>openSummon(__summonCodeParam.toUpperCase()),900);

initAuth();
// ==========================================
// 【パート3 / 3】ここまで（全コード完了）
// ==========================================
