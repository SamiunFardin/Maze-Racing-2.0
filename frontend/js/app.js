// app.js (MODIFIED — added car customization sync & countdown cleanup)
/**
 * app.js
 * ------
 * Frontend client controller managing UI modals, user authentication,
 * fault-tolerant storage persistence (with explicit localStorage persistence
 * for navigation/touch control button positions), garage stats & car customization
 * interaction, audio settings, lifetime earnings display, top-100 leaderboards,
 * and Socket.io (including normal and Night Drive multiplayer queues).
 */

let currentUser = null;
let userCoins = 100;
let userLifetimeEarnings = 0;
let completedLevels = [];
let completedNightLevels = [];
let userStats = {};
let userCustomization = {
  spoiler: 'gt',
  rimStyle: 'sport',
  headlightTint: '#fef08a',
  underglow: 'none'
};
let currentAuthMode = 'login';
let isNewRegistration = false;
window.currentRoomId = null;
window.mpRaceStartTs = null;
let pendingJoinPayload = null;
let mpSelectedNightDrive = false;

const CONTROL_POS_STORAGE_KEY = 'tm_nav_control_pos_v1';

// Fault-tolerant storage wrapper: tries localStorage first, falls back safely if restricted
const _memoryStorageFallback = new Map();
const _WINDOW_STATE_PREFIX = '__TM_STATE__:';

function _readWindowState() {
  try {
    if (window.name && window.name.startsWith(_WINDOW_STATE_PREFIX)) {
      return JSON.parse(window.name.slice(_WINDOW_STATE_PREFIX.length)) || {};
    }
  } catch (err) {
    // Ignore malformed window.name
  }
  return {};
}

function _writeWindowState(stateObj) {
  try {
    window.name = _WINDOW_STATE_PREFIX + JSON.stringify(stateObj);
  } catch (err) {
    // Ignore window.name serialization limits
  }
}

function safeStorageGet(key) {
  try {
    if (window.localStorage) {
      const val = window.localStorage.getItem(key);
      if (val !== null && val !== undefined) return val;
    }
  } catch (err) {
    // localStorage restricted or unavailable
  }
  const winState = _readWindowState();
  if (Object.prototype.hasOwnProperty.call(winState, key)) {
    return winState[key];
  }
  return _memoryStorageFallback.has(key) ? _memoryStorageFallback.get(key) : null;
}

function safeStorageSet(key, value) {
  const strVal = String(value);
  _memoryStorageFallback.set(key, strVal);
  try {
    if (window.localStorage) {
      window.localStorage.setItem(key, strVal);
    }
  } catch (err) {
    // Fallback to window.name & memory when localStorage is blocked
  }
  const winState = _readWindowState();
  winState[key] = strVal;
  _writeWindowState(winState);
}

function safeStorageRemove(key) {
  _memoryStorageFallback.delete(key);
  try {
    if (window.localStorage) {
      window.localStorage.removeItem(key);
    }
  } catch (err) {
    // Ignore restricted storage
  }
  const winState = _readWindowState();
  delete winState[key];
  _writeWindowState(winState);
}

function saveControlPositionToLocalStorage(pos) {
  if (!pos || typeof pos !== 'object') return;
  const serialized = JSON.stringify(pos);
  try {
    if (window.localStorage) {
      window.localStorage.setItem(CONTROL_POS_STORAGE_KEY, serialized);
    }
  } catch (err) {
    // Ignore storage restriction and still save in fallback
  }
  safeStorageSet(CONTROL_POS_STORAGE_KEY, serialized);
}

function loadControlPositionFromLocalStorage() {
  let raw = null;
  try {
    if (window.localStorage) {
      raw = window.localStorage.getItem(CONTROL_POS_STORAGE_KEY);
    }
  } catch (err) {
    // Ignore storage restriction
  }
  if (!raw) {
    raw = safeStorageGet(CONTROL_POS_STORAGE_KEY);
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (err) {
    return null;
  }
}

function captureCurrentControlPositions() {
  const leftW = document.getElementById('ctrl-buttons-wrapper');
  const rightW = document.getElementById('ctrl-pedals-wrapper');
  const pos = {
    left: leftW && leftW.style.left ? parseInt(leftW.style.left, 10) : 24,
    bottom: leftW && leftW.style.bottom && leftW.style.bottom !== 'auto' ? parseInt(leftW.style.bottom, 10) : 24,
    top: leftW && leftW.style.top && leftW.style.top !== 'auto' ? parseInt(leftW.style.top, 10) : null
  };
  if (rightW) {
    pos.right = rightW.style.right && rightW.style.right !== 'auto' ? parseInt(rightW.style.right, 10) : 24;
    pos.rightBottom = rightW.style.bottom && rightW.style.bottom !== 'auto' ? parseInt(rightW.style.bottom, 10) : 20;
    pos.rightTop = rightW.style.top && rightW.style.top !== 'auto' ? parseInt(rightW.style.top, 10) : null;
  }
  return pos;
}

function applyControlPosition(pos) {
  const saved = pos || loadControlPositionFromLocalStorage();
  const leftW = document.getElementById('ctrl-buttons-wrapper');
  const rightW = document.getElementById('ctrl-pedals-wrapper');

  if (leftW && saved) {
    if (typeof saved.top === 'number' && !isNaN(saved.top)) {
      const maxTop = Math.max(10, window.innerHeight - leftW.offsetHeight - 10);
      leftW.style.top = `${Math.max(10, Math.min(maxTop, saved.top))}px`;
      leftW.style.bottom = 'auto';
    } else if (typeof saved.bottom === 'number' && !isNaN(saved.bottom)) {
      leftW.style.bottom = `${Math.max(10, saved.bottom)}px`;
      leftW.style.top = 'auto';
    }
    if (typeof saved.left === 'number' && !isNaN(saved.left)) {
      const maxLeft = Math.max(10, window.innerWidth - leftW.offsetWidth - 10);
      leftW.style.left = `${Math.max(10, Math.min(maxLeft, saved.left))}px`;
    }
  }

  if (rightW && saved) {
    if (typeof saved.rightTop === 'number' && !isNaN(saved.rightTop)) {
      const maxRTop = Math.max(10, window.innerHeight - rightW.offsetHeight - 10);
      rightW.style.top = `${Math.max(10, Math.min(maxRTop, saved.rightTop))}px`;
      rightW.style.bottom = 'auto';
    } else if (typeof saved.rightBottom === 'number' && !isNaN(saved.rightBottom)) {
      rightW.style.bottom = `${Math.max(10, saved.rightBottom)}px`;
      rightW.style.top = 'auto';
    }
    if (typeof saved.right === 'number' && !isNaN(saved.right)) {
      rightW.style.right = `${Math.max(10, saved.right)}px`;
    }
  }
}

window.applyControlPosition = applyControlPosition;
window.loadControlPositionFromLocalStorage = loadControlPositionFromLocalStorage;

function hideAllModals(exceptIds = []) {
  const skip = new Set(exceptIds);
  document.querySelectorAll('[id^="modal-"]').forEach((m) => {
    if (!skip.has(m.id)) m.classList.add('hidden');
  });
}

function resetMultiplayerClientState() {
  window.currentRoomId = null;
  window.mpRaceStartTs = null;
  multiplayerGhosts = {};
}

function exitToMainMenu() {
  if (typeof clearActiveCountdown === 'function') {
    clearActiveCountdown();
  }
  hideAllModals();
  gameActive = false;
  isPaused = false;
  audioEngine.stopEngineSound();
  document.getElementById('game-hud').classList.add('hidden');
  applyControlPosition();
  openModal('modal-menu');
}

const backendUrl = window.location.hostname === 'localhost' ? 'http://localhost:8000' : window.location.origin;

const socket = io(backendUrl, {
  transports: ['polling', 'websocket'],
  reconnectionAttempts: 5,
  reconnectionDelay: 1000
});

socket.on('connect', () => {
  console.log('[SOCKET] Connected with ID:', socket.id);
  if (pendingJoinPayload) {
    socket.emit('join_multiplayer', pendingJoinPayload);
    pendingJoinPayload = null;
  }
});

socket.on('connect_error', (err) => {
  console.error('[SOCKET] Connection error:', err);
});

function updateWaitingRoomModeBadge(isNight) {
  const badge = document.getElementById('waiting-mode-badge');
  if (!badge) return;
  if (isNight) {
    badge.className = 'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-purple-950 text-purple-300 border border-purple-500/50';
    badge.innerHTML = '<i class="fa-solid fa-moon"></i><span>Night Drive Dark Maze (1.5x Bonus)</span>';
  } else {
    badge.className = 'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-950 text-blue-300 border border-blue-500/40';
    badge.innerHTML = '<i class="fa-solid fa-sun"></i><span>Standard Maze</span>';
  }
}

socket.on('waiting_room_update', (data) => {
  console.log('[SOCKET] waiting_room_update:', data);
  window.currentRoomId = data.room_id;
  if (typeof data.is_night_drive === 'boolean') {
    mpSelectedNightDrive = data.is_night_drive;
    updateWaitingRoomModeBadge(mpSelectedNightDrive);
  }
  document.getElementById('waiting-count').innerText = data.count;
  document.getElementById('waiting-players-list').innerHTML = data.players.map(p => `<div>• ${p}</div>`).join('');
});

socket.on('waiting_countdown_tick', (data) => {
  const timerElem = document.getElementById('waiting-countdown-val');
  if (timerElem) {
    timerElem.innerText = data.remaining;
  }
  audioEngine.playCountdownTick(data.remaining);
});

socket.on('start_multiplayer_race', (data) => {
  console.log('[SOCKET] start_multiplayer_race received! Launching shared maze...', data);
  window.currentRoomId = data.room_id;
  window.mpRaceStartTs = data.race_start_ts ? data.race_start_ts * 1000 : Date.now() + 3000;
  multiplayerGhosts = {};
  userCoins = Math.max(0, userCoins - 1);
  updateHUDCoins();

  hideAllModals();

  const gridSz = Number(data.grid_size) || 25;
  const sharedSeed = Number(data.seed);
  const isNight = Boolean(data.is_night_drive);
  prepareAndStartLevel({
    id: `mp_${data.room_id}`,
    name: isNight ? "Multiplayer Night Arena" : "Multiplayer Arena",
    size: gridSz,
    seed: sharedSeed,
    isNightDrive: isNight
  });
});

socket.on('ghost_update', (data) => {
  for (let sid in data) {
    multiplayerGhosts[sid] = data[sid];
  }
});

socket.on('ghost_removed', (data) => {
  if (data && data.sid && multiplayerGhosts[data.sid]) {
    delete multiplayerGhosts[data.sid];
  }
});

socket.on('reward_payout_received', (data) => {
  if (!currentUser || !data || !data.payouts) return;
  const myPayouts = data.payouts.filter(p => p.driver === currentUser || !p.driver);
  if (myPayouts.length > 0) {
    const gained = myPayouts.reduce((sum, p) => sum + (p.coins || 0), 0);
    if (gained > 0) {
      userCoins += gained;
      userLifetimeEarnings += gained;
      updateHUDCoins();
      audioEngine.playVictoryFanfare();
      const summary = myPayouts.map(p => `${p.source} (#${p.rank}): +${p.coins} coins`).join(' | ');
      alert(`Leaderboard Reward Received!\n${summary}`);
    }
  }
});

function renderMultiplayerStandings(standings) {
  const box = document.getElementById('victory-mp-standings');
  if (!box) return;
  if (!standings || standings.length === 0) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = `<div class="text-[10px] uppercase font-bold text-slate-400 mb-1">Live Room Standings</div>` +
    standings.map(s => `
      <div class="flex justify-between items-center text-xs py-1 border-b border-slate-700/60 last:border-none">
        <span class="font-bold ${s.status.includes('Forfeit') ? 'text-rose-400' : 'text-slate-200'}">
          #${s.rank} ${s.username}
        </span>
        <span class="font-mono text-[11px] ${s.status.includes('Forfeit') ? 'text-rose-400' : 'text-emerald-400'}">
          ${s.time_ms !== null ? formatTime(s.time_ms) : s.status}
        </span>
      </div>
    `).join('');
}

socket.on('race_standings_update', (data) => {
  if (data && data.standings) {
    renderMultiplayerStandings(data.standings);
  }
});

socket.on('player_payout', (data) => {
  userCoins = data.total_coins;
  if (typeof data.lifetime_earnings === 'number') {
    userLifetimeEarnings = data.lifetime_earnings;
  } else {
    userLifetimeEarnings += Number(data.payout || 0);
  }
  updateHUDCoins();
  document.getElementById('victory-final-time').innerText = formatTime(data.time_ms);
  const modeSuffix = data.is_night_drive ? ' • Night Drive (1.5x)' : '';
  document.getElementById('victory-rank-display').innerText = `Multiplayer Rank #${data.rank} of ${data.total_players}${modeSuffix}`;
  document.getElementById('victory-coin-payout').innerText = `+${data.payout} Coins Earned!`;
  if (data.standings) {
    renderMultiplayerStandings(data.standings);
  }
});

socket.on('error_message', (data) => alert(data.detail));

window.addEventListener('load', () => {
  setupAudioSettingsControls();
  applyControlPosition();

  window.addEventListener('resize', () => {
    applyControlPosition();
  });

  const splashTip = document.getElementById('splash-tip-text');
  if (splashTip) {
    splashTip.innerText = GAME_TIPS[Math.floor(Math.random() * GAME_TIPS.length)];
  }

  setTimeout(() => {
    const splash = document.getElementById('splash-screen');
    if (splash) {
      splash.style.opacity = '0';
      setTimeout(() => {
        if (splash && splash.parentNode) splash.remove();
      }, 700);
    }

    const savedUser = safeStorageGet('tm_logged_username');
    const savedPass = safeStorageGet('tm_logged_password');
    if (savedUser && savedPass) {
      document.getElementById('auth-username').value = savedUser;
      document.getElementById('auth-password').value = savedPass;
      submitAuth(true);
    } else {
      openModal('modal-auth');
    }
  }, 2000);
});

function setupAudioSettingsControls() {
  const bgmToggle = document.getElementById('setting-bgm-toggle');
  const bgmVol = document.getElementById('setting-bgm-vol');
  const sfxToggle = document.getElementById('setting-sfx-toggle');
  const sfxVol = document.getElementById('setting-sfx-vol');

  if (bgmToggle) {
    bgmToggle.addEventListener('change', (e) => audioEngine.setBgmEnabled(e.target.checked));
  }
  if (bgmVol) {
    bgmVol.addEventListener('input', (e) => audioEngine.setBgmVolume(e.target.value));
  }
  if (sfxToggle) {
    sfxToggle.addEventListener('change', (e) => {
      audioEngine.setSfxEnabled(e.target.checked);
      if (e.target.checked) audioEngine.playBeep(261.63, 0.12);
    });
  }
  if (sfxVol) {
    sfxVol.addEventListener('input', (e) => audioEngine.setSfxVolume(e.target.value));
  }
}

function switchAuthTab(mode) {
  currentAuthMode = mode;
  const isSignup = mode === 'signup';
  isNewRegistration = isSignup;
  document.getElementById('tab-login').className = isSignup ? 'py-2 rounded-lg text-xs font-bold text-slate-400' : 'py-2 rounded-lg text-xs font-bold bg-blue-600 text-white';
  document.getElementById('tab-signup').className = isSignup ? 'py-2 rounded-lg text-xs font-bold bg-blue-600 text-white' : 'py-2 rounded-lg text-xs font-bold text-slate-400';
  document.getElementById('auth-btn-submit').innerText = isSignup ? 'SIGN UP & PLAY' : 'LOGIN';
  document.getElementById('auth-color-section').classList.toggle('hidden', !isSignup);
}

function submitAuth(isAuto = false) {
  const username = document.getElementById('auth-username').value.trim();
  const password = document.getElementById('auth-password').value;
  const color = document.getElementById('auth-color-picker').value || '#3b82f6';

  if (!username || !password) {
    if (!isAuto) alert("Please enter both username and password.");
    return;
  }

  fetch(`${backendUrl}/api/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ is_signup: currentAuthMode === 'signup', username, password, color })
  })
  .then(res => res.json().then(data => ({ status: res.status, body: data })))
  .then(response => {
    if (response.status === 200) {
      currentUser = response.body.username;
      userCoins = response.body.user_data.coins;
      userLifetimeEarnings = response.body.user_data.lifetime_earnings || 0;
      completedLevels = response.body.user_data.completed_levels || [];
      completedNightLevels = response.body.user_data.completed_night_levels || [];
      userStats = response.body.user_data.stats || {};
      car.color = response.body.user_data.color;
      userCustomization = {
        spoiler: 'gt',
        rimStyle: 'sport',
        headlightTint: '#fef08a',
        underglow: 'none',
        ...(response.body.user_data.customization || {})
      };
      applyCarCustomization();

      const colorPicker = document.getElementById('settings-color-picker');
      if (colorPicker && car.color) colorPicker.value = car.color;

      const localPos = loadControlPositionFromLocalStorage();
      if (localPos) {
        applyControlPosition(localPos);
      } else if (response.body.user_data.control_pos) {
        saveControlPositionToLocalStorage(response.body.user_data.control_pos);
        applyControlPosition(response.body.user_data.control_pos);
      }

      safeStorageSet('tm_logged_username', currentUser);
      safeStorageSet('tm_logged_password', password);

      applyCarStats();
      updateHUDCoins();

      if (Array.isArray(response.body.pending_rewards) && response.body.pending_rewards.length > 0) {
        const msg = response.body.pending_rewards
          .map(r => `${r.source} (Rank #${r.rank}): +${r.coins} Coins`)
          .join('\n');
        alert(`You received leaderboard rewards!\n${msg}`);
      }

      document.getElementById('menu-player-name').innerText = currentUser;
      closeModal('modal-auth');

      if (isNewRegistration && !isAuto) {
        isNewRegistration = false;
        openModal('modal-adjust-prompt');
      } else {
        openModal('modal-menu');
      }
    } else {
      if (!isAuto) alert(response.body.detail);
      safeStorageRemove('tm_logged_username');
      safeStorageRemove('tm_logged_password');
      openModal('modal-auth');
    }
  })
  .catch(() => {
    if (!isAuto) {
      alert("Unable to reach server. Please try again.");
    } else {
      openModal('modal-auth');
    }
  });
}

function applyCarStats() {
  if (userStats.topSpeed) car.maxSpeed = userStats.topSpeed.current;
  if (userStats.acceleration) car.accel = userStats.acceleration.current;
  if (userStats.brake) car.brake = userStats.brake.current;
  if (userStats.turning) car.turnSpeed = userStats.turning.current;
  if (userStats.friction) car.friction = userStats.friction.current;
}

function applyCarCustomization() {
  car.spoiler = userCustomization.spoiler || 'gt';
  car.rimStyle = userCustomization.rimStyle || 'sport';
  car.headlightTint = userCustomization.headlightTint || '#fef08a';
  car.underglow = userCustomization.underglow || 'none';
}

function syncCustomizationControls() {
  const spoilerEl = document.getElementById('mod-spoiler-select');
  const rimEl = document.getElementById('mod-rim-select');
  const tintEl = document.getElementById('mod-headlight-tint');
  const glowEl = document.getElementById('mod-underglow-select');
  const paintEl = document.getElementById('garage-color-picker');

  if (spoilerEl) spoilerEl.value = userCustomization.spoiler || 'gt';
  if (rimEl) rimEl.value = userCustomization.rimStyle || 'sport';
  if (tintEl) tintEl.value = userCustomization.headlightTint || '#fef08a';
  if (glowEl) glowEl.value = userCustomization.underglow || 'none';
  if (paintEl && car.color) paintEl.value = car.color;
}

function updateCarModification(field, value) {
  userCustomization = {
    ...userCustomization,
    [field]: value
  };
  applyCarCustomization();

  if (currentUser) {
    fetch(`${backendUrl}/api/settings/customization`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: currentUser,
        customization: { [field]: value }
      })
    })
    .then(res => res.json())
    .then(data => {
      if (data && data.customization) {
        userCustomization = { ...userCustomization, ...data.customization };
        applyCarCustomization();
      }
    })
    .catch(() => {});
  }
}

function updateHUDCoins() {
  const hudCoinsEl = document.getElementById('hud-coins-val');
  if (hudCoinsEl) hudCoinsEl.innerText = userCoins;
  const menuCoinsEl = document.getElementById('menu-coins-val');
  if (menuCoinsEl) menuCoinsEl.innerText = userCoins;
}

const STAT_NOTES = {
  topSpeed: "Increases max velocity. Higher = faster top speed, requires precise braking.",
  acceleration: "Increases velocity gain rate off the line.",
  brake: "Increases deceleration power when stopping before walls.",
  turning: "Increases steering sensitivity (step: 0.001, max: 0.5) for sharper corner cutting.",
  drift: "Adjusts tire traction grip around difficult maze corners.",
  reverse: "Increases backing up speed out of dead ends.",
  friction: "Decreases momentum drag when letting go of gas."
};

function renderGarageUI() {
  syncCustomizationControls();
  const container = document.getElementById('garage-stats-container');
  container.innerHTML = Object.keys(userStats).map(stat => {
    const s = userStats[stat];
    const note = STAT_NOTES[stat] || "";
    return `
      <div class="p-3 bg-slate-800 rounded-xl border border-slate-700 space-y-2">
        <div class="flex justify-between items-center">
          <div>
            <div class="font-bold text-xs uppercase text-slate-200">${stat}</div>
            <div class="text-[10px] text-slate-400">${note}</div>
          </div>
          <button onclick="upgradeStatCap('${stat}')" class="bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-2.5 py-1 rounded-lg text-xs whitespace-nowrap">
            + Tier (10c)
          </button>
        </div>
        <div>
          <div class="flex justify-between text-[10px] text-slate-400 mb-1">
            <span>Unlocked Cap: ${s.unlocked} (Max: ${s.max})</span>
            <span class="font-mono text-cyan-400 font-bold" id="val-${stat}">${s.current}</span>
          </div>
          <input type="range" min="${s.min}" max="${s.unlocked}" step="${s.step}" value="${s.current}"
            onchange="tuneCurrentStat('${stat}', this.value)" oninput="document.getElementById('val-${stat}').innerText = this.value" class="w-full">
        </div>
      </div>
    `;
  }).join('');
}

function upgradeStatCap(stat_name) {
  fetch(`${backendUrl}/api/garage/upgrade`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: currentUser, stat_name })
  })
  .then(res => res.json())
  .then(data => {
    if (data.status === 'success') {
      userCoins = data.coins;
      if (typeof data.lifetime_earnings === 'number') {
        userLifetimeEarnings = data.lifetime_earnings;
      }
      userStats = data.stats || {};
      applyCarStats();
      updateHUDCoins();
      renderGarageUI();
      audioEngine.playUpgradeSound();
    } else {
      alert(data.detail);
    }
  });
}

function tuneCurrentStat(stat_name, value) {
  fetch(`${backendUrl}/api/garage/tune`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: currentUser, stat_name, value })
  })
  .then(res => res.json())
  .then(data => {
    if (data.status === 'success') {
      userStats = data.stats || {};
      applyCarStats();
    }
  });
}

function skipControlAdjustment() {
  document.getElementById('modal-adjust-prompt').classList.add('hidden');
  applyControlPosition();
  openModal('modal-menu');
}

function startControlAdjustment() {
  hideAllModals();
  audioEngine.stopEngineSound();
  applyControlPosition();
  document.getElementById('edit-layout-banner').classList.remove('hidden');
}

document.getElementById('btn-save-controls').onclick = () => {
  document.getElementById('edit-layout-banner').classList.add('hidden');
  const fullPos = captureCurrentControlPositions();
  saveControlPositionToLocalStorage(fullPos);
  applyControlPosition(fullPos);

  const pos = { left: fullPos.left, bottom: fullPos.bottom };
  if (currentUser) {
    fetch(`${backendUrl}/api/settings/controls`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: currentUser, pos })
    });
  }

  openModal(gameActive ? 'modal-pause' : 'modal-menu');
};

document.getElementById('btn-reset-controls').onclick = () => {
  const leftW = document.getElementById('ctrl-buttons-wrapper');
  const rightW = document.getElementById('ctrl-pedals-wrapper');
  if (leftW) {
    leftW.style.left = '24px';
    leftW.style.bottom = '24px';
    leftW.style.top = 'auto';
  }
  if (rightW) {
    rightW.style.right = '24px';
    rightW.style.bottom = '20px';
    rightW.style.top = 'auto';
  }
  const defaultPos = { left: 24, bottom: 24, top: null, right: 24, rightBottom: 20, rightTop: null };
  saveControlPositionToLocalStorage(defaultPos);
  if (currentUser) {
    fetch(`${backendUrl}/api/settings/controls`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: currentUser, pos: { left: 24, bottom: 24 } })
    });
  }
};

function setMultiplayerMazeMode(isNight) {
  mpSelectedNightDrive = Boolean(isNight);
  const normalBtn = document.getElementById('mp-mode-normal-btn');
  const nightBtn = document.getElementById('mp-mode-night-btn');
  const descEl = document.getElementById('mp-mode-desc');

  if (normalBtn && nightBtn) {
    if (mpSelectedNightDrive) {
      normalBtn.className = 'py-2 rounded-lg text-xs font-bold text-slate-400 hover:text-white';
      nightBtn.className = 'py-2 rounded-lg text-xs font-bold bg-purple-600 text-white shadow';
    } else {
      normalBtn.className = 'py-2 rounded-lg text-xs font-bold bg-blue-600 text-white shadow';
      nightBtn.className = 'py-2 rounded-lg text-xs font-bold text-slate-400 hover:text-white';
    }
  }
  if (descEl) {
    descEl.innerText = mpSelectedNightDrive
      ? "Night Drive Dark Maze: Limited headlight visibility, minimap hidden, and 1.5x bonus payout!"
      : "Entry fee: 1 Coin (deducted upon race start). Doubled payout multipliers for every grid size!";
  }
}

function openMultiplayerSizeModal() {
  document.getElementById('modal-menu').classList.add('hidden');
  setMultiplayerMazeMode(false);
  openModal('modal-mp-size');
}

function joinMultiplayerWithGrid(gridSize, isNightDrive = mpSelectedNightDrive) {
  if (userCoins < 1) {
    alert("Insufficient coins! Multiplayer entry requires 1 coin.");
    return;
  }
  const nightFlag = Boolean(isNightDrive);
  mpSelectedNightDrive = nightFlag;
  document.getElementById('modal-mp-size').classList.add('hidden');
  openModal('modal-waiting-room');
  updateWaitingRoomModeBadge(nightFlag);
  document.getElementById('waiting-countdown-val').innerText = "10";
  document.getElementById('waiting-players-list').innerHTML = `<div>• ${currentUser || 'Driver'}</div>`;
  resetMultiplayerClientState();
  
  const payload = {
    username: currentUser,
    grid_size: gridSize,
    is_night_drive: nightFlag,
    color: car.color
  };

  if (socket.connected) {
    socket.emit('join_multiplayer', payload);
  } else {
    pendingJoinPayload = payload;
    socket.connect();
  }
}

function cancelMultiplayerQueue() {
  pendingJoinPayload = null;
  if (socket.connected) {
    socket.emit('leave_multiplayer', { room_id: window.currentRoomId });
  }
  resetMultiplayerClientState();
  document.getElementById('modal-waiting-room').classList.add('hidden');
  openModal('modal-menu');
}

function openDailyChallengeMenu() {
  document.getElementById('modal-menu').classList.add('hidden');
  openModal('modal-daily-menu');
}

function startDailyChallenge() {
  const d = new Date();
  const dateSeed = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  prepareAndStartLevel({ id: 9999, name: "Daily Challenge Arena", size: 50, seed: dateSeed, isDaily: true });
}

function openDailyLeaderboard() {
  document.getElementById('modal-daily-menu').classList.add('hidden');
  openLeaderboardsModal();
  document.getElementById('lb-level-select').value = "9999";
  fetchLeaderboard(9999);
}

function handleCampaignVictory(level_id, time_ms, is_daily = false, is_night_drive = false, grid_size = 25) {
  const mpStandingsBox = document.getElementById('victory-mp-standings');
  if (mpStandingsBox) mpStandingsBox.classList.add('hidden');

  fetch(`${backendUrl}/api/campaign/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: currentUser,
      level_id,
      time_ms,
      is_daily,
      is_night_drive,
      grid_size
    })
  })
  .then(res => res.json())
  .then(data => {
    if (data.status === 'success') {
      userCoins = data.total_coins;
      if (typeof data.lifetime_earnings === 'number') {
        userLifetimeEarnings = data.lifetime_earnings;
      }
      if (Array.isArray(data.completed_levels)) {
        completedLevels = data.completed_levels;
      }
      if (Array.isArray(data.completed_night_levels)) {
        completedNightLevels = data.completed_night_levels;
      }
      updateHUDCoins();
      document.getElementById('victory-coin-payout').innerText = is_daily
        ? "Daily Challenge Completed! (Top-100 Daily Rewards Paid Every Day)"
        : (data.first_time
            ? `+${data.earned_coins} Coins (First Clear!)`
            : "+0 Coins (Already Cleared)");
      document.getElementById('victory-rank-display').innerText = `Rank #${data.rank} | World Record: ${formatTime(data.world_record)}`;
    }
  });
}

function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove('hidden');
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('hidden');

  applyControlPosition();

  const anyModalOpen = Array.from(document.querySelectorAll('[id^="modal-"]'))
    .some(m => !m.classList.contains('hidden'));

  if (!anyModalOpen) {
    if (gameActive && isPaused) {
      openModal('modal-pause');
    } else if (!gameActive) {
      openModal(currentUser ? 'modal-menu' : 'modal-auth');
    }
  }
}

function openLevelsModal() {
  openModal('modal-levels');
  renderLevelSelector(CAMPAIGN_100_LEVELS, 'levels-container', false);
}

function openNightDriveLevelsModal() {
  openModal('modal-night-levels');
  renderLevelSelector(NIGHT_DRIVE_1300_LEVELS, 'night-levels-container', true);
}

function openGarageModal() {
  hideAllModals(['modal-pause']);
  audioEngine.stopEngineSound();
  openModal('modal-garage');
  renderGarageUI();
}

function openSettingsModal() {
  hideAllModals(['modal-pause']);
  audioEngine.stopEngineSound();
  openModal('modal-settings');
}

function openProfileModal() {
  const totalCleared = completedLevels.length + completedNightLevels.length;
  document.getElementById('profile-username').innerText = currentUser;
  document.getElementById('profile-coins').innerText = userCoins;
  document.getElementById('profile-cleared-count').innerText = `${totalCleared} / 2600`;
  document.getElementById('profile-total-wealth').innerText = userLifetimeEarnings;
  openModal('modal-profile');
}

function openLeaderboardsModal() {
  openModal('modal-leaderboards');
  const sel = document.getElementById('lb-level-select');
  sel.innerHTML = `<option value="richest">💰 Richest Players (Lifetime Earnings)</option>` +
    `<option value="9999">🌟 Daily Challenge Arena (Top 100 • Daily Payout)</option>` +
    CAMPAIGN_100_LEVELS.map(m => `<option value="${m.id}">${m.name} (${m.size}x${m.size} • Weekly Payout)</option>`).join('') +
    NIGHT_DRIVE_1300_LEVELS.map(m => `<option value="${10000 + m.id}">${m.name} (${m.size}x${m.size} • Weekly Payout)</option>`).join('');
  fetchLeaderboard("richest");
}

function openRewardTiersModal() {
  openModal('modal-reward-tiers');
}

function renderPinnedUserLeaderboardBanner(isRichest, currentUserInfo) {
  const banner = document.getElementById('lb-user-summary');
  if (!banner) return;
  if (!currentUser || !currentUserInfo) {
    banner.classList.add('hidden');
    banner.innerHTML = '';
    return;
  }

  banner.classList.remove('hidden');
  const rankLabel = currentUserInfo.rank
    ? `#${currentUserInfo.rank}${currentUserInfo.total_players ? ` of ${currentUserInfo.total_players}` : ''}`
    : 'Unranked';
  const badgeText = currentUserInfo.in_top_100
    ? 'TOP 100'
    : (currentUserInfo.rank ? 'OUTSIDE TOP 100' : 'NO RECORD');
  const badgeClass = currentUserInfo.in_top_100
    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
    : 'bg-amber-500/20 text-amber-300 border-amber-500/40';

  const scoreHtml = isRichest
    ? `<span class="font-mono text-emerald-400 font-bold"><i class="fa-solid fa-sack-dollar mr-1"></i>${currentUserInfo.lifetime_earnings ?? 0} Earned <span class="text-slate-400 text-[10px]">(${currentUserInfo.coins ?? 0} bal)</span></span>`
    : `<span class="font-mono text-cyan-300 font-bold">${currentUserInfo.timeMs !== null && currentUserInfo.timeMs !== undefined ? formatTime(currentUserInfo.timeMs) : 'No time yet'}</span>`;

  banner.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <span class="font-mono font-black text-sm text-cyan-300 shrink-0">${rankLabel}</span>
        <span class="font-bold text-xs text-white truncate">${currentUserInfo.driver}</span>
        <span class="text-[9px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${badgeClass}">${badgeText}</span>
      </div>
      <div class="shrink-0 text-xs">${scoreHtml}</div>
    </div>
  `;
}

function fetchLeaderboard(level_id) {
  const isRichest = level_id === "richest";
  const userQuery = currentUser ? `?username=${encodeURIComponent(currentUser)}` : '';
  const endpoint = isRichest
    ? `${backendUrl}/api/leaderboard/richest${userQuery}`
    : `${backendUrl}/api/leaderboard/level/${level_id}${userQuery}`;

  fetch(endpoint)
    .then(res => res.json())
    .then(payload => {
      const records = Array.isArray(payload) ? payload : (payload.entries || []);
      const currentUserInfo = Array.isArray(payload) ? null : payload.current_user;
      renderPinnedUserLeaderboardBanner(isRichest, currentUserInfo);

      const list = document.getElementById('lb-list-container');
      if (!Array.isArray(records) || records.length === 0) {
        list.innerHTML = '<div class="text-center text-slate-400 py-4 text-xs">No records yet (Top 100 shown).</div>';
        return;
      }

      if (isRichest) {
        list.innerHTML = records.slice(0, 100).map((r, i) => {
          const rankNum = r.rank || (i + 1);
          const isMe = Boolean(currentUser && r.driver === currentUser);
          const rowClass = isMe
            ? 'p-2.5 bg-cyan-950/60 border border-cyan-400 rounded-xl flex justify-between items-center text-xs shadow-sm'
            : 'p-2.5 bg-slate-800 rounded-xl flex justify-between items-center text-xs';
          const nameClass = isMe ? 'font-bold text-cyan-300' : (i === 0 ? 'font-bold text-amber-400' : 'font-bold text-slate-300');
          const youTag = isMe ? '<span class="ml-1.5 text-[9px] bg-cyan-500/20 text-cyan-200 border border-cyan-400/50 px-1.5 py-0.5 rounded uppercase">You</span>' : '';
          return `
            <div class="${rowClass}">
              <span class="${nameClass}">#${rankNum} ${r.driver}${youTag}</span>
              <span class="font-mono text-emerald-400 font-bold"><i class="fa-solid fa-sack-dollar mr-1"></i>${r.lifetime_earnings ?? 0} Earned <span class="text-slate-400 text-[10px]">(${r.coins ?? 0} bal)</span></span>
            </div>
          `;
        }).join('');
      } else {
        const bestByDriver = new Map();
        records.forEach(r => {
          const prev = bestByDriver.get(r.driver);
          if (!prev || Number(r.timeMs) < Number(prev.timeMs)) {
            bestByDriver.set(r.driver, r);
          }
        });
        const uniqueRecords = Array.from(bestByDriver.values())
          .sort((a, b) => Number(a.timeMs) - Number(b.timeMs))
          .slice(0, 100);

        list.innerHTML = uniqueRecords.map((r, i) => {
          const rankNum = r.rank || (i + 1);
          const isMe = Boolean(currentUser && r.driver === currentUser);
          const rowClass = isMe
            ? 'p-2.5 bg-cyan-950/60 border border-cyan-400 rounded-xl flex justify-between items-center text-xs shadow-sm'
            : 'p-2.5 bg-slate-800 rounded-xl flex justify-between items-center text-xs';
          const nameClass = isMe ? 'font-bold text-cyan-300' : (i === 0 ? 'font-bold text-amber-400' : 'font-bold text-slate-300');
          const youTag = isMe ? '<span class="ml-1.5 text-[9px] bg-cyan-500/20 text-cyan-200 border border-cyan-400/50 px-1.5 py-0.5 rounded uppercase">You</span>' : '';
          return `
            <div class="${rowClass}">
              <span class="${nameClass}">#${rankNum} ${r.driver}${youTag}</span>
              <span class="font-mono text-emerald-400 font-bold">${formatTime(r.timeMs)}</span>
            </div>
          `;
        }).join('');
      }
    });
}

function renderLevelSelector(levelsArray, containerId, isNight = false) {
  const container = document.getElementById(containerId);
  const clearedSet = isNight ? completedNightLevels : completedLevels;
  container.innerHTML = '';
  levelsArray.forEach(cfg => {
    const isUnlocked = cfg.id === 1 || clearedSet.includes(cfg.id - 1);
    const isCleared = clearedSet.includes(cfg.id);

    const card = document.createElement('div');
    card.className = `p-3 rounded-xl flex justify-between items-center ${isUnlocked ? 'bg-slate-800 cursor-pointer hover:bg-slate-700' : 'bg-slate-900 opacity-50 cursor-not-allowed'}`;
    card.innerHTML = `
      <div>
        <div class="flex items-center space-x-2">
          <span class="font-bold text-xs text-white">${cfg.name} (${cfg.size}x${cfg.size})</span>
          ${isCleared ? '<span class="text-[9px] bg-emerald-900 text-emerald-300 px-1.5 py-0.5 rounded">Cleared</span>' : ''}
        </div>
        <div class="text-[10px] text-slate-400 mt-0.5">Status: ${isUnlocked ? 'Unlocked' : 'Locked'}</div>
      </div>
      <button class="bg-blue-600 text-white p-2 rounded-lg text-xs" ${!isUnlocked ? 'disabled' : ''}>
        <i class="fa-solid ${isUnlocked ? 'fa-play' : 'fa-lock'}"></i>
      </button>
    `;

    if (isUnlocked) {
      card.onclick = () => prepareAndStartLevel(cfg);
    }
    container.appendChild(card);
  });
}

function updateCarColor(color) {
  car.color = color;
  const paintEl = document.getElementById('garage-color-picker');
  const settingsEl = document.getElementById('settings-color-picker');
  if (paintEl && paintEl.value !== color) paintEl.value = color;
  if (settingsEl && settingsEl.value !== color) settingsEl.value = color;

  if (currentUser) {
    fetch(`${backendUrl}/api/settings/color`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: currentUser, color })
    });
  }
}

function forfeitAndExitMultiplayer() {
  if (window.currentRoomId && socket.connected) {
    socket.emit('leave_multiplayer', { room_id: window.currentRoomId });
  }
  resetMultiplayerClientState();
  exitToMainMenu();
}

document.getElementById('btn-back-menu').onclick = () => {
  if (isMultiplayerMatch()) {
    const confirmLeave = confirm("Leaving a multiplayer race forfeits the match! You will receive 0 rewards and place last. Leave race?");
    if (!confirmLeave) return;
    forfeitAndExitMultiplayer();
    return;
  }
  exitToMainMenu();
};

document.getElementById('btn-pause-game').onclick = () => togglePause();
document.getElementById('btn-edit-controls-hud').onclick = () => startControlAdjustment();
document.getElementById('btn-full-map').onclick = () => openFullMapModal();
document.getElementById('btn-open-settings').onclick = () => openSettingsModal();

function togglePause() {
  if (!gameActive) return;
  isPaused = !isPaused;
  applyControlPosition();
  const pauseModal = document.getElementById('modal-pause');
  const titleEl = document.getElementById('pause-modal-title');
  const subtitleEl = document.getElementById('pause-modal-subtitle');
  const restartBtn = document.getElementById('btn-pause-restart');
  const menuBtn = document.getElementById('btn-pause-main-menu');

  if (isMultiplayerMatch()) {
    if (titleEl) titleEl.innerText = "MULTIPLAYER OPTIONS";
    if (subtitleEl) {
      subtitleEl.innerText = "Race timer stays live! Leaving forfeits rewards & places you last.";
      subtitleEl.classList.remove('hidden');
    }
    if (restartBtn) restartBtn.classList.add('hidden');
    if (menuBtn) menuBtn.innerText = "Forfeit & Main Menu";
    pauseModal.classList.toggle('hidden', !isPaused);
  } else {
    if (titleEl) titleEl.innerText = "GAME PAUSED";
    if (subtitleEl) subtitleEl.classList.add('hidden');
    if (restartBtn) restartBtn.classList.remove('hidden');
    if (menuBtn) menuBtn.innerText = "Main Menu";

    pauseModal.classList.toggle('hidden', !isPaused);
    if (isPaused) {
      pauseStartedAt = performance.now();
      audioEngine.stopEngineSound();
    } else {
      if (pauseStartedAt > 0) {
        pausedTimeTotal += performance.now() - pauseStartedAt;
        pauseStartedAt = 0;
      }
      lastFrameTime = performance.now();
      physicsAccumulator = 0;
      gameLoop();
    }
  }
}

function restartCurrentLevel() {
  if (isMultiplayerMatch()) return;
  hideAllModals();
  audioEngine.stopEngineSound();
  prepareAndStartLevel(currentMaze);
}

function returnToMenuFromPause() {
  if (isMultiplayerMatch()) {
    forfeitAndExitMultiplayer();
    return;
  }
  exitToMainMenu();
}

function returnToMenuFromVictory() {
  if (isMultiplayerMatch() && socket.connected) {
    socket.emit('leave_multiplayer', { room_id: window.currentRoomId });
  }
  resetMultiplayerClientState();
  exitToMainMenu();
}

function playNextLevel() {
  document.getElementById('modal-victory').classList.add('hidden');
  audioEngine.stopEngineSound();
  if (isMultiplayerMatch()) {
    resetMultiplayerClientState();
    document.getElementById('game-hud').classList.add('hidden');
    openMultiplayerSizeModal();
    return;
  }
  if (currentMaze && currentMaze.id < 1300) {
    const listArray = currentMaze.isNightDrive ? NIGHT_DRIVE_1300_LEVELS : CAMPAIGN_100_LEVELS;
    const nextCfg = listArray.find(m => m.id === currentMaze.id + 1);
    if (nextCfg) prepareAndStartLevel(nextCfg);
  }
}
