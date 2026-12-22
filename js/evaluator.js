/* ==========================================================
   7-Card Texas Hold'em Hand Evaluator
   Rank 0..9: High Card .. Royal Flush
   ========================================================== */

window.HandEvaluator = (() => {
  const RANK_NAMES = {
    2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9',
    10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A'
  };

  const SUIT_SYMBOLS = { s: '♠', h: '♥', d: '♦', c: '♣' };

  const HAND_CATEGORY_NAMES = [
    '高牌',
    '一对',
    '两对',
    '三条',
    '顺子',
    '同花',
    '葫芦',
    '四条',
    '同花顺',
    '皇家同花顺'
  ];

  const HAND_RANKINGS_GUIDE = [
    { name: '皇家同花顺', desc: '同花色的 A-K-Q-J-10，最强牌型', cards: [['A','s'],['K','s'],['Q','s'],['J','s'],['10','s']] },
    { name: '同花顺', desc: '五张连续的同花色牌', cards: [['9','h'],['8','h'],['7','h'],['6','h'],['5','h']] },
    { name: '四条', desc: '四张点数相同的牌加一张单牌', cards: [['Q','s'],['Q','h'],['Q','d'],['Q','c'],['7','s']] },
    { name: '葫芦', desc: '三条加一对', cards: [['K','s'],['K','h'],['K','d'],['4','c'],['4','s']] },
    { name: '同花', desc: '五张相同花色但点数不连续的牌', cards: [['A','d'],['J','d'],['8','d'],['5','d'],['2','d']] },
    { name: '顺子', desc: '五张点数连续但花色不全相同的牌', cards: [['10','s'],['9','h'],['8','d'],['7','c'],['6','s']] },
    { name: '三条', desc: '三张点数相同的牌加两张单牌', cards: [['8','s'],['8','h'],['8','d'],['K','c'],['3','s']] },
    { name: '两对', desc: '两个不同的对子加一张单牌', cards: [['A','s'],['A','h'],['9','d'],['9','c'],['5','s']] },
    { name: '一对', desc: '两张点数相同的牌加三张单牌', cards: [['J','s'],['J','h'],['A','d'],['7','c'],['3','s']] },
    { name: '高牌', desc: '不构成以上任何牌型，比最大单牌', cards: [['A','s'],['Q','h'],['9','d'],['6','c'],['2','s']] }
  ];

  function cardKey(c) {
    return `${c.r}${c.s}`;
  }

  function formatRank(r) {
    return RANK_NAMES[r] || String(r);
  }

  function findStraight(sortedUniqueRanks) {
    if (sortedUniqueRanks.length < 5) return null;
    // Handle A-5 wheel by appending 1 if Ace (14) exists
    const ranks = sortedUniqueRanks.includes(14)
      ? [...sortedUniqueRanks, 1]
      : sortedUniqueRanks;

    let run = [ranks[0]];
    for (let i = 1; i < ranks.length; i++) {
      if (ranks[i] === ranks[i - 1] - 1) {
        run.push(ranks[i]);
        if (run.length === 5) {
          return run; // highest straight first
        }
      } else {
        run = [ranks[i]];
      }
    }
    return null;
  }

  function evaluate5to7(cards) {
    if (!cards || cards.length < 2) {
      return { rank: -1, score: [], name: '等待发牌', detail: '', bestCards: [] };
    }

    // Group by suit and rank
    const bySuit = { s: [], h: [], d: [], c: [] };
    const byRank = new Map();

    const sorted = [...cards].sort((a, b) => b.r - a.r);
    for (const c of sorted) {
      bySuit[c.s].push(c);
      if (!byRank.has(c.r)) byRank.set(c.r, []);
      byRank.get(c.r).push(c);
    }

    // Check Flush / Straight Flush / Royal Flush
    let flushCards = null;
    for (const s of ['s', 'h', 'd', 'c']) {
      if (bySuit[s].length >= 5) {
        flushCards = bySuit[s];
        break;
      }
    }

    if (flushCards) {
      const uniqueFlushRanks = [...new Set(flushCards.map(c => c.r))].sort((a, b) => b - a);
      const sfRun = findStraight(uniqueFlushRanks);
      if (sfRun) {
        const bestCards = sfRun.map(r => flushCards.find(c => c.r === (r === 1 ? 14 : r)));
        const high = sfRun[0];
        if (high === 14) {
          return {
            rank: 9,
            score: [9, 14],
            name: '皇家同花顺',
            detail: `${SUIT_SYMBOLS[flushCards[0].s]} 皇家同花顺`,
            bestCards
          };
        }
        return {
          rank: 8,
          score: [8, high],
          name: '同花顺',
          detail: `同花顺 (${formatRank(high)}高)`,
          bestCards
        };
      }
    }

    // Count groups by rank
    const groups = [...byRank.entries()]
      .map(([r, list]) => ({ r, count: list.length, list }))
      .sort((a, b) => (b.count - a.count) || (b.r - a.r));

    const quads = groups.filter(g => g.count === 4);
    const trips = groups.filter(g => g.count === 3);
    const pairs = groups.filter(g => g.count === 2);

    // Four of a Kind
    if (quads.length > 0) {
      const q = quads[0];
      const kicker = sorted.find(c => c.r !== q.r);
      const bestCards = [...q.list, ...(kicker ? [kicker] : [])];
      return {
        rank: 7,
        score: [7, q.r, kicker ? kicker.r : 0],
        name: '四条',
        detail: `四条 ${formatRank(q.r)}`,
        bestCards
      };
    }

    // Full House
    if (trips.length > 0 && (trips.length >= 2 || pairs.length >= 1)) {
      const t = trips[0];
      const pCandidates = [...trips.slice(1), ...pairs].sort((a, b) => b.r - a.r);
      const p = pCandidates[0];
      const bestCards = [...t.list, ...p.list.slice(0, 2)];
      return {
        rank: 6,
        score: [6, t.r, p.r],
        name: '葫芦',
        detail: `葫芦 (${formatRank(t.r)}带${formatRank(p.r)})`,
        bestCards
      };
    }

    // Flush
    if (flushCards) {
      const bestCards = flushCards.slice(0, 5);
      return {
        rank: 5,
        score: [5, ...bestCards.map(c => c.r)],
        name: '同花',
        detail: `同花 (${formatRank(bestCards[0].r)}高)`,
        bestCards
      };
    }

    // Straight
    const uniqueRanks = [...byRank.keys()].sort((a, b) => b - a);
    const straightRun = findStraight(uniqueRanks);
    if (straightRun) {
      const bestCards = straightRun.map(r => byRank.get(r === 1 ? 14 : r)[0]);
      const high = straightRun[0];
      return {
        rank: 4,
        score: [4, high],
        name: '顺子',
        detail: `顺子 (${formatRank(high)}高)`,
        bestCards
      };
    }

    // Three of a Kind
    if (trips.length > 0) {
      const t = trips[0];
      const kickers = sorted.filter(c => c.r !== t.r).slice(0, 2);
      return {
        rank: 3,
        score: [3, t.r, ...kickers.map(c => c.r)],
        name: '三条',
        detail: `三条 ${formatRank(t.r)}`,
        bestCards: [...t.list, ...kickers]
      };
    }

    // Two Pair
    if (pairs.length >= 2) {
      const p1 = pairs[0];
      const p2 = pairs[1];
      const kicker = sorted.find(c => c.r !== p1.r && c.r !== p2.r);
      return {
        rank: 2,
        score: [2, p1.r, p2.r, kicker ? kicker.r : 0],
        name: '两对',
        detail: `两对 (${formatRank(p1.r)} 和 ${formatRank(p2.r)})`,
        bestCards: [...p1.list, ...p2.list, ...(kicker ? [kicker] : [])]
      };
    }

    // One Pair
    if (pairs.length === 1) {
      const p = pairs[0];
      const kickers = sorted.filter(c => c.r !== p.r).slice(0, 3);
      return {
        rank: 1,
        score: [1, p.r, ...kickers.map(c => c.r)],
        name: '一对',
        detail: `一对 ${formatRank(p.r)}`,
        bestCards: [...p.list, ...kickers]
      };
    }

    // High Card
    const highCards = sorted.slice(0, 5);
    return {
      rank: 0,
      score: [0, ...highCards.map(c => c.r)],
      name: '高牌',
      detail: `高牌 ${formatRank(highCards[0].r)}`,
      bestCards: highCards
    };
  }

  function compareHands(a, b) {
    const len = Math.max(a.score.length, b.score.length);
    for (let i = 0; i < len; i++) {
      const va = a.score[i] || 0;
      const vb = b.score[i] || 0;
      if (va !== vb) return va - vb;
    }
    return 0;
  }

  // Preflop label & draw hints for hero UI
  function describeLiveHand(holeCards, board) {
    if (!holeCards || holeCards.length < 2) return '';
    if (!board || board.length === 0) {
      const [c1, c2] = [...holeCards].sort((a, b) => b.r - a.r);
      if (c1.r === c2.r) return `起手口袋对 ${formatRank(c1.r)}`;
      const suited = c1.s === c2.s ? '同花' : '杂色';
      return `起手 ${formatRank(c1.r)}${formatRank(c2.r)} ${suited}`;
    }

    const res = evaluate5to7([...holeCards, ...board]);
    const hints = [];

    if (board.length < 5) {
      const all = [...holeCards, ...board];
      const suitCounts = { s: 0, h: 0, d: 0, c: 0 };
      all.forEach(c => suitCounts[c.s]++);
      if (res.rank < 5 && Object.values(suitCounts).some(v => v === 4)) {
        hints.push('同花听牌');
      }

      const ranks = [...new Set(all.map(c => c.r))].sort((a, b) => a - b);
      if (ranks.includes(14)) ranks.unshift(1);
      if (res.rank < 4) {
        let openEnded = false;
        for (let i = 0; i <= ranks.length - 4; i++) {
          if (ranks[i + 3] - ranks[i] === 3) {
            openEnded = true;
            break;
          }
        }
        if (openEnded) hints.push('顺子听牌');
      }
    }

    return hints.length > 0 ? `${res.detail} · ${hints.join(' / ')}` : res.detail;
  }

  return {
    RANK_NAMES,
    SUIT_SYMBOLS,
    HAND_CATEGORY_NAMES,
    HAND_RANKINGS_GUIDE,
    cardKey,
    formatRank,
    evaluate: evaluate5to7,
    compareHands,
    describeLiveHand
  };
})();
