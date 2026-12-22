/* ==========================================================
   Royal Hold'em — UI Controller, Animations & FX
   ========================================================== */

(() => {
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];

  const SUIT_SYM = { s: '♠', h: '♥', d: '♦', c: '♣' };
  const isRedSuit = (s) => s === 'h' || s === 'd';

  let game = null;
  let showHints = true;
  let currentTheme = 'emerald';
  let lastRenderedBoardLen = 0;
  let lastHandNumber = 0;
  let lastSnapshot = null;
  let logEntries = [];
  let authMode = 'login';
  let currentUser = null;
  let unreadChat = 0;
  let lastRecordedShowdownHand = -1;
  let seatBubbleTimers = new Map();
  let lastWinnerOverlayTimer = null;
  let activeParticles = [];
  let particleRaf = null;
  let onlineRoom = null; // { code, playerId, timer, lastEventSeq, lastChatSeq }
  let joinInputVisible = false;
  let deferredInstallPrompt = null;

  const USERS_KEY = 'royal_holdem_users_v1';
  const SESSION_KEY = 'royal_holdem_session_v1';

  // ---------- Simple Local Account System ----------
  function loadUsers() {
    try {
      return JSON.parse(localStorage.getItem(USERS_KEY) || '{}') || {};
    } catch {
      return {};
    }
  }

  function saveUsers(users) {
    try {
      localStorage.setItem(USERS_KEY, JSON.stringify(users));
    } catch {}
  }

  function setAuthMsg(text, kind = '') {
    const el = $('#auth-msg');
    if (!el) return;
    el.textContent = text;
    el.className = `auth-msg ${kind}`;
  }

  function syncAuthUI() {
    const fields = $('#auth-fields');
    const logged = $('#auth-logged-in');
    const chip = $('#btn-account-chip');

    if (currentUser) {
      const users = loadUsers();
      const rec = users[currentUser] || { nickname: currentUser, totalNetBB: 0, handsPlayed: 0 };
      fields.classList.add('hidden');
      logged.classList.remove('hidden');
      $('#auth-user-badge').textContent = `已登录：${currentUser}`;
      $('#auth-user-stats').textContent = `历史盈亏 ${formatBB(rec.totalNetBB || 0, true)} · ${rec.handsPlayed || 0} 局`;
      if (!$('#input-nickname').value.trim() || $('#input-nickname').value === '尊享玩家') {
        $('#input-nickname').value = rec.nickname || currentUser;
      }
      chip.classList.remove('hidden');
      $('#account-name').textContent = currentUser;
      $('#account-avatar').textContent = currentUser.slice(0, 1).toUpperCase();
    } else {
      fields.classList.remove('hidden');
      logged.classList.add('hidden');
      chip.classList.add('hidden');
    }
  }

  function handleAuthSubmit() {
    const u = $('#auth-username').value.trim();
    const p = $('#auth-password').value;
    if (!u || u.length < 2) {
      setAuthMsg('用户名至少 2 个字符', 'err');
      return;
    }
    if (!p || p.length < 3) {
      setAuthMsg('密码至少 3 个字符', 'err');
      return;
    }

    const users = loadUsers();
    if (authMode === 'register') {
      if (users[u]) {
        setAuthMsg('该账号已存在，请直接登录', 'err');
        return;
      }
      users[u] = {
        password: p,
        nickname: u,
        totalNetBB: 0,
        handsPlayed: 0,
        createdAt: Date.now()
      };
      saveUsers(users);
      currentUser = u;
      localStorage.setItem(SESSION_KEY, u);
      $('#input-nickname').value = u;
      setAuthMsg('注册成功，已自动登录！', 'ok');
      syncAuthUI();
    } else {
      const rec = users[u];
      if (!rec) {
        setAuthMsg('账号不存在，请先切换注册', 'err');
        return;
      }
      if (rec.password !== p) {
        setAuthMsg('密码错误，请重试', 'err');
        return;
      }
      currentUser = u;
      localStorage.setItem(SESSION_KEY, u);
      $('#input-nickname').value = rec.nickname || u;
      setAuthMsg('登录成功！', 'ok');
      syncAuthUI();
    }
  }

  function logoutAccount() {
    currentUser = null;
    localStorage.removeItem(SESSION_KEY);
    $('#auth-password').value = '';
    setAuthMsg('已退出登录', '');
    syncAuthUI();
  }

  function recordAccountHandStats(snap) {
    if (!currentUser || !snap.summary) return;
    if (snap.handNumber === lastRecordedShowdownHand) return;
    lastRecordedShowdownHand = snap.handNumber;

    const hero = snap.players[0];
    if (!hero) return;
    const users = loadUsers();
    if (!users[currentUser]) return;
    users[currentUser].totalNetBB = +(hero.netBB || 0).toFixed(1);
    users[currentUser].handsPlayed = (users[currentUser].handsPlayed || 0) + 1;
    saveUsers(users);
    syncAuthUI();
  }

  // ---------- Chat & Seat Speech Bubbles ----------
  function appendChat(sender, text, kind = 'ai', seatIdx = -1) {
    const list = $('#chat-messages');
    if (list) {
      const item = document.createElement('div');
      item.className = `chat-msg ${kind}`;
      if (kind === 'system') {
        item.textContent = text;
      } else {
        item.innerHTML = `<span class="chat-sender">${escapeHtml(sender)}:</span>${escapeHtml(text)}`;
      }
      list.appendChild(item);
      list.scrollTop = list.scrollHeight;
    }

    if ($('#chat-panel').classList.contains('hidden') && kind !== 'system' && kind !== 'me') {
      unreadChat++;
      const badge = $('#chat-badge');
      badge.textContent = String(unreadChat > 99 ? '99+' : unreadChat);
      badge.classList.remove('hidden');
    }

    if (seatIdx >= 0 && lastSnapshot) {
      showSeatBubble(seatIdx, text);
    }
  }

  function showSeatBubble(seatIdx, text) {
    const pos = getSeatPos(seatIdx, lastSnapshot?.maxPlayers || 9);
    const seatEl = $(`.seat[data-pos="${pos}"]`);
    if (!seatEl) return;

    const old = seatEl.querySelector('.seat-chat-bubble');
    if (old) old.remove();

    const bubble = document.createElement('div');
    bubble.className = 'seat-chat-bubble';
    bubble.textContent = text;
    seatEl.appendChild(bubble);

    if (seatBubbleTimers.has(seatIdx)) clearTimeout(seatBubbleTimers.get(seatIdx));
    seatBubbleTimers.set(seatIdx, setTimeout(() => bubble.remove(), 3800));
  }

  function maybeAIChatReply(triggerText = '') {
    if (!lastSnapshot) return;
    const bots = lastSnapshot.players.filter(p => !p.isHero && !p.busted);
    if (bots.length === 0) return;
    const bot = bots[Math.floor(Math.random() * bots.length)];

    let replies = ['打得不错！', '这把有意思', '先看看再说', '稳住稳住', '牌局刚热身', '哈哈收到'];
    if (triggerText.includes('全下')) {
      replies = ['有点狠啊！', '我可得好好想想', '敢不敢跟一把？', '气势很足！'];
    } else if (triggerText.includes('运气')) {
      replies = ['实力也是运气的一部分哈哈', '下一把轮到你', '笑到最后才是赢家'];
    } else if (triggerText.includes('好牌')) {
      replies = ['谢谢，你也不错', '低调低调', '下把继续'];
    }

    const msg = replies[Math.floor(Math.random() * replies.length)];
    setTimeout(() => {
      appendChat(bot.name, msg, 'ai', bot.id);
    }, 650 + Math.random() * 900);
  }

  // ---------- Dramatic River Showdown Particle FX ----------
  function triggerShowdownFX(snap) {
    const isActualRiverShowdown = snap.board.length === 5 && (snap.summary?.winningCardKeys?.length || 0) > 0;
    const winners = snap.summary?.winners || [];
    const heroWon = winners.some(w => w.isHero);

    // Golden screen flash & sweeping banner on river showdown
    if (isActualRiverShowdown) {
      const flash = $('#showdown-flash');
      flash.classList.remove('hidden');
      flash.style.animation = 'none';
      void flash.offsetWidth;
      flash.style.animation = '';
      setTimeout(() => flash.classList.add('hidden'), 950);

      const banner = $('#showdown-banner');
      const handTitle = winners[0]?.handName || '终极摊牌';
      $('#showdown-banner-title').textContent = heroWon ? `胜利 · ${handTitle}` : handTitle;
      banner.classList.remove('hidden');
      banner.style.animation = 'none';
      void banner.offsetWidth;
      banner.style.animation = '';
      setTimeout(() => banner.classList.add('hidden'), 1650);
    }

    // Launch golden confetti & sparks from center
    const canvas = $('#showdown-canvas');
    if (!canvas) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const count = isActualRiverShowdown ? (heroWon ? 110 : 75) : (heroWon ? 55 : 25);
    const colors = heroWon
      ? ['#ffe99c', '#f2c94c', '#ffffff', '#5ce0a0', '#ffb84d']
      : ['#f2c94c', '#d9b45b', '#ffffff', '#94c5ff'];

    const cx = canvas.width / 2;
    const cy = canvas.height * 0.44;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 3 + Math.random() * (isActualRiverShowdown ? 9 : 6);
      activeParticles.push({
        x: cx + (Math.random() - 0.5) * 140,
        y: cy + (Math.random() - 0.5) * 40,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 3.5,
        size: 4 + Math.random() * 5,
        color: colors[Math.floor(Math.random() * colors.length)],
        life: 1,
        decay: 0.01 + Math.random() * 0.012,
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 0.25
      });
    }

    if (!particleRaf) {
      const ctx = canvas.getContext('2d');
      const step = () => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        activeParticles = activeParticles.filter(p => p.life > 0);
        for (const p of activeParticles) {
          p.x += p.vx;
          p.y += p.vy;
          p.vy += 0.18;
          p.vx *= 0.99;
          p.rot += p.vrot;
          p.life -= p.decay;

          ctx.save();
          ctx.globalAlpha = Math.max(0, p.life);
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
          ctx.restore();
        }
        if (activeParticles.length > 0) {
          particleRaf = requestAnimationFrame(step);
        } else {
          particleRaf = null;
          ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
      };
      particleRaf = requestAnimationFrame(step);
    }
  }

  // ---------- Card Rendering ----------
  function createCardElement(card, opts = {}) {
    const { faceUp = false, size = '', dealing = false, winning = false, dimmed = false } = opts;
    const el = document.createElement('div');
    el.className = 'poker-card';
    if (size) el.classList.add(`size-${size}`);
    if (dealing) el.classList.add('dealing');
    if (winning) el.classList.add('winning-card');
    if (dimmed) el.classList.add('dimmed');

    const back = document.createElement('div');
    back.className = 'card-face card-back';
    back.innerHTML = `<div class="card-back-inner"><span class="card-back-emblem">♛</span></div>`;

    const front = document.createElement('div');
    front.className = 'card-face card-front';
    if (card) {
      if (isRedSuit(card.s)) front.classList.add('suit-red');
      const rankStr = HandEvaluator.formatRank(card.r);
      const suitStr = SUIT_SYM[card.s];
      const isCourt = card.r >= 11 && card.r <= 13;
      front.innerHTML = `
        <div class="card-corner">
          <span class="card-rank">${rankStr}</span>
          <span class="card-suit-sm">${suitStr}</span>
        </div>
        <div class="card-center-pip ${isCourt ? 'court' : ''}">${isCourt ? rankStr : suitStr}</div>
        <div class="card-corner card-corner-bottom">
          <span class="card-rank">${rankStr}</span>
          <span class="card-suit-sm">${suitStr}</span>
        </div>
      `;
    }

    el.appendChild(back);
    el.appendChild(front);

    if (faceUp) {
      el.classList.add('is-flipped');
    }
    return el;
  }

  function chipColorClass(amount) {
    if (amount >= 1000) return 'c-black';
    if (amount >= 500) return 'c-purple';
    if (amount >= 200) return 'c-green';
    if (amount >= 100) return 'c-blue';
    if (amount >= 25) return 'c-red';
    return 'c-white';
  }

  function formatMoney(n) {
    return `$${Math.max(0, Math.round(n)).toLocaleString()}`;
  }

  // Mathematical uniform ellipse placement for ANY player count 2..9
  // Guarantees zero overlap and perfect left-right symmetry.
  function isPortraitMobile() {
    return window.matchMedia('(max-width: 780px) and (orientation: portrait)').matches;
  }

  function getSeatCoords(idx, count) {
    const n = Math.max(2, Math.min(9, count || 2));
    // Angle starts at bottom center (90 deg = PI/2) and moves clockwise evenly
    const angle = (Math.PI / 2) + (idx * 2 * Math.PI) / n;
    const portrait = isPortraitMobile();
    const cx = 50;
    const cy = portrait ? 49 : 50;
    const rx = portrait ? 38.5 : 41;
    const ry = portrait ? 40.5 : 41;

    const x = cx + rx * Math.cos(angle);
    const y = cy + ry * Math.sin(angle);

    // Place bet chips along inner felt ring toward center (never covering cards or board)
    const bx = portrait ? (cx + 22 * Math.cos(angle)) : (cx + 26 * Math.cos(angle));
    const by = portrait ? (cy + 23.5 * Math.sin(angle)) : (cy + 24.5 * Math.sin(angle));

    return { x, y, bx, by, angle };
  }

  function renderChipStackHtml(amount) {
    const cls = chipColorClass(amount);
    const layers = amount >= 1000 ? 3 : (amount >= 100 ? 2 : 1);
    let discs = '';
    for (let i = 0; i < layers; i++) {
      discs += `<span class="chip-disc ${cls}" style="transform:translateY(${-i * 3}px)"></span>`;
    }
    return `<span class="chip-stack">${discs}</span><span class="chip-bet-amt">${formatMoney(amount)}</span>`;
  }

  // Keep SEAT_MAPS fallback helper for chat bubbles / flying chips
  function getSeatPos(idx, count) {
    return idx;
  }

  function formatBB(bb, withSign = false) {
    const n = Number(bb) || 0;
    const absStr = Math.abs(n).toFixed(1);
    if (!withSign) return `${n.toFixed(1)} BB`;
    if (n > 0) return `+${absStr} BB`;
    if (n < 0) return `-${absStr} BB`;
    return `0.0 BB`;
  }

  function bbColorClass(bb) {
    if (bb > 0.01) return 'bb-pos';
    if (bb < -0.01) return 'bb-neg';
    return 'bb-even';
  }

  // ---------- Flying Chip Animation ----------
  function spawnFlyingChip(seatIdx) {
    const fxLayer = $('#fx-layer');
    const count = lastSnapshot?.maxPlayers || 9;
    const pos = getSeatPos(seatIdx, count);
    const seatEl = $(`.seat[data-pos="${pos}"]`);
    if (!fxLayer || !seatEl) return;

    const feltRect = fxLayer.getBoundingClientRect();
    const seatRect = seatEl.getBoundingClientRect();
    const startX = seatRect.left + seatRect.width / 2 - feltRect.left;
    const startY = seatRect.top + seatRect.height / 2 - feltRect.top;
    const endX = feltRect.width / 2;
    const endY = feltRect.height * 0.34;

    for (let i = 0; i < 2; i++) {
      const chip = document.createElement('div');
      chip.className = 'flying-chip';
      chip.style.left = `${startX - 9}px`;
      chip.style.top = `${startY - 9}px`;
      fxLayer.appendChild(chip);

      requestAnimationFrame(() => {
        const dx = endX - startX + (Math.random() - 0.5) * 26;
        const dy = endY - startY + (Math.random() - 0.5) * 14;
        chip.style.transform = `translate(${dx}px, ${dy}px) scale(0.8)`;
        chip.style.opacity = '0';
      });

      setTimeout(() => chip.remove(), 600);
    }
  }

  // ---------- Online Room API Helpers ----------
  async function apiPost(url, payload = {}) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '请求失败');
    return data;
  }

  function showLobbyError(msg) {
    const el = $('#lobby-error');
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  function stopOnlinePolling() {
    if (onlineRoom?.timer) {
      clearInterval(onlineRoom.timer);
      onlineRoom.timer = null;
    }
    onlineRoom = null;
    $('#hud-room-pill').classList.add('hidden');
  }

  function applyOnlineState(snap) {
    if (!onlineRoom) return;
    // Trigger sound/chip FX on new server events
    if (snap.lastEvent && snap.lastEvent.seq > onlineRoom.lastEventSeq) {
      onlineRoom.lastEventSeq = snap.lastEvent.seq;
      handleEffect(snap.lastEvent);
    }
    // Sync new chat messages & speech bubbles
    if (Array.isArray(snap.chat)) {
      snap.chat.forEach(m => {
        if (m.seq > onlineRoom.lastChatSeq) {
          onlineRoom.lastChatSeq = m.seq;
          const isMe = m.seat === 0 && m.kind !== 'system';
          appendChat(m.sender, m.text, m.kind === 'system' ? 'system' : (isMe ? 'me' : 'ai'), m.seat);
        }
      });
    }
    // Sync log list
    if (Array.isArray(snap.log)) {
      const list = $('#action-log-list');
      if (list) {
        list.innerHTML = snap.log.length > 0
          ? snap.log.map(e => `<div class="log-entry ${e.type || ''}">${escapeHtml(e.text)}</div>`).join('')
          : `<div class="log-empty">暂无对局记录</div>`;
      }
    }
    handleUpdate(snap);
  }

  function enterOnlineRoom(roomCode, playerId, initialState) {
    stopOnlinePolling();
    game = null;
    onlineRoom = {
      code: roomCode,
      playerId,
      lastEventSeq: initialState.lastEvent?.seq || 0,
      lastChatSeq: 0,
      timer: null
    };
    $('#hud-room-code').textContent = roomCode;
    $('#hud-room-pill').classList.remove('hidden');
    $('#chat-messages').innerHTML = '';
    $('#lobby-modal').classList.add('hidden');
    document.body.classList.add('is-playing');
    showLobbyError('');
    applyOnlineState(initialState);

    onlineRoom.timer = setInterval(async () => {
      if (!onlineRoom) return;
      try {
        const res = await fetch(`/api/rooms/${onlineRoom.code}/state?playerId=${encodeURIComponent(onlineRoom.playerId)}`, { cache: 'no-store' });
        if (!res.ok) return;
        const state = await res.json();
        applyOnlineState(state);
      } catch {}
    }, 450);
  }

  async function doPlayerAction(action, amount = 0) {
    if (onlineRoom) {
      try {
        const data = await apiPost(`/api/rooms/${onlineRoom.code}/action`, {
          playerId: onlineRoom.playerId,
          action,
          amount
        });
        if (data.state) applyOnlineState(data.state);
      } catch (e) {
        appendChat('系统', e.message, 'system', -1);
      }
    } else if (game) {
      game.performAction(0, action, amount);
    }
  }

  async function doStartHand() {
    if (onlineRoom) {
      try {
        const data = await apiPost(`/api/rooms/${onlineRoom.code}/start`, {
          playerId: onlineRoom.playerId
        });
        if (data.state) applyOnlineState(data.state);
      } catch (e) {
        appendChat('系统', e.message, 'system', -1);
      }
    } else if (game) {
      game.startHand();
    }
  }

  // ---------- Render Seats ----------
  function renderSeats(snap) {
    const layer = $('#seats-layer');
    layer.innerHTML = '';
    layer.dataset.seats = String(snap.players.length);

    const isNewHand = snap.handNumber !== lastHandNumber;
    const winKeys = new Set(snap.summary?.winningCardKeys || []);
    const hasShowdownCards = snap.phase === 'showdown' && winKeys.size > 0;
    const seatCount = snap.players.length;
    const isDense = seatCount >= 7;

    snap.players.forEach((p, idx) => {
      const seat = document.createElement('div');
      seat.className = 'seat';
      seat.dataset.pos = String(idx);
      const coords = getSeatCoords(idx, seatCount);
      seat.style.left = `${coords.x.toFixed(2)}%`;
      seat.style.top = `${coords.y.toFixed(2)}%`;
      if (p.isHero) seat.classList.add('is-hero');
      if (p.spectating) seat.classList.add('is-spectating');
      if (p.folded && !p.spectating) seat.classList.add('is-folded');
      if (p.busted) seat.classList.add('is-busted');
      if (snap.currentPlayerIndex === idx) seat.classList.add('is-active');
      if (p.isWinner) seat.classList.add('is-winner');

      // Showdown hand name pill above opponent cards
      if (!p.isHero && (snap.phase === 'showdown' || snap.revealAll) && p.handResult && !p.folded) {
        const hl = document.createElement('div');
        hl.className = 'seat-hand-label';
        hl.textContent = p.handResult.detail;
        seat.appendChild(hl);
      }

      // Hole cards
      if (p.cards && p.cards.length === 2 && !p.busted) {
        const cardsWrap = document.createElement('div');
        cardsWrap.className = 'seat-cards';
        const showFace = p.isHero || ((snap.revealAll || snap.phase === 'showdown') && !p.folded);

        p.cards.forEach((card, cIdx) => {
          const key = HandEvaluator.cardKey(card);
          const isWinning = hasShowdownCards && p.isWinner && winKeys.has(key);
          const isDimmed = hasShowdownCards && !p.folded && !isWinning && p.isWinner;
          const cardEl = createCardElement(card, {
            faceUp: showFace,
            size: p.isHero ? (isDense ? '' : 'lg') : 'sm',
            dealing: isNewHand,
            winning: isWinning,
            dimmed: isDimmed
          });
          if (isNewHand) {
            cardEl.style.animationDelay = `${(idx * 2 + cIdx) * 45}ms`;
          }
          cardsWrap.appendChild(cardEl);
        });
        seat.appendChild(cardsWrap);
      }

      // Player pill card (clickable to inspect player's Win Rate & 3-Bet%)
      const card = document.createElement('div');
      card.className = 'seat-card';
      card.title = '点击查看该玩家胜率与 3-Bet 频率';
      card.addEventListener('click', () => openPlayerStats(p));

      const avatar = document.createElement('div');
      avatar.className = 'seat-avatar';
      avatar.style.background = p.color;
      avatar.textContent = p.avatar;

      const info = document.createElement('div');
      info.className = 'seat-info';
      const pnlClass = bbColorClass(p.netBB);
      info.innerHTML = `
        <div class="seat-name-row">
          <span class="seat-name">${escapeHtml(p.name)}</span>
          ${!p.isHero ? `<span class="seat-style-tag">${p.styleName}</span>` : ''}
          <span class="seat-bb-pnl ${pnlClass}" title="累计盈亏">${formatBB(p.netBB, true)}</span>
        </div>
        <div class="seat-chips-row">
          <span class="seat-chips">${p.busted ? '已出局' : formatMoney(p.chips)}</span>
          ${!p.busted ? `<span class="seat-stack-bb">(${p.stackBB.toFixed(0)}BB)</span>` : ''}
        </div>
      `;

      // Position badges (D / SB / BB)
      const badges = document.createElement('div');
      badges.className = 'pos-badges';
      if (snap.phase !== 'idle' && !p.busted) {
        if (idx === snap.dealerIndex) {
          badges.innerHTML += `<span class="pos-badge badge-d" title="庄家位">D</span>`;
        }
        if (idx === snap.sbIndex) {
          badges.innerHTML += `<span class="pos-badge badge-sb" title="小盲">SB</span>`;
        }
        if (idx === snap.bbIndex) {
          badges.innerHTML += `<span class="pos-badge badge-bb" title="大盲">BB</span>`;
        }
      }

      card.appendChild(avatar);
      card.appendChild(info);
      card.appendChild(badges);

      // Action badge
      if (p.lastAction) {
        const tag = document.createElement('div');
        tag.className = `seat-action-badge act-tag-${p.lastActionType || 'call'}`;
        tag.textContent = p.lastAction;
        card.appendChild(tag);
      }

      seat.appendChild(card);
      layer.appendChild(seat);

      // Render bet chips directly on the table felt along inner ring (clear of ALL cards!)
      if (p.roundBet > 0 && snap.phase !== 'showdown') {
        const bet = document.createElement('div');
        bet.className = 'seat-bet-on-felt';
        bet.style.left = `${coords.bx.toFixed(2)}%`;
        bet.style.top = `${coords.by.toFixed(2)}%`;
        bet.innerHTML = renderChipStackHtml(p.roundBet);
        layer.appendChild(bet);
      }
    });
  }

  // ---------- Render Community Cards (ALWAYS face-up immediately) ----------
  function renderBoard(snap) {
    const slots = $$('#community-cards .card-slot');
    const winKeys = new Set(snap.summary?.winningCardKeys || []);
    const hasShowdownHighlight = snap.phase === 'showdown' && winKeys.size > 0;

    slots.forEach((slot, i) => {
      const card = snap.board[i];
      if (!card) {
        slot.innerHTML = '';
        return;
      }

      const key = HandEvaluator.cardKey(card);
      const isWinning = hasShowdownHighlight && winKeys.has(key);
      const isDimmed = hasShowdownHighlight && !isWinning;
      const isNewCard = i >= lastRenderedBoardLen;

      if (isNewCard || !slot.querySelector('.poker-card')) {
        slot.innerHTML = '';
        const cardEl = createCardElement(card, {
          faceUp: true,
          dealing: isNewCard,
          winning: isWinning,
          dimmed: isDimmed
        });
        if (isNewCard) {
          cardEl.style.animationDelay = `${(i - lastRenderedBoardLen) * 90}ms`;
        }
        slot.appendChild(cardEl);
      } else {
        const existing = slot.querySelector('.poker-card');
        existing.classList.add('is-flipped');
        existing.classList.toggle('winning-card', isWinning);
        existing.classList.toggle('dimmed', isDimmed);
      }
    });

    lastRenderedBoardLen = snap.board.length;
  }

  // ---------- Clickable Player Stats Modal ----------
  function openPlayerStats(p) {
    if (!p) return;
    const st = p.stats || {
      handsPlayed: 0, handsWon: 0, winRate: 0,
      vpipPct: 0, pfrPct: 0, threeBetCount: 0, threeBetOpp: 0, threeBetPct: 0
    };
    const avatarEl = $('#stats-avatar');
    avatarEl.textContent = p.avatar || '?';
    avatarEl.style.background = p.color || 'linear-gradient(145deg,#2d3e52,#17212c)';
    $('#stats-name').textContent = p.name;
    $('#stats-style').textContent = p.isHero ? '你' : (p.styleName || '好友');
    $('#stats-stack').textContent = p.busted ? '已出局 (0 BB)' : `${formatMoney(p.chips)} (${(p.stackBB ?? 0).toFixed(1)} BB)`;

    const pnlEl = $('#stats-pnl');
    pnlEl.textContent = `累计盈亏 ${formatBB(p.netBB ?? 0, true)}`;
    pnlEl.className = `stats-sub ${bbColorClass(p.netBB ?? 0)}`;

    $('#stats-winrate').textContent = `${st.winRate.toFixed(1)}%`;
    $('#bar-winrate').style.width = `${Math.min(100, st.winRate)}%`;

    $('#stats-3bet').textContent = st.threeBetOpp > 0 ? `${st.threeBetPct.toFixed(1)}% (${st.threeBetCount}/${st.threeBetOpp})` : '0.0%';
    $('#bar-3bet').style.width = `${Math.min(100, st.threeBetPct)}%`;

    $('#stats-vpip').textContent = `${st.vpipPct.toFixed(1)}%`;
    $('#bar-vpip').style.width = `${Math.min(100, st.vpipPct)}%`;

    $('#stats-pfr').textContent = `${st.pfrPct.toFixed(1)}%`;
    $('#bar-pfr').style.width = `${Math.min(100, st.pfrPct)}%`;

    $('#stats-hands').textContent = String(st.handsPlayed);
    $('#stats-wins').textContent = String(st.handsWon);
    $('#stats-3bet-cnt').textContent = String(st.threeBetCount);

    $('#player-stats-modal').classList.remove('hidden');
  }

  // ---------- Render Pot ----------
  function renderPot(snap) {
    $('#total-pot').textContent = formatMoney(snap.pot);
    const sideContainer = $('#side-pots');
    sideContainer.innerHTML = '';
    if (snap.pots && snap.pots.length > 1) {
      snap.pots.forEach(p => {
        const tag = document.createElement('span');
        tag.className = 'side-pot-tag';
        tag.textContent = `${p.name} ${formatMoney(p.amount)}`;
        sideContainer.appendChild(tag);
      });
    }
  }

  // ---------- Render Controls ----------
  function renderControls(snap) {
    const dock = $('#action-dock');
    const waitBar = $('#waiting-bar');
    const waitText = $('#waiting-text');
    const rebuyBtn = $('#btn-rebuy');
    const foldBtn = $('#btn-fold');
    const callBtn = $('#btn-call');
    const raiseBtn = $('#btn-raise');
    const slider = $('#raise-slider');
    const input = $('#raise-input');
    const minLbl = $('#raise-min-label');
    const maxLbl = $('#raise-max-label');

    const addBotBtn = $('#btn-room-add-bot');
    const roomStartBtn = $('#btn-room-start');
    addBotBtn.classList.add('hidden');
    roomStartBtn.classList.add('hidden');

    if (snap.heroBusted && snap.phase === 'idle') {
      dock.classList.add('disabled');
      foldBtn.disabled = callBtn.disabled = raiseBtn.disabled = true;
      waitBar.classList.remove('hidden');
      waitText.textContent = '你的筹码已清空';
      rebuyBtn.textContent = `立即补码 (至100BB · ${formatMoney(snap.bigBlind * 100)})`;
      rebuyBtn.classList.remove('hidden');
      return;
    }

    if (snap.isOnline && snap.phase === 'idle') {
      dock.classList.add('disabled');
      foldBtn.disabled = callBtn.disabled = raiseBtn.disabled = true;
      rebuyBtn.classList.add('hidden');
      waitBar.classList.remove('hidden');
      waitText.textContent = `房间 ${snap.roomCode}（${snap.players.length}/${snap.maxPlayers} 人）`;
      if (snap.isHost) {
        if (snap.players.length < snap.maxPlayers) addBotBtn.classList.remove('hidden');
        if (snap.players.length >= 2) roomStartBtn.classList.remove('hidden');
      } else {
        waitText.textContent += ' · 等待房主开局…';
      }
      return;
    }

    rebuyBtn.classList.add('hidden');
    const ctrl = snap.heroControls;

    if (!ctrl) {
      dock.classList.add('disabled');
      foldBtn.disabled = callBtn.disabled = raiseBtn.disabled = true;
      if (snap.phase !== 'idle' && snap.phase !== 'showdown') {
        const activeP = snap.players[snap.currentPlayerIndex];
        waitText.textContent = activeP ? `等待 ${activeP.name} 行动…` : '发牌中…';
        waitBar.classList.remove('hidden');
      } else {
        waitBar.classList.add('hidden');
      }
      return;
    }

    waitBar.classList.add('hidden');
    dock.classList.remove('disabled');
    foldBtn.disabled = false;
    callBtn.disabled = false;

    if (ctrl.canCheck) {
      $('#btn-call-label').textContent = '过牌';
      $('#btn-call-sub').innerHTML = `CHECK <kbd>C</kbd>`;
    } else {
      const hero = snap.players[0];
      const actualCall = Math.min(ctrl.toCall, hero.chips);
      $('#btn-call-label').textContent = actualCall >= hero.chips ? `全下跟注` : `跟注 ${formatMoney(actualCall)}`;
      $('#btn-call-sub').innerHTML = `CALL <kbd>C</kbd>`;
    }

    if (ctrl.canRaise) {
      raiseBtn.disabled = false;
      slider.disabled = false;
      input.disabled = false;
      const step = Math.max(10, Math.floor(snap.bigBlind / 2));
      slider.min = String(ctrl.minRaiseTo);
      slider.max = String(ctrl.maxRaiseTo);
      slider.step = String(step);
      slider.value = String(ctrl.minRaiseTo);
      input.min = String(ctrl.minRaiseTo);
      input.max = String(ctrl.maxRaiseTo);
      input.step = String(step);
      input.value = String(ctrl.minRaiseTo);
      minLbl.textContent = formatMoney(ctrl.minRaiseTo);
      maxLbl.textContent = formatMoney(ctrl.maxRaiseTo);
      syncRaiseButtonText(ctrl.minRaiseTo, ctrl.maxRaiseTo);
    } else {
      raiseBtn.disabled = true;
      slider.disabled = true;
      input.disabled = true;
      $('#btn-raise-label').textContent = '加注';
      $('#btn-raise-sub').innerHTML = `不可加注`;
    }
  }

  function syncRaiseButtonText(val, maxVal) {
    const isAllIn = val >= maxVal;
    $('#btn-raise-label').textContent = isAllIn ? '全下' : '加注';
    $('#btn-raise-sub').innerHTML = `${formatMoney(val)} <kbd>R</kbd>`;
  }

  // ---------- Render Hero Live Hand Hint ----------
  function renderHeroHint(snap) {
    const badge = $('#hero-hand-badge');
    const hero = snap.players[0];
    if (!showHints || !hero || hero.cards.length < 2 || hero.folded || snap.phase === 'idle') {
      badge.classList.add('hidden');
      return;
    }
    const text = HandEvaluator.describeLiveHand(hero.cards, snap.board);
    $('#hero-hand-text').textContent = text;
    badge.classList.remove('hidden');
  }

  // ---------- Render Winner Overlay ----------
  function renderWinnerOverlay(snap) {
    const overlay = $('#winner-overlay');
    if (lastWinnerOverlayTimer) {
      clearTimeout(lastWinnerOverlayTimer);
      lastWinnerOverlayTimer = null;
    }

    if (snap.phase !== 'showdown' || !snap.summary) {
      overlay.classList.add('hidden');
      return;
    }

    const winners = snap.summary.winners;
    const heroWin = winners.find(w => w.isHero);

    if (winners.length === 1) {
      const w = winners[0];
      $('#winner-title').textContent = w.isHero ? '恭喜！你赢得了底池' : `${w.name} 赢得了底池`;
      $('#winner-hand').textContent = w.handName;
      $('#winner-amount').textContent = `+${formatMoney(w.amount)} (+${(w.amountBB ?? 0).toFixed(1)} BB)`;
    } else {
      $('#winner-title').textContent = `平分底池（${winners.map(w => w.name).join('、')}）`;
      $('#winner-hand').textContent = winners[0].handName;
      $('#winner-amount').textContent = heroWin
        ? `+${formatMoney(heroWin.amount)} (+${(heroWin.amountBB ?? 0).toFixed(1)} BB)`
        : `${formatMoney(snap.summary.totalPot)} (${(snap.summary.totalPot / snap.bigBlind).toFixed(1)} BB)`;
    }

    const isRiverShowdown = snap.board.length === 5 && (snap.summary?.winningCardKeys?.length || 0) > 0;
    if (isRiverShowdown) {
      overlay.classList.add('hidden');
      triggerShowdownFX(snap);
      lastWinnerOverlayTimer = setTimeout(() => {
        if (lastSnapshot?.phase === 'showdown') overlay.classList.remove('hidden');
      }, 950);
    } else {
      triggerShowdownFX(snap);
      overlay.classList.remove('hidden');
    }

    recordAccountHandStats(snap);
  }

  // ---------- Main Update Hook ----------
  function handleUpdate(snap) {
    lastSnapshot = snap;
    if (snap.handNumber !== lastHandNumber) {
      lastRenderedBoardLen = 0;
    }

    $('#hud-hand-num').textContent = `#${snap.handNumber || 1}`;
    $('#hud-blinds').textContent = `${formatMoney(snap.smallBlind)} / ${formatMoney(snap.bigBlind)}`;
    $('#hud-phase').textContent = snap.phaseLabel;
    $('#watermark-sub').textContent = `NO LIMIT TEXAS HOLD'EM · ${snap.maxPlayers}-MAX`;

    // Hero live BB profit/loss in top HUD & bottom footer strip
    const hero = snap.players[0];
    const heroBbEl = $('#hud-hero-bb');
    if (hero && heroBbEl) {
      heroBbEl.textContent = formatBB(hero.netBB, true);
      heroBbEl.classList.remove('bb-pos', 'bb-neg', 'bb-even');
      heroBbEl.classList.add(bbColorClass(hero.netBB));
    }
    const footerChipsEl = $('#footer-hero-chips');
    const footerBbEl = $('#footer-hero-bb');
    if (hero && footerChipsEl) {
      footerChipsEl.textContent = hero.busted ? '0 · 0BB' : `${formatMoney(hero.chips)} · ${(hero.stackBB ?? 0).toFixed(0)}BB`;
    }
    if (hero && footerBbEl) {
      footerBbEl.textContent = formatBB(hero.netBB, true);
      footerBbEl.classList.remove('bb-pos', 'bb-neg', 'bb-even');
      footerBbEl.classList.add(bbColorClass(hero.netBB));
    }

    renderPot(snap);
    renderBoard(snap);
    renderSeats(snap);
    renderHeroHint(snap);
    renderControls(snap);
    renderWinnerOverlay(snap);

    lastHandNumber = snap.handNumber;
  }

  function handleLog(text, type = '') {
    logEntries.unshift({ text, type });
    if (logEntries.length > 80) logEntries.pop();

    const list = $('#action-log-list');
    if (!list) return;
    list.innerHTML = logEntries
      .map(e => `<div class="log-entry ${e.type}">${escapeHtml(e.text)}</div>`)
      .join('');
  }

  function handleEffect(ev) {
    switch (ev.type) {
      case 'deal':
        PokerAudio.deal();
        break;
      case 'flip':
        PokerAudio.flip();
        break;
      case 'check':
        PokerAudio.check();
        break;
      case 'fold':
        PokerAudio.fold();
        break;
      case 'chip':
        PokerAudio.chip();
        spawnFlyingChip(ev.seat);
        break;
      case 'raise':
        PokerAudio.raise();
        spawnFlyingChip(ev.seat);
        break;
      case 'allin':
        PokerAudio.allin();
        spawnFlyingChip(ev.seat);
        break;
      case 'win':
        PokerAudio.win();
        break;
      case 'lose':
        PokerAudio.lose();
        break;
    }
  }

  // ---------- Helpers ----------
  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }

  function setTheme(theme) {
    currentTheme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    $$('.theme-chip').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.themePick === theme);
    });
  }

  function buildRankingsModal() {
    const list = $('#rankings-list');
    list.innerHTML = HandEvaluator.HAND_RANKINGS_GUIDE.map((item, idx) => {
      const cardsHtml = item.cards.map(([r, s]) => {
        const red = isRedSuit(s) ? 'red' : '';
        return `<span class="mini-demo-card ${red}"><span>${r}</span><span>${SUIT_SYM[s]}</span></span>`;
      }).join('');
      return `
        <div class="ranking-item">
          <div class="ranking-left">
            <span class="ranking-name">${idx + 1}. ${item.name}</span>
            <span class="ranking-desc">${item.desc}</span>
          </div>
          <div class="ranking-cards">${cardsHtml}</div>
        </div>
      `;
    }).join('');
  }

  // ---------- Rebuy Modal Helpers (Strict: <50BB allowed, cap 100BB) ----------
  function refreshRebuyModal() {
    if (!lastSnapshot) return;
    const hero = lastSnapshot.players[0];
    const bbVal = lastSnapshot.bigBlind || 50;
    const pendingCash = lastSnapshot.pendingRebuy || 0;
    const effectiveBB = +((hero.chips + pendingCash) / bbVal).toFixed(1);
    const canRebuy = effectiveBB < 50;
    const maxAddBB = canRebuy ? Math.max(0, +(100 - effectiveBB).toFixed(1)) : 0;

    $('#rebuy-current-chips').textContent = formatMoney(hero.chips);
    $('#rebuy-current-bb').textContent = formatBB(hero.stackBB);
    $('#rebuy-total-buyin').textContent = formatMoney(hero.totalBuyIn);
    $('#rebuy-total-buyin-bb').textContent = formatBB(hero.totalBuyIn / bbVal);

    const netBbEl = $('#rebuy-net-bb');
    netBbEl.textContent = formatBB(hero.netBB, true);
    netBbEl.classList.remove('bb-pos', 'bb-neg', 'bb-even');
    netBbEl.classList.add(bbColorClass(hero.netBB));

    const netCash = hero.netChips;
    $('#rebuy-net-cash').textContent = `${netCash > 0 ? '+' : ''}${netCash < 0 ? '-' : ''}${formatMoney(Math.abs(netCash))}`;

    const inputEl = $('#input-rebuy-bb');
    const confirmBtn = $('#btn-confirm-rebuy');
    const noteEl = $('#rebuy-note');

    if (!canRebuy) {
      inputEl.disabled = true;
      inputEl.value = '0';
      confirmBtn.disabled = true;
      confirmBtn.textContent = '筹码 ≥ 50BB 暂不可补码';
      $('#rebuy-cash-preview').textContent = '不可补码';
      noteEl.textContent = pendingCash > 0
        ? `已预约补码 ${(pendingCash / bbVal).toFixed(1)} BB（生效后共 ${effectiveBB} BB），本局结束后生效。`
        : `当前筹码 ${effectiveBB} BB ≥ 50 BB。规则：仅当筹码归零或小于 50BB 时允许补码，上限至 100BB。`;
    } else {
      inputEl.disabled = false;
      confirmBtn.disabled = false;
      inputEl.max = String(maxAddBB);
      let curVal = Number(inputEl.value) || maxAddBB;
      curVal = Math.max(1, Math.min(maxAddBB, curVal));
      inputEl.value = String(curVal);
      $('#rebuy-cash-preview').textContent = `≈ ${formatMoney(curVal * bbVal)}`;
      confirmBtn.textContent = `确认补码 ${curVal} BB`;
      noteEl.textContent = `当前可补上限：${maxAddBB} BB（补后不超过 100BB）。对局中补码将在本局结算后生效。`;
    }
  }

  function updateLobbyStackPreview() {
    const [, bb] = $('#select-blinds').value.split(',').map(Number);
    $('#lobby-stack-preview').textContent = `100 BB（${formatMoney(bb * 100)}）`;
  }

  // ---------- Event Wiring ----------
  function bindEvents() {
    // Theme pickers
    $$('.theme-chip').forEach(btn => {
      btn.addEventListener('click', () => setTheme(btn.dataset.themePick));
    });

    // Auth tabs & actions
    $$('.auth-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        authMode = tab.dataset.authMode;
        $$('.auth-tab').forEach(t => t.classList.toggle('active', t === tab));
        $('#btn-auth-submit').textContent = authMode === 'register' ? '注册并登录' : '立即登录';
        setAuthMsg(authMode === 'register' ? '创建新账号并保存历史盈亏' : '账号数据自动保存在本地浏览器', '');
      });
    });
    $('#btn-auth-submit').addEventListener('click', handleAuthSubmit);
    $('#btn-auth-logout').addEventListener('click', logoutAccount);
    $('#btn-account-chip').addEventListener('click', () => {
      syncAuthUI();
      document.body.classList.remove('is-playing');
      $('#lobby-modal').classList.remove('hidden');
    });

    // Chat drawer & sending
    const toggleChat = (forceOpen) => {
      const panel = $('#chat-panel');
      const willOpen = typeof forceOpen === 'boolean' ? forceOpen : panel.classList.contains('hidden');
      panel.classList.toggle('hidden', !willOpen);
      if (willOpen) {
        unreadChat = 0;
        $('#chat-badge').classList.add('hidden');
        setTimeout(() => $('#chat-input').focus(), 60);
      }
    };
    $('#btn-chat').addEventListener('click', () => toggleChat());
    $('#btn-chat-close').addEventListener('click', () => toggleChat(false));

    $('#chat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const inputEl = $('#chat-input');
      const text = inputEl.value.trim();
      if (!text) return;
      inputEl.value = '';
      if (onlineRoom) {
        try {
          const data = await apiPost(`/api/rooms/${onlineRoom.code}/chat`, {
            playerId: onlineRoom.playerId,
            text
          });
          if (data.state) applyOnlineState(data.state);
        } catch {}
      } else {
        const myName = lastSnapshot?.players?.[0]?.name || $('#input-nickname').value.trim() || '尊享玩家';
        appendChat(myName, text, 'me', 0);
        if (Math.random() < 0.72) maybeAIChatReply(text);
      }
    });

    $$('.quick-chat-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const text = btn.dataset.quick;
        if (onlineRoom) {
          try {
            const data = await apiPost(`/api/rooms/${onlineRoom.code}/chat`, {
              playerId: onlineRoom.playerId,
              text
            });
            if (data.state) applyOnlineState(data.state);
          } catch {}
        } else {
          const myName = lastSnapshot?.players?.[0]?.name || $('#input-nickname').value.trim() || '尊享玩家';
          appendChat(myName, text, 'me', 0);
          if (Math.random() < 0.78) maybeAIChatReply(text);
        }
      });
    });

    // Copy room code from top HUD pill
    $('#hud-room-pill').addEventListener('click', async () => {
      if (!onlineRoom) return;
      try {
        await navigator.clipboard.writeText(onlineRoom.code);
        appendChat('系统', `已复制房间码：${onlineRoom.code}，快发给朋友加入吧！`, 'system', -1);
      } catch {
        appendChat('系统', `房间码：${onlineRoom.code}`, 'system', -1);
      }
    });

    // Room host controls
    $('#btn-room-add-bot').addEventListener('click', async () => {
      if (!onlineRoom) return;
      try {
        const data = await apiPost(`/api/rooms/${onlineRoom.code}/add_bot`, { playerId: onlineRoom.playerId });
        if (data.state) applyOnlineState(data.state);
      } catch (e) {
        appendChat('系统', e.message, 'system', -1);
      }
    });

    $('#btn-room-start').addEventListener('click', () => doStartHand());

    // Create online room
    $('#btn-create-room').addEventListener('click', async () => {
      PokerAudio.unlock();
      showLobbyError('');
      const nickname = $('#input-nickname').value.trim() || '房主';
      const maxPlayers = Number($('#select-max-players').value) || 9;
      const [sb, bb] = $('#select-blinds').value.split(',').map(Number);
      try {
        const data = await apiPost('/api/rooms', { nickname, maxPlayers, smallBlind: sb, bigBlind: bb });
        enterOnlineRoom(data.roomCode, data.playerId, data.state);
      } catch (e) {
        showLobbyError(`创建房间失败：${e.message}`);
      }
    });

    // Toggle / Join online room by code
    $('#btn-join-room-toggle').addEventListener('click', async () => {
      PokerAudio.unlock();
      if (!joinInputVisible) {
        joinInputVisible = true;
        $('#join-room-row').classList.remove('hidden');
        $('#btn-join-room-toggle').textContent = '确认加入房间';
        $('#input-room-code').focus();
        return;
      }
      const code = $('#input-room-code').value.trim().toUpperCase();
      if (code.length < 4) {
        showLobbyError('请输入正确的 6 位房间码');
        return;
      }
      showLobbyError('');
      const nickname = $('#input-nickname').value.trim() || '好友';
      try {
        const data = await apiPost('/api/rooms/join', { roomCode: code, nickname });
        enterOnlineRoom(data.roomCode, data.playerId, data.state);
      } catch (e) {
        showLobbyError(e.message);
      }
    });

    // Dynamic 100BB preview in lobby
    $('#select-blinds').addEventListener('change', updateLobbyStackPreview);
    updateLobbyStackPreview();

    // Lobby start
    $('#btn-start-game').addEventListener('click', () => {
      PokerAudio.unlock();
      const nickname = $('#input-nickname').value.trim() || '尊享玩家';
      const maxPlayers = Number($('#select-max-players').value) || 9;
      const [sb, bb] = $('#select-blinds').value.split(',').map(Number);

      game = new PokerEngine.Game({
        heroName: nickname,
        maxPlayers,
        smallBlind: sb,
        bigBlind: bb,
        speed: $('#select-speed').value || 'normal',
        onUpdate: handleUpdate,
        onLog: handleLog,
        onEffect: handleEffect
      });

      $('#lobby-modal').classList.add('hidden');
      document.body.classList.add('is-playing');
      logEntries = [];
      game.startHand();
    });

    // Player Actions
    $('#btn-fold').addEventListener('click', () => doPlayerAction('fold'));

    $('#btn-call').addEventListener('click', () => {
      if (lastSnapshot?.heroControls) {
        doPlayerAction(lastSnapshot.heroControls.canCheck ? 'check' : 'call');
      }
    });

    $('#btn-raise').addEventListener('click', () => {
      if (!lastSnapshot?.heroControls) return;
      const val = Number($('#raise-input').value);
      const maxVal = lastSnapshot.heroControls.maxRaiseTo;
      doPlayerAction(val >= maxVal ? 'allin' : 'raise', val);
    });

    // Raise slider & input sync
    const slider = $('#raise-slider');
    const input = $('#raise-input');
    slider.addEventListener('input', () => {
      const val = Number(slider.value);
      input.value = String(val);
      if (lastSnapshot?.heroControls) {
        syncRaiseButtonText(val, lastSnapshot.heroControls.maxRaiseTo);
      }
    });

    input.addEventListener('input', () => {
      if (!lastSnapshot?.heroControls) return;
      const ctrl = lastSnapshot.heroControls;
      let val = Number(input.value) || ctrl.minRaiseTo;
      val = Math.max(ctrl.minRaiseTo, Math.min(ctrl.maxRaiseTo, val));
      slider.value = String(val);
      syncRaiseButtonText(val, ctrl.maxRaiseTo);
    });

    // Preset raise buttons
    $$('.preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!lastSnapshot?.heroControls?.canRaise) return;
        const ctrl = lastSnapshot.heroControls;
        const p = btn.dataset.preset;
        const potSize = Math.max(lastSnapshot.bigBlind * 2, ctrl.pot + ctrl.toCall);
        let target = ctrl.minRaiseTo;
        if (p === 'third') target = ctrl.currentBet + Math.round(potSize * 0.33);
        else if (p === 'half') target = ctrl.currentBet + Math.round(potSize * 0.5);
        else if (p === 'twoThird' || p === 'threeQuarter') target = ctrl.currentBet + Math.round(potSize * 0.66);
        else if (p === 'pot') target = ctrl.currentBet + Math.round(potSize);
        else if (p === 'allin') target = ctrl.maxRaiseTo;

        const step = Math.max(10, Math.floor(lastSnapshot.bigBlind / 2));
        target = Math.round(target / step) * step;
        target = Math.max(ctrl.minRaiseTo, Math.min(ctrl.maxRaiseTo, target));
        slider.value = String(target);
        input.value = String(target);
        syncRaiseButtonText(target, ctrl.maxRaiseTo);
      });
    });

    // Next hand & rebuy
    $('#btn-next-hand').addEventListener('click', () => doStartHand());

    $('#btn-rebuy').addEventListener('click', async () => {
      if (!lastSnapshot) return;
      const hero = lastSnapshot.players[0];
      const maxAddBB = Math.max(0, +(100 - hero.stackBB).toFixed(1));
      if (onlineRoom) {
        try {
          const data = await apiPost(`/api/rooms/${onlineRoom.code}/rebuy`, {
            playerId: onlineRoom.playerId,
            amountBB: maxAddBB
          });
          if (data.state) applyOnlineState(data.state);
        } catch (e) {
          appendChat('系统', e.message, 'system', -1);
        }
      } else if (game) {
        game.rebuyHero(maxAddBB);
      }
    });

    // Top HUD Rebuy Modal controls
    $('#btn-rebuy-open').addEventListener('click', () => {
      if (!game && !onlineRoom) return;
      refreshRebuyModal();
      $('#rebuy-modal').classList.remove('hidden');
    });

    $('#input-rebuy-bb').addEventListener('input', refreshRebuyModal);

    $$('[data-rebuy-preset]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!lastSnapshot) return;
        const hero = lastSnapshot.players[0];
        const bbVal = lastSnapshot.bigBlind || 50;
        const effectiveBB = (hero.chips + (lastSnapshot.pendingRebuy || 0)) / bbVal;
        if (effectiveBB >= 50) return;
        const maxAddBB = Math.max(0, +(100 - effectiveBB).toFixed(1));
        const preset = btn.dataset.rebuyPreset;
        let targetBB = maxAddBB;
        if (preset === '20') targetBB = Math.min(20, maxAddBB);
        else if (preset === '50') targetBB = Math.min(50, maxAddBB);
        $('#input-rebuy-bb').value = String(targetBB);
        refreshRebuyModal();
      });
    });

    $('#btn-confirm-rebuy').addEventListener('click', async () => {
      if (!lastSnapshot) return;
      const bbAmt = Math.max(1, Number($('#input-rebuy-bb').value) || 0);
      if (onlineRoom) {
        try {
          const data = await apiPost(`/api/rooms/${onlineRoom.code}/rebuy`, {
            playerId: onlineRoom.playerId,
            amountBB: bbAmt
          });
          if (data.state) applyOnlineState(data.state);
          if (data.message) appendChat('系统', data.message, 'system', -1);
          $('#rebuy-modal').classList.add('hidden');
        } catch (e) {
          appendChat('系统', e.message, 'system', -1);
        }
      } else if (game) {
        const res = game.requestRebuy(bbAmt);
        if (res?.error) {
          appendChat('系统', res.error, 'system', -1);
        } else {
          $('#rebuy-modal').classList.add('hidden');
          if (game.phase === 'idle' && game.players[0].chips > 0) game.startHand();
        }
      }
    });

    // Sound toggle
    const updateSoundUI = (on) => {
      PokerAudio.setEnabled(on);
      $('.icon-sound-on').classList.toggle('hidden', !on);
      $('.icon-sound-off').classList.toggle('hidden', on);
      $('#toggle-sound').checked = on;
    };

    $('#btn-sound').addEventListener('click', () => {
      updateSoundUI(!PokerAudio.isEnabled());
    });

    $('#toggle-sound').addEventListener('change', (e) => {
      updateSoundUI(e.target.checked);
    });

    $('#toggle-hints').addEventListener('change', (e) => {
      showHints = e.target.checked;
      if (lastSnapshot) renderHeroHint(lastSnapshot);
    });

    $('#select-speed').addEventListener('change', (e) => {
      if (game) game.speed = e.target.value;
    });

    $('#btn-restart-table').addEventListener('click', () => {
      if (!game) return;
      logEntries = [];
      $('#action-log-list').innerHTML = `<div class="log-empty">暂无对局记录</div>`;
      $('#settings-modal').classList.add('hidden');
      game.resetTable();
      game.startHand();
    });

    // PWA install prompt capture & modal triggers
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      const nowBtn = $('#btn-pwa-install-now');
      if (nowBtn) nowBtn.classList.remove('hidden');
    });

    const openInstallModal = () => $('#install-modal').classList.remove('hidden');
    $('#btn-install-app').addEventListener('click', openInstallModal);
    $('#btn-lobby-install').addEventListener('click', openInstallModal);

    $('#btn-pwa-install-now').addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice.catch(() => {});
      deferredInstallPrompt = null;
      $('#btn-pwa-install-now').classList.add('hidden');
    });

    // Fullscreen + Landscape orientation lock
    const enterLandscapeFullscreen = async () => {
      try {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        }
      } catch {}
      try {
        if (screen.orientation && screen.orientation.lock) {
          await screen.orientation.lock('landscape');
        }
      } catch {}
    };
    $('#btn-fullscreen').addEventListener('click', async () => {
      if (document.fullscreenElement) {
        try { await document.exitFullscreen(); } catch {}
      } else {
        await enterLandscapeFullscreen();
      }
    });
    $('#btn-try-landscape').addEventListener('click', async () => {
      await enterLandscapeFullscreen();
      $('#rotate-overlay').classList.remove('is-open');
    });
    const dismissRotate = $('#btn-dismiss-rotate');
    if (dismissRotate) {
      dismissRotate.addEventListener('click', () => $('#rotate-overlay').classList.remove('is-open'));
    }

    // Modal triggers
    $('#btn-rankings').addEventListener('click', () => $('#rankings-modal').classList.remove('hidden'));
    $('#btn-log').addEventListener('click', () => $('#log-modal').classList.remove('hidden'));
    $('#btn-settings').addEventListener('click', () => $('#settings-modal').classList.remove('hidden'));

    $$('[data-close]').forEach(btn => {
      btn.addEventListener('click', () => {
        $(`#${btn.dataset.close}`).classList.add('hidden');
      });
    });

    $$('.modal-backdrop').forEach(backdrop => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop && backdrop.id !== 'lobby-modal') {
          backdrop.classList.add('hidden');
        }
      });
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      if (!$('#lobby-modal').classList.contains('hidden')) return;

      const key = e.key.toLowerCase();
      if (lastSnapshot?.phase === 'showdown' && (key === ' ' || key === 'enter')) {
        e.preventDefault();
        doStartHand();
        return;
      }

      if (!lastSnapshot?.heroControls) return;
      if (key === 'f') {
        doPlayerAction('fold');
      } else if (key === 'c') {
        doPlayerAction(lastSnapshot.heroControls.canCheck ? 'check' : 'call');
      } else if (key === 'r' && lastSnapshot.heroControls.canRaise) {
        const val = Number($('#raise-input').value);
        doPlayerAction(val >= lastSnapshot.heroControls.maxRaiseTo ? 'allin' : 'raise', val);
      } else if (key === 'a' && lastSnapshot.heroControls.canRaise) {
        doPlayerAction('allin', lastSnapshot.heroControls.maxRaiseTo);
      }
    });
  }

  // ---------- Init & PWA Service Worker ----------
  window.addEventListener('resize', () => {
    if (lastSnapshot) renderSeats(lastSnapshot);
  });
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  try {
    const savedUser = localStorage.getItem(SESSION_KEY);
    if (savedUser && loadUsers()[savedUser]) {
      currentUser = savedUser;
    }
  } catch {}
  syncAuthUI();
  buildRankingsModal();
  bindEvents();
})();
