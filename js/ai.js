/* ==========================================================
   Smart Personality-Driven Texas Hold'em AI
   ========================================================== */

window.PokerAI = (() => {
  const PROFILES = {
    tag: { tightness: 0.62, aggression: 0.72, bluffRate: 0.14, label: '紧凶' },
    lag: { tightness: 0.35, aggression: 0.80, bluffRate: 0.24, label: '松凶' },
    calling: { tightness: 0.32, aggression: 0.28, bluffRate: 0.06, label: '跟注' },
    solid: { tightness: 0.52, aggression: 0.54, bluffRate: 0.10, label: '稳健' },
    rock: { tightness: 0.72, aggression: 0.45, bluffRate: 0.05, label: '保守' }
  };

  // Chen formula normalized roughly to 0..1
  function preflopStrength(cards) {
    const [a, b] = [...cards].sort((x, y) => y.r - x.r);
    const high = a.r;
    const low = b.r;
    const baseMap = {
      14: 10, 13: 8, 12: 7, 11: 6, 10: 5, 9: 4.5, 8: 4, 7: 3.5, 6: 3, 5: 2.5, 4: 2, 3: 1.5, 2: 1
    };
    let score = baseMap[high];
    if (high === low) {
      score = Math.max(5, score * 2);
    } else {
      if (a.s === b.s) score += 2;
      const gap = high - low - 1;
      if (gap === 1) score -= 1;
      else if (gap === 2) score -= 2;
      else if (gap === 3) score -= 4;
      else if (gap >= 4) score -= 5;
      if (gap <= 1 && high < 12) score += 1;
    }
    return Math.max(0, Math.min(1, score / 16));
  }

  function postflopStrength(hole, board) {
    const evalRes = HandEvaluator.evaluate([...hole, ...board]);
    let s = 0;

    if (evalRes.rank >= 6) s = 0.94;
    else if (evalRes.rank === 5) s = 0.87;
    else if (evalRes.rank === 4) s = 0.82;
    else if (evalRes.rank === 3) s = 0.76;
    else if (evalRes.rank === 2) s = 0.66;
    else if (evalRes.rank === 1) {
      const pairRank = evalRes.score[1];
      const boardRanks = board.map(c => c.r);
      const maxBoard = Math.max(...boardRanks);
      if (pairRank >= maxBoard) s = 0.56;
      else if (pairRank >= 10) s = 0.44;
      else s = 0.34;
    } else {
      const hi = Math.max(hole[0].r, hole[1].r);
      s = 0.14 + (hi / 14) * 0.14;
    }

    // Add draw equity bonus on flop/turn
    if (board.length < 5 && evalRes.rank < 4) {
      const all = [...hole, ...board];
      const suitCounts = { s: 0, h: 0, d: 0, c: 0 };
      all.forEach(c => suitCounts[c.s]++);
      if (Object.values(suitCounts).some(v => v === 4)) s += 0.16;

      const ranks = [...new Set(all.map(c => c.r))].sort((a, b) => a - b);
      if (ranks.includes(14)) ranks.unshift(1);
      for (let i = 0; i <= ranks.length - 4; i++) {
        if (ranks[i + 3] - ranks[i] === 3) {
          s += 0.12;
          break;
        }
      }
    }

    return Math.min(0.99, s);
  }

  function decide(player, state) {
    const profile = PROFILES[player.style] || PROFILES.solid;
    const toCall = Math.max(0, state.currentBet - player.roundBet);
    const pot = Math.max(state.bigBlind, state.pot);
    const potOdds = toCall > 0 ? toCall / (pot + toCall) : 0;

    const isPreflop = state.phase === 'preflop';
    const rawStrength = isPreflop
      ? preflopStrength(player.cards)
      : postflopStrength(player.cards, state.board);

    // Add slight organic randomness
    const noise = (Math.random() - 0.5) * 0.14;
    const strength = Math.max(0, Math.min(1, rawStrength + noise));

    const canRaise = player.chips > toCall && state.raiseCount < 4;
    const minRaiseTo = Math.max(state.currentBet + state.minRaise, state.bigBlind * 2);
    const maxRaiseTo = player.roundBet + player.chips;

    const clampRaise = (amount) => {
      const step = Math.max(10, Math.floor(state.bigBlind / 2));
      const rounded = Math.round(amount / step) * step;
      return Math.max(Math.min(minRaiseTo, maxRaiseTo), Math.min(maxRaiseTo, rounded));
    };

    // Free check available
    if (toCall === 0) {
      const wantsBet = strength > (isPreflop ? 0.58 : 0.55)
        || (Math.random() < profile.bluffRate && strength > 0.25);

      if (canRaise && wantsBet && Math.random() < profile.aggression) {
        const sizeFactor = strength > 0.8 ? 0.75 : (0.45 + Math.random() * 0.25);
        const target = isPreflop
          ? state.bigBlind * (2.5 + (Math.random() < 0.4 ? 0.5 : 0))
          : pot * sizeFactor;
        const raiseTo = clampRaise(state.currentBet + target);
        if (raiseTo >= maxRaiseTo * 0.92 && strength > 0.85) {
          return { action: 'allin', amount: maxRaiseTo };
        }
        return { action: 'raise', amount: raiseTo };
      }
      return { action: 'check' };
    }

    // Facing a bet
    const callThreshold = (isPreflop ? profile.tightness * 0.62 : 0.30) + potOdds * 0.48;
    const isStrongRaise = strength > 0.76;
    const isBluffRaise = Math.random() < profile.bluffRate * 0.65 && strength > 0.30 && toCall < pot * 0.5;

    // Big all-in call check
    const facingAllInRatio = toCall / Math.max(1, player.chips);
    if (facingAllInRatio > 0.75 && strength < 0.64) {
      return { action: 'fold' };
    }

    if (canRaise && (isStrongRaise || isBluffRaise) && Math.random() < profile.aggression) {
      if (strength > 0.92 && maxRaiseTo <= pot * 2.5) {
        return { action: 'allin', amount: maxRaiseTo };
      }
      const raiseTo = clampRaise(
        isPreflop
          ? state.currentBet * (2.6 + Math.random() * 0.6)
          : state.currentBet + Math.max(state.minRaise, pot * (0.55 + Math.random() * 0.35))
      );
      if (raiseTo > state.currentBet) {
        return { action: raiseTo >= maxRaiseTo ? 'allin' : 'raise', amount: raiseTo };
      }
    }

    if (strength >= callThreshold) {
      return { action: 'call' };
    }

    // Calling station occasionally peels loosely
    if (profile.label === '跟注' && toCall <= state.bigBlind * 2 && Math.random() < 0.45) {
      return { action: 'call' };
    }

    return { action: 'fold' };
  }

  return {
    PROFILES,
    decide
  };
})();
