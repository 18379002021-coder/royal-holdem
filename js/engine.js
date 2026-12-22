/* ==========================================================
   Texas Hold'em Game Engine (Up to 9-Max, 100BB, Rebuy, Side Pots)
   ========================================================== */

window.PokerEngine = (() => {
  const SUITS = ['s', 'h', 'd', 'c'];
  const PHASE_LABELS = {
    idle: '准备中',
    preflop: '翻牌前',
    flop: '翻牌圈',
    turn: '转牌圈',
    river: '河牌圈',
    showdown: '摊牌结算'
  };

  const AI_ROSTER = [
    { name: '林墨', avatar: '墨', color: 'linear-gradient(145deg,#2a4d69,#162938)', style: 'tag', styleName: '紧凶' },
    { name: '苏菲', avatar: '菲', color: 'linear-gradient(145deg,#7a3048,#3d1522)', style: 'lag', styleName: '松凶' },
    { name: '陈舟', avatar: '舟', color: 'linear-gradient(145deg,#2c5e4f,#153028)', style: 'solid', styleName: '稳健' },
    { name: '安娜', avatar: '娜', color: 'linear-gradient(145deg,#5a3b7a,#2c1c3d)', style: 'calling', styleName: '跟注' },
    { name: '陆离', avatar: '离', color: 'linear-gradient(145deg,#7a5328,#3a2610)', style: 'rock', styleName: '保守' },
    { name: '顾野', avatar: '野', color: 'linear-gradient(145deg,#355c7d,#1b2e40)', style: 'lag', styleName: '松凶' },
    { name: '白露', avatar: '露', color: 'linear-gradient(145deg,#6c3b5f,#331c2d)', style: 'tag', styleName: '紧凶' },
    { name: '沈川', avatar: '川', color: 'linear-gradient(145deg,#3e6149,#1d2e22)', style: 'solid', styleName: '稳健' }
  ];

  function createDeck() {
    const deck = [];
    for (const s of SUITS) {
      for (let r = 2; r <= 14; r++) {
        deck.push({ r, s });
      }
    }
    // Fisher-Yates shuffle
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
  }

  function createPlayers(heroName, startingStack, maxPlayers = 9) {
    const clampedCount = Math.max(2, Math.min(9, Number(maxPlayers) || 9));
    const hero = {
      id: 0,
      seat: 0,
      name: heroName || '尊享玩家',
      avatar: (heroName || '尊').slice(0, 1).toUpperCase(),
      color: 'linear-gradient(145deg,#99752a,#4a360b)',
      isHero: true,
      style: 'hero',
      styleName: '你',
      chips: startingStack,
      totalBuyIn: startingStack,
      rebuyCount: 0,
      handsPlayed: 0,
      handsWon: 0,
      vpipCount: 0,
      pfrCount: 0,
      threeBetOpp: 0,
      threeBetCount: 0,
      _vpipThisHand: false,
      _pfrThisHand: false,
      _threeBetOppThisHand: false,
      cards: [],
      folded: false,
      allIn: false,
      busted: false,
      roundBet: 0,
      totalBet: 0,
      lastAction: null,
      lastActionType: null,
      isWinner: false,
      winAmount: 0,
      handResult: null,
      actedThisRound: false
    };

    const bots = AI_ROSTER.slice(0, clampedCount - 1).map((bot, idx) => ({
      id: idx + 1,
      seat: idx + 1,
      name: bot.name,
      avatar: bot.avatar,
      color: bot.color,
      isHero: false,
      style: bot.style,
      styleName: bot.styleName,
      chips: startingStack,
      totalBuyIn: startingStack,
      rebuyCount: 0,
      handsPlayed: 0,
      handsWon: 0,
      vpipCount: 0,
      pfrCount: 0,
      threeBetOpp: 0,
      threeBetCount: 0,
      _vpipThisHand: false,
      _pfrThisHand: false,
      _threeBetOppThisHand: false,
      cards: [],
      folded: false,
      allIn: false,
      busted: false,
      roundBet: 0,
      totalBet: 0,
      lastAction: null,
      lastActionType: null,
      isWinner: false,
      winAmount: 0,
      handResult: null,
      actedThisRound: false
    }));

    return [hero, ...bots];
  }

  class Game {
    constructor(config = {}) {
      this.smallBlind = config.smallBlind || 25;
      this.bigBlind = config.bigBlind || 50;
      this.maxPlayers = Math.max(2, Math.min(9, Number(config.maxPlayers) || 9));
      // Everyone starts with exactly 100BB
      this.startingStack = this.bigBlind * 100;
      this.heroName = config.heroName || '尊享玩家';
      this.onUpdate = config.onUpdate || (() => {});
      this.onLog = config.onLog || (() => {});
      this.onEffect = config.onEffect || (() => {});
      this.speed = config.speed || 'normal';
      this.pendingRebuy = 0;

      this.players = createPlayers(this.heroName, this.startingStack, this.maxPlayers);
      this.deck = [];
      this.board = [];
      this.phase = 'idle';
      this.handNumber = 0;
      this.dealerIndex = Math.floor(Math.random() * this.players.length);
      this.sbIndex = -1;
      this.bbIndex = -1;
      this.currentPlayerIndex = -1;
      this.currentBet = 0;
      this.minRaise = this.bigBlind;
      this.raiseCount = 0;
      this.pot = 0;
      this.pots = [];
      this.winners = [];
      this.summary = null;
      this.aiTimer = null;
      this.runoutTimer = null;
      this.revealAll = false;
    }

    getDelay(base) {
      const mult = this.speed === 'fast' ? 0.52 : (this.speed === 'relaxed' ? 1.4 : 1);
      return Math.round(base * mult);
    }

    clearTimers() {
      if (this.aiTimer) { clearTimeout(this.aiTimer); this.aiTimer = null; }
      if (this.runoutTimer) { clearTimeout(this.runoutTimer); this.runoutTimer = null; }
    }

    resetTable(heroName, maxPlayers, smallBlind, bigBlind) {
      this.clearTimers();
      this.heroName = heroName || this.heroName;
      this.maxPlayers = Math.max(2, Math.min(9, Number(maxPlayers) || this.maxPlayers));
      this.smallBlind = smallBlind || this.smallBlind;
      this.bigBlind = bigBlind || this.bigBlind;
      this.startingStack = this.bigBlind * 100;
      this.pendingRebuy = 0;
      this.players = createPlayers(this.heroName, this.startingStack, this.maxPlayers);
      this.handNumber = 0;
      this.dealerIndex = Math.floor(Math.random() * this.players.length);
      this.board = [];
      this.phase = 'idle';
      this.pot = 0;
      this.pots = [];
      this.summary = null;
      this.winners = [];
      this.onUpdate(this.getSnapshot());
    }

    requestRebuy(amountBB) {
      const hero = this.players[0];
      const maxStack = this.bigBlind * 100;
      const threshold = this.bigBlind * 50;
      const effectiveStack = hero.chips + this.pendingRebuy;

      if (effectiveStack >= threshold) {
        return {
          applied: false,
          queued: false,
          error: `当前筹码 ${(effectiveStack / this.bigBlind).toFixed(1)} BB ≥ 50 BB，暂不可补码`
        };
      }

      const maxAddCash = Math.max(0, maxStack - effectiveStack);
      if (maxAddCash <= 0) {
        return {
          applied: false,
          queued: false,
          error: '已达到 100 BB 补码上限'
        };
      }

      const requestedCash = Math.round((Number(amountBB) || 0) * this.bigBlind);
      const amountCash = Math.min(maxAddCash, Math.max(1, requestedCash));
      const actualBB = +(amountCash / this.bigBlind).toFixed(1);
      if (amountCash <= 0) return { applied: false, queued: false, error: '补码金额无效' };

      const canApplyNow = this.phase === 'idle' || this.phase === 'showdown' || hero.folded || hero.busted;

      if (canApplyNow) {
        hero.chips += amountCash;
        hero.totalBuyIn += amountCash;
        hero.rebuyCount++;
        hero.busted = false;
        this.onLog(`你补码了 ${actualBB} BB（$${amountCash.toLocaleString()}），当前筹码 ${(hero.chips / this.bigBlind).toFixed(1)} BB`, 'phase');
        this.onEffect({ type: 'chip', seat: 0 });
        this.onUpdate(this.getSnapshot());
        return { applied: true, queued: false, amountCash, bb: actualBB };
      }

      this.pendingRebuy += amountCash;
      this.onLog(`已预约补码 ${actualBB} BB（$${amountCash.toLocaleString()}），将在本局结束后自动生效`, 'phase');
      this.onUpdate(this.getSnapshot());
      return { applied: false, queued: true, amountCash, bb: actualBB };
    }

    rebuyHero(amountBB = 100) {
      const hero = this.players[0];
      const maxAddBB = Math.max(0, 100 - (hero.chips + this.pendingRebuy) / this.bigBlind);
      const res = this.requestRebuy(Math.min(amountBB, maxAddBB));
      if (this.phase === 'idle' && this.players[0].chips > 0) {
        this.startHand();
      }
      return res;
    }

    activePlayers() {
      return this.players.filter(p => !p.busted);
    }

    inHandPlayers() {
      return this.players.filter(p => !p.busted && !p.folded);
    }

    canActPlayers() {
      return this.players.filter(p => !p.busted && !p.folded && !p.allIn);
    }

    nextOccupiedIndex(fromIdx, predicate) {
      const n = this.players.length;
      for (let step = 1; step <= n; step++) {
        const idx = (fromIdx + step) % n;
        if (predicate(this.players[idx])) return idx;
      }
      return -1;
    }

    startHand() {
      this.clearTimers();
      this.summary = null;
      this.winners = [];
      this.revealAll = false;

      // Apply any queued hero rebuy cleanly before dealing new cards
      const hero = this.players[0];
      if (this.pendingRebuy > 0) {
        const addCash = this.pendingRebuy;
        const addBB = +(addCash / this.bigBlind).toFixed(1);
        this.pendingRebuy = 0;
        hero.chips += addCash;
        hero.totalBuyIn += addCash;
        hero.rebuyCount++;
        hero.busted = false;
        this.onLog(`预约补码生效：+${addBB} BB（$${addCash.toLocaleString()}）`, 'phase');
      }

      // Mark busted players or auto-rebuy busted AI to 100BB (tracking buy-in)
      this.players.forEach(p => {
        if (p.chips <= 0) {
          if (p.isHero) {
            p.busted = true;
            p.chips = 0;
          } else {
            p.chips = this.startingStack;
            p.totalBuyIn += this.startingStack;
            p.rebuyCount++;
            p.busted = false;
            this.onLog(`${p.name} 补码 100 BB（$${this.startingStack.toLocaleString()}）重新入局`, 'phase');
          }
        }
      });

      if (hero.busted) {
        this.phase = 'idle';
        this.onUpdate(this.getSnapshot());
        return;
      }

      this.handNumber++;
      this.deck = createDeck();
      this.board = [];
      this.phase = 'preflop';
      this.currentBet = 0;
      this.minRaise = this.bigBlind;
      this.raiseCount = 0;
      this.pot = 0;
      this.pots = [];

      // Reset players for new hand
      this.players.forEach(p => {
        if (!p.busted) p.handsPlayed = (p.handsPlayed || 0) + 1;
        p._vpipThisHand = false;
        p._pfrThisHand = false;
        p._threeBetOppThisHand = false;
        p.cards = [];
        p.folded = p.busted;
        p.allIn = false;
        p.roundBet = 0;
        p.totalBet = 0;
        p.lastAction = null;
        p.lastActionType = null;
        p.isWinner = false;
        p.winAmount = 0;
        p.handResult = null;
        p.actedThisRound = false;
      });

      // Advance dealer button
      this.dealerIndex = this.nextOccupiedIndex(this.dealerIndex, p => !p.busted);
      const aliveCount = this.activePlayers().length;

      if (aliveCount === 2) {
        // Heads-up rule: Dealer is Small Blind
        this.sbIndex = this.dealerIndex;
        this.bbIndex = this.nextOccupiedIndex(this.sbIndex, p => !p.busted);
      } else {
        this.sbIndex = this.nextOccupiedIndex(this.dealerIndex, p => !p.busted);
        this.bbIndex = this.nextOccupiedIndex(this.sbIndex, p => !p.busted);
      }

      this.onLog(`第 #${this.handNumber} 局开始 · 盲注 $${this.smallBlind}/$${this.bigBlind}`, 'phase');

      // Deal 2 hole cards to each active player
      for (let r = 0; r < 2; r++) {
        for (const p of this.players) {
          if (!p.busted) p.cards.push(this.deck.pop());
        }
      }
      this.onEffect({ type: 'deal' });

      // Post blinds
      this.postBet(this.players[this.sbIndex], this.smallBlind, `小盲 $${this.smallBlind}`, 'call');
      this.postBet(this.players[this.bbIndex], this.bigBlind, `大盲 $${this.bigBlind}`, 'raise');
      this.currentBet = Math.max(
        this.players[this.sbIndex].roundBet,
        this.players[this.bbIndex].roundBet
      );
      this.minRaise = this.bigBlind;
      this.updatePots();

      // First to act preflop: UTG (left of BB)
      this.currentPlayerIndex = this.nextOccupiedIndex(this.bbIndex, p => !p.busted && !p.folded && !p.allIn);

      this.onUpdate(this.getSnapshot());
      this.scheduleIfAI();
    }

    postBet(player, requestedAmount, label, type) {
      const actual = Math.min(player.chips, requestedAmount);
      player.chips -= actual;
      player.roundBet += actual;
      player.totalBet += actual;
      if (player.chips === 0) {
        player.allIn = true;
      }
      if (label) {
        player.lastAction = label;
        player.lastActionType = type || 'call';
      }
      return actual;
    }

    computeSidePots() {
      const contributors = this.players.filter(p => p.totalBet > 0);
      const levels = [...new Set(contributors.map(p => p.totalBet))].sort((a, b) => a - b);
      const pots = [];
      let prev = 0;

      for (const lvl of levels) {
        const diff = lvl - prev;
        if (diff <= 0) continue;
        let amount = 0;
        const eligible = [];
        for (const p of this.players) {
          if (p.totalBet >= lvl) {
            amount += diff;
            if (!p.folded && !p.busted) eligible.push(p.id);
          } else if (p.totalBet > prev) {
            amount += p.totalBet - prev;
          }
        }
        if (amount > 0) {
          // Merge contiguous pots with identical eligible players
          const last = pots[pots.length - 1];
          const eligKey = eligible.join(',');
          if (last && last.eligKey === eligKey) {
            last.amount += amount;
          } else {
            pots.push({ amount, eligible, eligKey });
          }
        }
        prev = lvl;
      }

      return pots.map((p, idx) => ({
        name: idx === 0 ? '主池' : `边池${idx}`,
        amount: p.amount,
        eligible: p.eligible
      }));
    }

    updatePots() {
      this.pots = this.computeSidePots();
      this.pot = this.players.reduce((sum, p) => sum + p.totalBet, 0);
    }

    getHeroControls() {
      const hero = this.players[0];
      const isHeroTurn =
        this.phase !== 'idle' &&
        this.phase !== 'showdown' &&
        this.currentPlayerIndex === 0 &&
        !hero.folded &&
        !hero.allIn;

      if (!isHeroTurn) return null;

      const toCall = Math.max(0, this.currentBet - hero.roundBet);
      const maxRaiseTo = hero.roundBet + hero.chips;
      const minRaiseTo = Math.min(maxRaiseTo, Math.max(this.currentBet + this.minRaise, this.bigBlind));
      const canRaise = hero.chips > toCall;

      return {
        toCall,
        canCheck: toCall === 0,
        canRaise,
        minRaiseTo,
        maxRaiseTo,
        currentBet: this.currentBet,
        heroRoundBet: hero.roundBet,
        pot: this.pot
      };
    }

    performAction(playerIndex, action, amount = 0) {
      if (this.phase === 'idle' || this.phase === 'showdown') return false;
      if (playerIndex !== this.currentPlayerIndex) return false;

      const player = this.players[playerIndex];
      if (!player || player.folded || player.allIn || player.busted) return false;

      const toCall = Math.max(0, this.currentBet - player.roundBet);

      // Track preflop stats (VPIP / PFR / 3-bet opportunity & frequency)
      if (this.phase === 'preflop') {
        if (this.raiseCount === 1 && !player._threeBetOppThisHand) {
          player.threeBetOpp = (player.threeBetOpp || 0) + 1;
          player._threeBetOppThisHand = true;
        }
        if ((action === 'call' && toCall > 0) || action === 'raise' || action === 'allin') {
          if (!player._vpipThisHand) {
            player.vpipCount = (player.vpipCount || 0) + 1;
            player._vpipThisHand = true;
          }
        }
        if (action === 'raise' || action === 'allin') {
          if (!player._pfrThisHand) {
            player.pfrCount = (player.pfrCount || 0) + 1;
            player._pfrThisHand = true;
          }
          if (this.raiseCount === 1) {
            player.threeBetCount = (player.threeBetCount || 0) + 1;
          }
        }
      }

      if (action === 'fold') {
        player.folded = true;
        player.actedThisRound = true;
        player.lastAction = '弃牌';
        player.lastActionType = 'fold';
        this.onLog(`${player.name} 弃牌`);
        this.onEffect({ type: 'fold', seat: player.seat });
      } else if (action === 'check') {
        if (toCall > 0) return this.performAction(playerIndex, 'call');
        player.actedThisRound = true;
        player.lastAction = '过牌';
        player.lastActionType = 'check';
        this.onLog(`${player.name} 过牌`);
        this.onEffect({ type: 'check', seat: player.seat });
      } else if (action === 'call') {
        const paid = this.postBet(player, toCall);
        player.actedThisRound = true;
        if (player.allIn) {
          player.lastAction = `全下 $${player.roundBet}`;
          player.lastActionType = 'allin';
          this.onLog(`${player.name} 跟注全下 $${paid}`);
          this.onEffect({ type: 'allin', seat: player.seat });
        } else {
          player.lastAction = paid === 0 ? '过牌' : `跟注 $${paid}`;
          player.lastActionType = paid === 0 ? 'check' : 'call';
          this.onLog(paid === 0 ? `${player.name} 过牌` : `${player.name} 跟注 $${paid}`);
          this.onEffect({ type: paid === 0 ? 'check' : 'chip', seat: player.seat });
        }
      } else if (action === 'raise' || action === 'allin') {
        const maxRaiseTo = player.roundBet + player.chips;
        let targetTotal = action === 'allin' ? maxRaiseTo : Math.round(amount);
        targetTotal = Math.min(maxRaiseTo, Math.max(player.roundBet, targetTotal));

        // If raise is not actually above current bet, treat as call
        if (targetTotal <= this.currentBet) {
          return this.performAction(playerIndex, 'call');
        }

        const raiseDiff = targetTotal - this.currentBet;
        const needed = targetTotal - player.roundBet;
        this.postBet(player, needed);

        // Full raise resets everyone else's acted flag
        if (raiseDiff >= this.minRaise) {
          this.minRaise = raiseDiff;
          this.raiseCount++;
        }
        this.currentBet = player.roundBet;
        this.players.forEach(p => {
          if (p.id !== player.id && !p.folded && !p.allIn && !p.busted) {
            p.actedThisRound = false;
          }
        });
        player.actedThisRound = true;

        if (player.allIn) {
          player.lastAction = `全下 $${player.roundBet}`;
          player.lastActionType = 'allin';
          this.onLog(`${player.name} 全下加注至 $${player.roundBet}`);
          this.onEffect({ type: 'allin', seat: player.seat });
        } else {
          player.lastAction = `加注 $${player.roundBet}`;
          player.lastActionType = 'raise';
          this.onLog(`${player.name} 加注至 $${player.roundBet}`);
          this.onEffect({ type: 'raise', seat: player.seat });
        }
      }

      this.updatePots();

      // Check immediate fold victory
      const remaining = this.inHandPlayers();
      if (remaining.length === 1) {
        this.awardFoldWinner(remaining[0]);
        return true;
      }

      // Check if betting round is complete
      if (this.isRoundComplete()) {
        this.advancePhase();
      } else {
        this.currentPlayerIndex = this.nextOccupiedIndex(
          this.currentPlayerIndex,
          p => !p.busted && !p.folded && !p.allIn
        );
        this.onUpdate(this.getSnapshot());
        this.scheduleIfAI();
      }

      return true;
    }

    isRoundComplete() {
      const canAct = this.canActPlayers();
      if (canAct.length === 0) return true;
      return canAct.every(p => p.actedThisRound && p.roundBet === this.currentBet);
    }

    advancePhase() {
      // Collect round bets visually
      this.players.forEach(p => {
        p.roundBet = 0;
        p.actedThisRound = false;
        if (!p.folded && !p.allIn && !p.busted) {
          p.lastAction = null;
          p.lastActionType = null;
        }
      });
      this.currentBet = 0;
      this.minRaise = this.bigBlind;
      this.raiseCount = 0;

      if (this.phase === 'preflop') {
        this.phase = 'flop';
        this.deck.pop(); // burn card
        this.board.push(this.deck.pop(), this.deck.pop(), this.deck.pop());
        this.onLog(`发出翻牌圈`, 'phase');
        this.onEffect({ type: 'flip', count: 3 });
      } else if (this.phase === 'flop') {
        this.phase = 'turn';
        this.deck.pop();
        this.board.push(this.deck.pop());
        this.onLog(`发出转牌圈`, 'phase');
        this.onEffect({ type: 'flip', count: 1 });
      } else if (this.phase === 'turn') {
        this.phase = 'river';
        this.deck.pop();
        this.board.push(this.deck.pop());
        this.onLog(`发出河牌圈`, 'phase');
        this.onEffect({ type: 'flip', count: 1 });
      } else if (this.phase === 'river') {
        this.resolveShowdown();
        return;
      }

      // If only 0 or 1 player can still act (everyone else all-in), auto-runout remaining cards
      if (this.canActPlayers().length <= 1) {
        this.revealAll = true;
        this.currentPlayerIndex = -1;
        this.onUpdate(this.getSnapshot());
        this.runoutTimer = setTimeout(() => this.advancePhase(), this.getDelay(950));
        return;
      }

      this.currentPlayerIndex = this.nextOccupiedIndex(
        this.dealerIndex,
        p => !p.busted && !p.folded && !p.allIn
      );
      this.onUpdate(this.getSnapshot());
      this.scheduleIfAI();
    }

    awardFoldWinner(winner) {
      this.phase = 'showdown';
      this.currentPlayerIndex = -1;
      const won = this.pot;
      winner.chips += won;
      winner.isWinner = true;
      winner.winAmount = won;
      winner.handsWon = (winner.handsWon || 0) + 1;
      winner.lastAction = `赢得 $${won}`;
      winner.lastActionType = 'win';

      this.summary = {
        winners: [{
          id: winner.id,
          name: winner.name,
          amount: won,
          amountBB: +(won / this.bigBlind).toFixed(1),
          handName: '对手全部弃牌',
          isHero: winner.isHero
        }],
        totalPot: won,
        winningCardKeys: []
      };

      this.onLog(`${winner.name} 赢得底池 $${won.toLocaleString()}（+${(won / this.bigBlind).toFixed(1)} BB，对手全部弃牌）`, 'win');
      this.onEffect({ type: winner.isHero ? 'win' : 'lose', seat: winner.seat });
      this.onUpdate(this.getSnapshot());
    }

    resolveShowdown() {
      this.phase = 'showdown';
      this.revealAll = true;
      this.currentPlayerIndex = -1;

      const contenders = this.inHandPlayers();
      contenders.forEach(p => {
        p.handResult = HandEvaluator.evaluate([...p.cards, ...this.board]);
      });

      this.updatePots();
      const totalPot = this.pot;
      const winningCardKeys = new Set();
      const winTotals = new Map();

      for (const potObj of this.pots) {
        const eligible = contenders.filter(p => potObj.eligible.includes(p.id));
        if (eligible.length === 0) continue;

        let best = eligible[0].handResult;
        for (const p of eligible.slice(1)) {
          if (HandEvaluator.compareHands(p.handResult, best) > 0) {
            best = p.handResult;
          }
        }

        const potWinners = eligible.filter(p => HandEvaluator.compareHands(p.handResult, best) === 0);
        const share = Math.floor(potObj.amount / potWinners.length);
        let remainder = potObj.amount - share * potWinners.length;

        for (const w of potWinners) {
          const bonus = remainder > 0 ? 1 : 0;
          if (remainder > 0) remainder--;
          const gain = share + bonus;
          w.chips += gain;
          w.isWinner = true;
          w.winAmount += gain;
          winTotals.set(w.id, (winTotals.get(w.id) || 0) + gain);
          w.handResult.bestCards.forEach(c => winningCardKeys.add(HandEvaluator.cardKey(c)));
        }
      }

      const winnersSummary = [];
      for (const [pid, amt] of winTotals.entries()) {
        const p = this.players.find(x => x.id === pid);
        if (!p) continue;
        p.handsWon = (p.handsWon || 0) + 1;
        p.lastAction = `赢得 $${amt}`;
        p.lastActionType = 'win';
        winnersSummary.push({
          id: p.id,
          name: p.name,
          amount: amt,
          amountBB: +(amt / this.bigBlind).toFixed(1),
          handName: p.handResult ? p.handResult.detail : '',
          isHero: p.isHero
        });
        this.onLog(`${p.name} 凭【${p.handResult.detail}】赢得 $${amt.toLocaleString()}（+${(amt / this.bigBlind).toFixed(1)} BB）`, 'win');
      }

      const heroWon = winnersSummary.some(w => w.isHero);
      this.summary = {
        winners: winnersSummary,
        totalPot,
        winningCardKeys: [...winningCardKeys]
      };

      this.onEffect({ type: heroWon ? 'win' : 'lose', seat: winnersSummary[0]?.id ?? 0 });
      this.onUpdate(this.getSnapshot());
    }

    scheduleIfAI() {
      if (this.phase === 'idle' || this.phase === 'showdown') return;
      const p = this.players[this.currentPlayerIndex];
      if (!p || p.isHero) return;

      const delay = this.getDelay(720 + Math.random() * 520);
      this.aiTimer = setTimeout(() => {
        const decision = PokerAI.decide(p, {
          phase: this.phase,
          board: this.board,
          currentBet: this.currentBet,
          minRaise: this.minRaise,
          bigBlind: this.bigBlind,
          pot: this.pot,
          raiseCount: this.raiseCount
        });
        this.performAction(p.id, decision.action, decision.amount || 0);
      }, delay);
    }

    getSnapshot() {
      const bb = this.bigBlind || 1;
      return {
        maxPlayers: this.maxPlayers,
        startingStack: this.startingStack,
        handNumber: this.handNumber,
        phase: this.phase,
        phaseLabel: PHASE_LABELS[this.phase] || '准备中',
        smallBlind: this.smallBlind,
        bigBlind: this.bigBlind,
        dealerIndex: this.dealerIndex,
        sbIndex: this.sbIndex,
        bbIndex: this.bbIndex,
        currentPlayerIndex: this.currentPlayerIndex,
        currentBet: this.currentBet,
        minRaise: this.minRaise,
        pot: this.pot,
        pots: this.pots,
        board: this.board,
        revealAll: this.revealAll,
        pendingRebuy: this.pendingRebuy,
        players: this.players.map(p => {
          const hp = p.handsPlayed || 0;
          const opp = p.threeBetOpp || 0;
          return {
            ...p,
            stackBB: +(p.chips / bb).toFixed(1),
            netChips: p.chips - p.totalBuyIn,
            netBB: +((p.chips - p.totalBuyIn) / bb).toFixed(1),
            stats: {
              handsPlayed: hp,
              handsWon: p.handsWon || 0,
              winRate: hp > 0 ? +((p.handsWon || 0) / hp * 100).toFixed(1) : 0,
              vpipPct: hp > 0 ? +((p.vpipCount || 0) / hp * 100).toFixed(1) : 0,
              pfrPct: hp > 0 ? +((p.pfrCount || 0) / hp * 100).toFixed(1) : 0,
              threeBetCount: p.threeBetCount || 0,
              threeBetOpp: opp,
              threeBetPct: opp > 0 ? +((p.threeBetCount || 0) / opp * 100).toFixed(1) : 0
            }
          };
        }),
        heroControls: this.getHeroControls(),
        summary: this.summary,
        heroBusted: this.players[0].busted
      };
    }
  }

  return { Game, PHASE_LABELS };
})();
