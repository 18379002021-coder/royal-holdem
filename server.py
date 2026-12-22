#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Royal Hold'em — Zero-Dependency Multiplayer Room Server (Python 3.13 stdlib)
Serves static PWA files + REST API for real-time friend rooms with room codes.
"""

import json
import os
import random
import socket
import string
import threading
import time
import urllib.parse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
HOST = "0.0.0.0"
PORT = int(os.environ.get("PORT", "8765"))

SUITS = ["s", "h", "d", "c"]
RANK_NAMES = {
    2: "2", 3: "3", 4: "4", 5: "5", 6: "6", 7: "7", 8: "8", 9: "9",
    10: "10", 11: "J", 12: "Q", 13: "K", 14: "A",
}
SUIT_SYMBOLS = {"s": "♠", "h": "♥", "d": "♦", "c": "♣"}
PHASE_LABELS = {
    "idle": "等待开局",
    "preflop": "翻牌前",
    "flop": "翻牌圈",
    "turn": "转牌圈",
    "river": "河牌圈",
    "showdown": "摊牌结算",
}

AI_ROSTER = [
    {"name": "林墨", "avatar": "墨", "color": "linear-gradient(145deg,#2a4d69,#162938)", "style": "tag", "styleName": "紧凶"},
    {"name": "苏菲", "avatar": "菲", "color": "linear-gradient(145deg,#7a3048,#3d1522)", "style": "lag", "styleName": "松凶"},
    {"name": "陈舟", "avatar": "舟", "color": "linear-gradient(145deg,#2c5e4f,#153028)", "style": "solid", "styleName": "稳健"},
    {"name": "安娜", "avatar": "娜", "color": "linear-gradient(145deg,#5a3b7a,#2c1c3d)", "style": "calling", "styleName": "跟注"},
    {"name": "陆离", "avatar": "离", "color": "linear-gradient(145deg,#7a5328,#3a2610)", "style": "rock", "styleName": "保守"},
    {"name": "顾野", "avatar": "野", "color": "linear-gradient(145deg,#355c7d,#1b2e40)", "style": "lag", "styleName": "松凶"},
    {"name": "白露", "avatar": "露", "color": "linear-gradient(145deg,#6c3b5f,#331c2d)", "style": "tag", "styleName": "紧凶"},
    {"name": "沈川", "avatar": "川", "color": "linear-gradient(145deg,#3e6149,#1d2e22)", "style": "solid", "styleName": "稳健"},
]

ROOMS_LOCK = threading.Lock()
ROOMS = {}


def card_key(c):
    return f"{c['r']}{c['s']}"


def fmt_rank(r):
    return RANK_NAMES.get(r, str(r))


def gen_room_code():
    chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    for _ in range(100):
        code = "".join(random.choice(chars) for _ in range(6))
        if code not in ROOMS:
            return code
    return "".join(random.choice(string.ascii_uppercase + string.digits) for _ in range(6))


def gen_id():
    return "".join(random.choice("abcdef0123456789") for _ in range(12))


def find_straight(sorted_unique):
    if len(sorted_unique) < 5:
        return None
    ranks = sorted_unique + [1] if 14 in sorted_unique else list(sorted_unique)
    run = [ranks[0]]
    for i in range(1, len(ranks)):
        if ranks[i] == ranks[i - 1] - 1:
            run.append(ranks[i])
            if len(run) == 5:
                return run
        else:
            run = [ranks[i]]
    return None


def evaluate_hand(cards):
    if not cards or len(cards) < 2:
        return {"rank": -1, "score": [], "name": "等待发牌", "detail": "", "bestCards": []}

    sorted_cards = sorted(cards, key=lambda c: c["r"], reverse=True)
    by_suit = {s: [] for s in SUITS}
    by_rank = {}
    for c in sorted_cards:
        by_suit[c["s"]].append(c)
        by_rank.setdefault(c["r"], []).append(c)

    flush_cards = None
    for s in SUITS:
        if len(by_suit[s]) >= 5:
            flush_cards = by_suit[s]
            break

    if flush_cards:
        uniq = sorted({c["r"] for c in flush_cards}, reverse=True)
        sf = find_straight(uniq)
        if sf:
            best = [next(c for c in flush_cards if c["r"] == (14 if r == 1 else r)) for r in sf]
            high = sf[0]
            if high == 14:
                return {
                    "rank": 9,
                    "score": [9, 14],
                    "name": "皇家同花顺",
                    "detail": f"{SUIT_SYMBOLS[flush_cards[0]['s']]} 皇家同花顺",
                    "bestCards": best,
                }
            return {
                "rank": 8,
                "score": [8, high],
                "name": "同花顺",
                "detail": f"同花顺 ({fmt_rank(high)}高)",
                "bestCards": best,
            }

    groups = sorted(
        [{"r": r, "count": len(lst), "list": lst} for r, lst in by_rank.items()],
        key=lambda g: (g["count"], g["r"]),
        reverse=True,
    )
    quads = [g for g in groups if g["count"] == 4]
    trips = [g for g in groups if g["count"] == 3]
    pairs = [g for g in groups if g["count"] == 2]

    if quads:
        q = quads[0]
        kicker = next((c for c in sorted_cards if c["r"] != q["r"]), None)
        best = q["list"] + ([kicker] if kicker else [])
        return {"rank": 7, "score": [7, q["r"], kicker["r"] if kicker else 0], "name": "四条", "detail": f"四条 {fmt_rank(q['r'])}", "bestCards": best}

    if trips and (len(trips) >= 2 or pairs):
        t = trips[0]
        pc = sorted(trips[1:] + pairs, key=lambda g: g["r"], reverse=True)[0]
        return {"rank": 6, "score": [6, t["r"], pc["r"]], "name": "葫芦", "detail": f"葫芦 ({fmt_rank(t['r'])}带{fmt_rank(pc['r'])})", "bestCards": t["list"] + pc["list"][:2]}

    if flush_cards:
        best = flush_cards[:5]
        return {"rank": 5, "score": [5] + [c["r"] for c in best], "name": "同花", "detail": f"同花 ({fmt_rank(best[0]['r'])}高)", "bestCards": best}

    uniq_ranks = sorted(by_rank.keys(), reverse=True)
    st = find_straight(uniq_ranks)
    if st:
        best = [by_rank[14 if r == 1 else r][0] for r in st]
        return {"rank": 4, "score": [4, st[0]], "name": "顺子", "detail": f"顺子 ({fmt_rank(st[0])}高)", "bestCards": best}

    if trips:
        t = trips[0]
        kickers = [c for c in sorted_cards if c["r"] != t["r"]][:2]
        return {"rank": 3, "score": [3, t["r"]] + [c["r"] for c in kickers], "name": "三条", "detail": f"三条 {fmt_rank(t['r'])}", "bestCards": t["list"] + kickers}

    if len(pairs) >= 2:
        p1, p2 = pairs[0], pairs[1]
        kicker = next((c for c in sorted_cards if c["r"] not in (p1["r"], p2["r"])), None)
        return {"rank": 2, "score": [2, p1["r"], p2["r"], kicker["r"] if kicker else 0], "name": "两对", "detail": f"两对 ({fmt_rank(p1['r'])} 和 {fmt_rank(p2['r'])})", "bestCards": p1["list"] + p2["list"] + ([kicker] if kicker else [])}

    if pairs:
        p = pairs[0]
        kickers = [c for c in sorted_cards if c["r"] != p["r"]][:3]
        return {"rank": 1, "score": [1, p["r"]] + [c["r"] for c in kickers], "name": "一对", "detail": f"一对 {fmt_rank(p['r'])}", "bestCards": p["list"] + kickers}

    high = sorted_cards[:5]
    return {"rank": 0, "score": [0] + [c["r"] for c in high], "name": "高牌", "detail": f"高牌 {fmt_rank(high[0]['r'])}", "bestCards": high}


def compare_hands(a, b):
    sa, sb = a["score"], b["score"]
    for i in range(max(len(sa), len(sb))):
        va = sa[i] if i < len(sa) else 0
        vb = sb[i] if i < len(sb) else 0
        if va != vb:
            return va - vb
    return 0


def preflop_strength(cards):
    a, b = sorted(cards, key=lambda c: c["r"], reverse=True)
    base = {14: 10, 13: 8, 12: 7, 11: 6, 10: 5, 9: 4.5, 8: 4, 7: 3.5, 6: 3, 5: 2.5, 4: 2, 3: 1.5, 2: 1}
    s = base[a["r"]]
    if a["r"] == b["r"]:
        s = max(5, s * 2)
    else:
        if a["s"] == b["s"]:
            s += 2
        gap = a["r"] - b["r"] - 1
        if gap == 1: s -= 1
        elif gap == 2: s -= 2
        elif gap == 3: s -= 4
        elif gap >= 4: s -= 5
        if gap <= 1 and a["r"] < 12: s += 1
    return max(0.0, min(1.0, s / 16.0))


def ai_decide(player, room):
    to_call = max(0, room.current_bet - player["roundBet"])
    pot = max(room.big_blind, room.pot)
    pot_odds = to_call / (pot + to_call) if to_call > 0 else 0
    if room.phase == "preflop":
        strength = preflop_strength(player["cards"])
    else:
        ev = evaluate_hand(player["cards"] + room.board)
        r = ev["rank"]
        if r >= 6: strength = 0.94
        elif r == 5: strength = 0.87
        elif r == 4: strength = 0.82
        elif r == 3: strength = 0.76
        elif r == 2: strength = 0.66
        elif r == 1: strength = 0.48
        else: strength = 0.22
    strength = max(0.0, min(1.0, strength + (random.random() - 0.5) * 0.16))
    can_raise = player["chips"] > to_call and room.raise_count < 3
    min_raise_to = max(room.current_bet + room.min_raise, room.big_blind * 2)
    max_raise_to = player["roundBet"] + player["chips"]

    if to_call == 0:
        if can_raise and strength > 0.62 and random.random() < 0.55:
            amt = min(max_raise_to, max(min_raise_to, int(pot * 0.6)))
            return ("raise", amt)
        return ("check", 0)
    if can_raise and strength > 0.78 and random.random() < 0.55:
        amt = min(max_raise_to, max(min_raise_to, room.current_bet + int(pot * 0.65)))
        return ("allin" if amt >= max_raise_to else "raise", amt)
    if strength >= 0.34 + pot_odds * 0.45:
        return ("call", 0)
    return ("fold", 0)


class PokerRoom:
    def __init__(self, code, host_name, max_players=9, sb=25, bb=50):
        self.code = code
        self.max_players = max(2, min(9, int(max_players)))
        self.small_blind = int(sb)
        self.big_blind = int(bb)
        self.starting_stack = self.big_blind * 100
        self.players = []
        self.host_id = None
        self.deck = []
        self.board = []
        self.phase = "idle"
        self.hand_number = 0
        self.dealer_index = -1
        self.sb_index = -1
        self.bb_index = -1
        self.current_player_index = -1
        self.current_bet = 0
        self.min_raise = self.big_blind
        self.raise_count = 0
        self.pot = 0
        self.pots = []
        self.summary = None
        self.reveal_all = False
        self.log = []
        self.chat = []
        self.event_seq = 0
        self.last_event = None
        self.updated_at = time.time()
        self.ai_next_time = 0.0
        self.runout_next_time = 0.0

        p = self.add_player(host_name, is_bot=False)
        self.host_id = p["id"]
        self.add_chat("系统", f"房间 {code} 已创建，复制房间码分享给朋友即可入座！", "system", -1)

    def bump(self):
        self.updated_at = time.time()

    def emit_event(self, ev_type, seat=-1):
        self.event_seq += 1
        self.last_event = {"seq": self.event_seq, "type": ev_type, "seat": seat}

    def add_log(self, text, kind=""):
        self.log.insert(0, {"text": text, "type": kind, "ts": time.time()})
        if len(self.log) > 80:
            self.log.pop()

    def add_chat(self, sender, text, kind="ai", seat=-1):
        self.event_seq += 1
        self.chat.append({
            "seq": self.event_seq,
            "sender": sender,
            "text": text[:60],
            "kind": kind,
            "seat": seat,
            "ts": time.time(),
        })
        if len(self.chat) > 60:
            self.chat.pop(0)
        self.bump()

    def add_player(self, name, is_bot=False, bot_template=None):
        if len(self.players) >= self.max_players:
            return None
        pid = gen_id()
        seat = len(self.players)
        if is_bot and bot_template:
            p = {
                "id": pid,
                "seat": seat,
                "name": bot_template["name"],
                "avatar": bot_template["avatar"],
                "color": bot_template["color"],
                "isBot": True,
                "style": bot_template["style"],
                "styleName": bot_template["styleName"],
            }
        else:
            clean = (name or "玩家").strip()[:14] or "玩家"
            hue_colors = [
                "linear-gradient(145deg,#99752a,#4a360b)",
                "linear-gradient(145deg,#2d6a87,#163647)",
                "linear-gradient(145deg,#7a3656,#3b1829)",
                "linear-gradient(145deg,#2f7357,#163b2c)",
                "linear-gradient(145deg,#66458a,#2f1f42)",
                "linear-gradient(145deg,#8a5a2b,#422912)",
            ]
            p = {
                "id": pid,
                "seat": seat,
                "name": clean,
                "avatar": clean[:1].upper(),
                "color": hue_colors[seat % len(hue_colors)],
                "isBot": False,
                "style": "human",
                "styleName": "好友",
            }
        is_mid_hand = self.phase not in ("idle", "showdown")
        p.update({
            "chips": self.starting_stack,
            "totalBuyIn": self.starting_stack,
            "rebuyCount": 0,
            "pendingRebuy": 0,
            "handsPlayed": 0,
            "handsWon": 0,
            "vpipCount": 0,
            "pfrCount": 0,
            "threeBetOpp": 0,
            "threeBetCount": 0,
            "_vpipThisHand": False,
            "_pfrThisHand": False,
            "_threeBetOppThisHand": False,
            "cards": [],
            "spectating": is_mid_hand,
            "folded": is_mid_hand,
            "allIn": False,
            "busted": False,
            "roundBet": 0,
            "totalBet": 0,
            "lastAction": "观战中" if is_mid_hand else None,
            "lastActionType": "spectate" if is_mid_hand else None,
            "isWinner": False,
            "winAmount": 0,
            "handResult": None,
            "actedThisRound": is_mid_hand,
        })
        self.players.append(p)
        self.bump()
        return p

    def add_bot(self):
        if len(self.players) >= self.max_players:
            return None
        used = {p["name"] for p in self.players if p["isBot"]}
        avail = [b for b in AI_ROSTER if b["name"] not in used]
        tmpl = avail[0] if avail else random.choice(AI_ROSTER)
        p = self.add_player(tmpl["name"], is_bot=True, bot_template=tmpl)
        if p:
            self.add_chat("系统", f"AI 玩家 {p['name']} 已加入房间", "system", -1)
        return p

    def find_player(self, pid):
        return next((p for p in self.players if p["id"] == pid), None)

    def next_occupied(self, from_idx, pred):
        n = len(self.players)
        if n == 0:
            return -1
        for step in range(1, n + 1):
            idx = (from_idx + step) % n
            if pred(self.players[idx]):
                return idx
        return -1

    def in_hand(self):
        return [p for p in self.players if not p["busted"] and not p["folded"]]

    def can_act(self):
        return [p for p in self.players if not p["busted"] and not p["folded"] and not p["allIn"]]

    def post_bet(self, p, requested, label=None, kind="call"):
        actual = min(p["chips"], requested)
        p["chips"] -= actual
        p["roundBet"] += actual
        p["totalBet"] += actual
        if p["chips"] == 0:
            p["allIn"] = True
        if label:
            p["lastAction"] = label
            p["lastActionType"] = kind
        return actual

    def update_pots(self):
        levels = sorted({p["totalBet"] for p in self.players if p["totalBet"] > 0})
        pots = []
        prev = 0
        for lvl in levels:
            diff = lvl - prev
            if diff <= 0:
                continue
            amount = 0
            eligible = []
            for p in self.players:
                if p["totalBet"] >= lvl:
                    amount += diff
                    if not p["folded"] and not p["busted"]:
                        eligible.append(p["id"])
                elif p["totalBet"] > prev:
                    amount += p["totalBet"] - prev
            if amount > 0:
                key = ",".join(eligible)
                if pots and pots[-1]["key"] == key:
                    pots[-1]["amount"] += amount
                else:
                    pots.append({"amount": amount, "eligible": eligible, "key": key})
            prev = lvl
        self.pots = [{"name": "主池" if i == 0 else f"边池{i}", "amount": pt["amount"], "eligible": pt["eligible"]} for i, pt in enumerate(pots)]
        self.pot = sum(p["totalBet"] for p in self.players)

    def start_hand(self):
        # Apply queued rebuys and auto-rebuy busted bots
        for p in self.players:
            if p["pendingRebuy"] > 0:
                add_cash = p["pendingRebuy"]
                p["pendingRebuy"] = 0
                p["chips"] += add_cash
                p["totalBuyIn"] += add_cash
                p["rebuyCount"] += 1
                p["busted"] = False
                self.add_log(f"{p['name']} 预约补码生效 +{(add_cash/self.big_blind):.1f} BB", "phase")
            if p["chips"] <= 0:
                if p["isBot"]:
                    p["chips"] = self.starting_stack
                    p["totalBuyIn"] += self.starting_stack
                    p["rebuyCount"] += 1
                    p["busted"] = False
                    self.add_log(f"{p['name']} 补码 100 BB 重新入局", "phase")
                else:
                    p["busted"] = True
                    p["chips"] = 0

        alive = [p for p in self.players if not p["busted"]]
        if len(alive) < 2:
            return False, "至少需要 2 位有筹码的玩家才能开局"

        self.hand_number += 1
        self.deck = [{"r": r, "s": s} for s in SUITS for r in range(2, 15)]
        random.shuffle(self.deck)
        self.board = []
        self.phase = "preflop"
        self.current_bet = 0
        self.min_raise = self.big_blind
        self.raise_count = 0
        self.pot = 0
        self.pots = []
        self.summary = None
        self.reveal_all = False
        self.ai_next_time = 0.0
        self.runout_next_time = 0.0

        for p in self.players:
            p["spectating"] = False
            if not p["busted"]:
                p["handsPlayed"] = p.get("handsPlayed", 0) + 1
            p["_vpipThisHand"] = False
            p["_pfrThisHand"] = False
            p["_threeBetOppThisHand"] = False
            p["cards"] = []
            p["folded"] = p["busted"]
            p["allIn"] = False
            p["roundBet"] = 0
            p["totalBet"] = 0
            p["lastAction"] = None
            p["lastActionType"] = None
            p["isWinner"] = False
            p["winAmount"] = 0
            p["handResult"] = None
            p["actedThisRound"] = False

        self.dealer_index = self.next_occupied(self.dealer_index, lambda x: not x["busted"])
        if len(alive) == 2:
            self.sb_index = self.dealer_index
            self.bb_index = self.next_occupied(self.sb_index, lambda x: not x["busted"])
        else:
            self.sb_index = self.next_occupied(self.dealer_index, lambda x: not x["busted"])
            self.bb_index = self.next_occupied(self.sb_index, lambda x: not x["busted"])

        for _ in range(2):
            for p in self.players:
                if not p["busted"]:
                    p["cards"].append(self.deck.pop())

        self.post_bet(self.players[self.sb_index], self.small_blind, f"小盲 ${self.small_blind}", "call")
        self.post_bet(self.players[self.bb_index], self.big_blind, f"大盲 ${self.big_blind}", "raise")
        self.current_bet = max(self.players[self.sb_index]["roundBet"], self.players[self.bb_index]["roundBet"])
        self.min_raise = self.big_blind
        self.update_pots()
        self.current_player_index = self.next_occupied(self.bb_index, lambda x: not x["busted"] and not x["folded"] and not x["allIn"])

        self.add_log(f"第 #{self.hand_number} 局开始 · 盲注 ${self.small_blind}/${self.big_blind}", "phase")
        self.emit_event("deal")
        self.schedule_ai()
        self.bump()
        return True, "ok"

    def request_rebuy(self, pid, amount_bb):
        p = self.find_player(pid)
        if not p:
            return False, "玩家不存在"
        threshold = self.big_blind * 50
        max_stack = self.big_blind * 100
        effective = p["chips"] + p["pendingRebuy"]
        if effective >= threshold:
            return False, f"当前筹码 {(effective/self.big_blind):.1f} BB ≥ 50 BB，暂不可补码"
        max_add = max(0, max_stack - effective)
        req_cash = int(round(float(amount_bb) * self.big_blind))
        add_cash = min(max_add, max(1, req_cash))
        if add_cash <= 0:
            return False, "已达到 100 BB 上限"

        can_now = self.phase in ("idle", "showdown") or p["folded"] or p["busted"]
        actual_bb = round(add_cash / self.big_blind, 1)
        if can_now:
            p["chips"] += add_cash
            p["totalBuyIn"] += add_cash
            p["rebuyCount"] += 1
            p["busted"] = False
            self.add_log(f"{p['name']} 补码 {actual_bb} BB（${add_cash:,}）", "phase")
            self.emit_event("chip", p["seat"])
            self.bump()
            return True, f"已补码 {actual_bb} BB"
        p["pendingRebuy"] += add_cash
        self.add_log(f"{p['name']} 已预约补码 {actual_bb} BB，本局结束后生效", "phase")
        self.bump()
        return True, f"已预约补码 {actual_bb} BB，本局结束后自动生效"

    def perform_action(self, pid, action, amount=0):
        if self.phase in ("idle", "showdown"):
            return False, "当前不在行动阶段"
        cur = self.players[self.current_player_index] if 0 <= self.current_player_index < len(self.players) else None
        if not cur or cur["id"] != pid:
            return False, "还没轮到你行动"
        if cur["folded"] or cur["allIn"] or cur["busted"]:
            return False, "当前无法行动"

        to_call = max(0, self.current_bet - cur["roundBet"])

        # Track preflop stats (VPIP / PFR / 3-bet)
        if self.phase == "preflop":
            if self.raise_count == 1 and not cur.get("_threeBetOppThisHand"):
                cur["threeBetOpp"] = cur.get("threeBetOpp", 0) + 1
                cur["_threeBetOppThisHand"] = True
            if (action == "call" and to_call > 0) or action in ("raise", "allin"):
                if not cur.get("_vpipThisHand"):
                    cur["vpipCount"] = cur.get("vpipCount", 0) + 1
                    cur["_vpipThisHand"] = True
            if action in ("raise", "allin"):
                if not cur.get("_pfrThisHand"):
                    cur["pfrCount"] = cur.get("pfrCount", 0) + 1
                    cur["_pfrThisHand"] = True
                if self.raise_count == 1:
                    cur["threeBetCount"] = cur.get("threeBetCount", 0) + 1
        if action == "fold":
            cur["folded"] = True
            cur["actedThisRound"] = True
            cur["lastAction"] = "弃牌"
            cur["lastActionType"] = "fold"
            self.add_log(f"{cur['name']} 弃牌")
            self.emit_event("fold", cur["seat"])
        elif action == "check":
            if to_call > 0:
                return self.perform_action(pid, "call")
            cur["actedThisRound"] = True
            cur["lastAction"] = "过牌"
            cur["lastActionType"] = "check"
            self.add_log(f"{cur['name']} 过牌")
            self.emit_event("check", cur["seat"])
        elif action == "call":
            paid = self.post_bet(cur, to_call)
            cur["actedThisRound"] = True
            if cur["allIn"]:
                cur["lastAction"] = f"全下 ${cur['roundBet']}"
                cur["lastActionType"] = "allin"
                self.add_log(f"{cur['name']} 全下跟注 ${paid}")
                self.emit_event("allin", cur["seat"])
            else:
                cur["lastAction"] = "过牌" if paid == 0 else f"跟注 ${paid}"
                cur["lastActionType"] = "check" if paid == 0 else "call"
                self.add_log(f"{cur['name']} 过牌" if paid == 0 else f"{cur['name']} 跟注 ${paid}")
                self.emit_event("check" if paid == 0 else "chip", cur["seat"])
        elif action in ("raise", "allin"):
            max_to = cur["roundBet"] + cur["chips"]
            target = max_to if action == "allin" else int(round(amount))
            target = min(max_to, max(cur["roundBet"], target))
            if target <= self.current_bet:
                return self.perform_action(pid, "call")
            diff = target - self.current_bet
            self.post_bet(cur, target - cur["roundBet"])
            if diff >= self.min_raise:
                self.min_raise = diff
                self.raise_count += 1
            self.current_bet = cur["roundBet"]
            for other in self.players:
                if other["id"] != cur["id"] and not other["folded"] and not other["allIn"] and not other["busted"]:
                    other["actedThisRound"] = False
            cur["actedThisRound"] = True
            if cur["allIn"]:
                cur["lastAction"] = f"全下 ${cur['roundBet']}"
                cur["lastActionType"] = "allin"
                self.add_log(f"{cur['name']} 全下至 ${cur['roundBet']}")
                self.emit_event("allin", cur["seat"])
            else:
                cur["lastAction"] = f"加注 ${cur['roundBet']}"
                cur["lastActionType"] = "raise"
                self.add_log(f"{cur['name']} 加注至 ${cur['roundBet']}")
                self.emit_event("raise", cur["seat"])
        else:
            return False, "未知动作"

        self.update_pots()
        rem = self.in_hand()
        if len(rem) == 1:
            self.award_fold_winner(rem[0])
            return True, "ok"

        ca = self.can_act()
        if len(ca) == 0 or all(p["actedThisRound"] and p["roundBet"] == self.current_bet for p in ca):
            self.advance_phase()
        else:
            self.current_player_index = self.next_occupied(self.current_player_index, lambda x: not x["busted"] and not x["folded"] and not x["allIn"])
            self.schedule_ai()
        self.bump()
        return True, "ok"

    def advance_phase(self):
        for p in self.players:
            p["roundBet"] = 0
            p["actedThisRound"] = False
            if not p["folded"] and not p["allIn"] and not p["busted"]:
                p["lastAction"] = None
                p["lastActionType"] = None
        self.current_bet = 0
        self.min_raise = self.big_blind
        self.raise_count = 0

        if self.phase == "preflop":
            self.phase = "flop"
            self.deck.pop()
            self.board.extend([self.deck.pop(), self.deck.pop(), self.deck.pop()])
            self.add_log("发出翻牌圈", "phase")
            self.emit_event("flip")
        elif self.phase == "flop":
            self.phase = "turn"
            self.deck.pop()
            self.board.append(self.deck.pop())
            self.add_log("发出转牌圈", "phase")
            self.emit_event("flip")
        elif self.phase == "turn":
            self.phase = "river"
            self.deck.pop()
            self.board.append(self.deck.pop())
            self.add_log("发出河牌圈", "phase")
            self.emit_event("flip")
        elif self.phase == "river":
            self.resolve_showdown()
            return

        if len(self.can_act()) <= 1:
            self.reveal_all = True
            self.current_player_index = -1
            self.runout_next_time = time.time() + 1.0
            self.bump()
            return

        self.current_player_index = self.next_occupied(self.dealer_index, lambda x: not x["busted"] and not x["folded"] and not x["allIn"])
        self.schedule_ai()
        self.bump()

    def award_fold_winner(self, winner):
        self.phase = "showdown"
        self.current_player_index = -1
        won = self.pot
        winner["chips"] += won
        winner["isWinner"] = True
        winner["winAmount"] = won
        winner["handsWon"] = winner.get("handsWon", 0) + 1
        winner["lastAction"] = f"赢得 ${won}"
        winner["lastActionType"] = "win"
        self.summary = {
            "winners": [{
                "id": winner["id"],
                "name": winner["name"],
                "amount": won,
                "amountBB": round(won / self.big_blind, 1),
                "handName": "对手全部弃牌",
            }],
            "totalPot": won,
            "winningCardKeys": [],
        }
        self.add_log(f"{winner['name']} 赢得底池 ${won:,}（+{(won/self.big_blind):.1f} BB）", "win")
        self.emit_event("win", winner["seat"])
        self.bump()

    def resolve_showdown(self):
        self.phase = "showdown"
        self.reveal_all = True
        self.current_player_index = -1
        contenders = self.in_hand()
        for p in contenders:
            p["handResult"] = evaluate_hand(p["cards"] + self.board)
        self.update_pots()

        win_keys = set()
        win_totals = {}
        for pot_obj in self.pots:
            elig = [p for p in contenders if p["id"] in pot_obj["eligible"]]
            if not elig:
                continue
            best = elig[0]["handResult"]
            for p in elig[1:]:
                if compare_hands(p["handResult"], best) > 0:
                    best = p["handResult"]
            winners = [p for p in elig if compare_hands(p["handResult"], best) == 0]
            share = pot_obj["amount"] // len(winners)
            rem = pot_obj["amount"] - share * len(winners)
            for w in winners:
                bonus = 1 if rem > 0 else 0
                if rem > 0:
                    rem -= 1
                gain = share + bonus
                w["chips"] += gain
                w["isWinner"] = True
                w["winAmount"] += gain
                win_totals[w["id"]] = win_totals.get(w["id"], 0) + gain
                for c in w["handResult"]["bestCards"]:
                    win_keys.add(card_key(c))

        ws = []
        for pid, amt in win_totals.items():
            p = self.find_player(pid)
            if not p:
                continue
            p["handsWon"] = p.get("handsWon", 0) + 1
            p["lastAction"] = f"赢得 ${amt}"
            p["lastActionType"] = "win"
            ws.append({
                "id": p["id"],
                "name": p["name"],
                "amount": amt,
                "amountBB": round(amt / self.big_blind, 1),
                "handName": p["handResult"]["detail"] if p["handResult"] else "",
            })
            self.add_log(f"{p['name']} 凭【{p['handResult']['detail']}】赢得 ${amt:,}（+{(amt/self.big_blind):.1f} BB）", "win")

        self.summary = {"winners": ws, "totalPot": self.pot, "winningCardKeys": list(win_keys)}
        self.emit_event("win", 0)
        self.bump()

    def schedule_ai(self):
        if self.phase in ("idle", "showdown"):
            self.ai_next_time = 0.0
            return
        cur = self.players[self.current_player_index] if 0 <= self.current_player_index < len(self.players) else None
        if cur and cur["isBot"]:
            self.ai_next_time = time.time() + 0.85
        else:
            self.ai_next_time = 0.0

    def tick(self):
        now = time.time()
        if self.runout_next_time and now >= self.runout_next_time:
            self.runout_next_time = 0.0
            self.advance_phase()
        elif self.ai_next_time and now >= self.ai_next_time:
            self.ai_next_time = 0.0
            if self.phase not in ("idle", "showdown") and 0 <= self.current_player_index < len(self.players):
                cur = self.players[self.current_player_index]
                if cur["isBot"] and not cur["folded"] and not cur["allIn"] and not cur["busted"]:
                    act, amt = ai_decide(cur, self)
                    self.perform_action(cur["id"], act, amt)

    def snapshot_for(self, viewer_id):
        n = len(self.players)
        # Rotate seats so viewer is always at visual seat 0 (bottom center)
        viewer_idx = next((i for i, p in enumerate(self.players) if p["id"] == viewer_id), 0)
        bb = self.big_blind or 1

        proj_players = []
        for offset in range(n):
            idx = (viewer_idx + offset) % n
            p = self.players[idx]
            show_cards = (p["id"] == viewer_id) or ((self.reveal_all or self.phase == "showdown") and not p["folded"])
            hp = p.get("handsPlayed", 0)
            opp = p.get("threeBetOpp", 0)
            proj_players.append({
                "id": p["id"],
                "seat": offset,
                "name": p["name"],
                "avatar": p["avatar"],
                "color": p["color"],
                "isHero": p["id"] == viewer_id,
                "isBot": p["isBot"],
                "style": p["style"],
                "styleName": p["styleName"],
                "chips": p["chips"],
                "totalBuyIn": p["totalBuyIn"],
                "rebuyCount": p["rebuyCount"],
                "pendingRebuy": p["pendingRebuy"] if p["id"] == viewer_id else 0,
                "stackBB": round(p["chips"] / bb, 1),
                "netChips": p["chips"] - p["totalBuyIn"],
                "netBB": round((p["chips"] - p["totalBuyIn"]) / bb, 1),
                "stats": {
                    "handsPlayed": hp,
                    "handsWon": p.get("handsWon", 0),
                    "winRate": round(p.get("handsWon", 0) / hp * 100, 1) if hp > 0 else 0,
                    "vpipPct": round(p.get("vpipCount", 0) / hp * 100, 1) if hp > 0 else 0,
                    "pfrPct": round(p.get("pfrCount", 0) / hp * 100, 1) if hp > 0 else 0,
                    "threeBetCount": p.get("threeBetCount", 0),
                    "threeBetOpp": opp,
                    "threeBetPct": round(p.get("threeBetCount", 0) / opp * 100, 1) if opp > 0 else 0,
                },
                "cards": p["cards"] if show_cards else ([{"r": 0, "s": "s"}, {"r": 0, "s": "s"}] if p["cards"] and not p["busted"] else []),
                "hiddenCards": (not show_cards) and bool(p["cards"]),
                "spectating": p.get("spectating", False),
                "folded": p["folded"],
                "allIn": p["allIn"],
                "busted": p["busted"],
                "roundBet": p["roundBet"],
                "totalBet": p["totalBet"],
                "lastAction": p["lastAction"],
                "lastActionType": p["lastActionType"],
                "isWinner": p["isWinner"],
                "winAmount": p["winAmount"],
                "handResult": p["handResult"] if (p["handResult"] and show_cards) else None,
            })

        def rot(idx):
            return (idx - viewer_idx) % n if idx >= 0 and n > 0 else -1

        viewer = self.find_player(viewer_id)
        hero_controls = None
        if viewer and self.phase not in ("idle", "showdown") and self.current_player_index == viewer_idx and not viewer["folded"] and not viewer["allIn"]:
            to_call = max(0, self.current_bet - viewer["roundBet"])
            max_to = viewer["roundBet"] + viewer["chips"]
            min_to = min(max_to, max(self.current_bet + self.min_raise, self.big_blind))
            hero_controls = {
                "toCall": to_call,
                "canCheck": to_call == 0,
                "canRaise": viewer["chips"] > to_call,
                "minRaiseTo": min_to,
                "maxRaiseTo": max_to,
                "currentBet": self.current_bet,
                "heroRoundBet": viewer["roundBet"],
                "pot": self.pot,
            }

        summary = None
        if self.summary:
            summary = {
                "winners": [{**w, "isHero": w["id"] == viewer_id} for w in self.summary["winners"]],
                "totalPot": self.summary["totalPot"],
                "winningCardKeys": self.summary["winningCardKeys"],
            }

        # Rotate chat seats to viewer perspective
        chat_proj = []
        for m in self.chat[-40:]:
            s = rot(m["seat"]) if m["seat"] >= 0 else -1
            chat_proj.append({**m, "seat": s})

        return {
            "isOnline": True,
            "roomCode": self.code,
            "isHost": viewer_id == self.host_id,
            "playerId": viewer_id,
            "maxPlayers": self.max_players,
            "seatCount": n,
            "startingStack": self.starting_stack,
            "handNumber": self.hand_number,
            "phase": self.phase,
            "phaseLabel": PHASE_LABELS.get(self.phase, "等待开局"),
            "smallBlind": self.small_blind,
            "bigBlind": self.big_blind,
            "dealerIndex": rot(self.dealer_index),
            "sbIndex": rot(self.sb_index),
            "bbIndex": rot(self.bb_index),
            "currentPlayerIndex": rot(self.current_player_index),
            "currentBet": self.current_bet,
            "minRaise": self.min_raise,
            "pot": self.pot,
            "pots": [{"name": pt["name"], "amount": pt["amount"]} for pt in self.pots],
            "board": self.board,
            "revealAll": self.reveal_all,
            "pendingRebuy": viewer["pendingRebuy"] if viewer else 0,
            "players": proj_players,
            "heroControls": hero_controls,
            "summary": summary,
            "heroBusted": bool(viewer and viewer["busted"]),
            "log": self.log[:40],
            "chat": chat_proj,
            "lastEvent": {**self.last_event, "seat": rot(self.last_event["seat"]) if self.last_event["seat"] >= 0 else -1} if self.last_event else None,
        }


def ticker_loop():
    while True:
        time.sleep(0.2)
        with ROOMS_LOCK:
            for room in list(ROOMS.values()):
                room.tick()


class PokerHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT_DIR, **kwargs)

    def log_message(self, format, *args):
        pass  # Keep stdout clean

    def send_json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8")
        try:
            return json.loads(raw)
        except Exception:
            return {}

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        parts = [p for p in parsed.path.split("/") if p]
        if parsed.path == "/.well-known/assetlinks.json":
            al_path = os.path.join(ROOT_DIR, "assetlinks.json")
            if os.path.isfile(al_path):
                with open(al_path, "rb") as f:
                    blob = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(blob)))
                self.end_headers()
                self.wfile.write(blob)
                return
            return self.send_json(200, [])
        if parsed.path == "/download/app":
            zip_path = os.path.join(ROOT_DIR, "皇家德州-好友联机包.zip")
            if not os.path.isfile(zip_path):
                return self.send_json(404, {"error": "安装包尚未生成"})
            with open(zip_path, "rb") as f:
                blob = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Disposition", 'attachment; filename="royal-holdem-app.zip"')
            self.send_header("Content-Length", str(len(blob)))
            self.end_headers()
            self.wfile.write(blob)
            return
        if len(parts) == 4 and parts[0] == "api" and parts[1] == "rooms" and parts[3] == "state":
            code = parts[2].upper()
            qs = urllib.parse.parse_qs(parsed.query)
            pid = qs.get("playerId", [""])[0]
            with ROOMS_LOCK:
                room = ROOMS.get(code)
                if not room:
                    return self.send_json(404, {"error": "房间不存在或已关闭"})
                if not room.find_player(pid):
                    return self.send_json(404, {"error": "你不在此房间中"})
                return self.send_json(200, room.snapshot_for(pid))
        return super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        parts = [p for p in parsed.path.split("/") if p]
        data = self.read_json()

        # Create Room
        if parts == ["api", "rooms"]:
            with ROOMS_LOCK:
                code = gen_room_code()
                room = PokerRoom(
                    code=code,
                    host_name=data.get("nickname", "房主"),
                    max_players=data.get("maxPlayers", 9),
                    sb=data.get("smallBlind", 25),
                    bb=data.get("bigBlind", 50),
                )
                ROOMS[code] = room
                return self.send_json(200, {"roomCode": code, "playerId": room.host_id, "state": room.snapshot_for(room.host_id)})

        # Join Room
        if parts == ["api", "rooms", "join"]:
            code = str(data.get("roomCode", "")).strip().upper()
            with ROOMS_LOCK:
                room = ROOMS.get(code)
                if not room:
                    return self.send_json(404, {"error": "未找到该房间码，请检查后重试"})
                if len(room.players) >= room.max_players:
                    return self.send_json(400, {"error": "房间已满"})
                p = room.add_player(data.get("nickname", "好友"), is_bot=False)
                if p.get("spectating"):
                    room.add_chat("系统", f"{p['name']} 加入房间，本局先观战，下局自动入局", "system", -1)
                else:
                    room.add_chat("系统", f"{p['name']} 加入了牌桌", "system", -1)
                return self.send_json(200, {"roomCode": code, "playerId": p["id"], "state": room.snapshot_for(p["id"])})

        # Room actions
        if len(parts) == 4 and parts[0] == "api" and parts[1] == "rooms":
            code = parts[2].upper()
            op = parts[3]
            pid = data.get("playerId", "")
            with ROOMS_LOCK:
                room = ROOMS.get(code)
                if not room:
                    return self.send_json(404, {"error": "房间不存在"})
                if op == "start":
                    if pid != room.host_id:
                        return self.send_json(403, {"error": "只有房主可以开始/下一局"})
                    ok, msg = room.start_hand()
                    if not ok:
                        return self.send_json(400, {"error": msg})
                    return self.send_json(200, {"ok": True, "state": room.snapshot_for(pid)})
                if op == "add_bot":
                    if pid != room.host_id:
                        return self.send_json(403, {"error": "只有房主可以添加AI"})
                    p = room.add_bot()
                    if not p:
                        return self.send_json(400, {"error": "房间已满"})
                    return self.send_json(200, {"ok": True, "state": room.snapshot_for(pid)})
                if op == "action":
                    ok, msg = room.perform_action(pid, data.get("action"), data.get("amount", 0))
                    if not ok:
                        return self.send_json(400, {"error": msg})
                    return self.send_json(200, {"ok": True, "state": room.snapshot_for(pid)})
                if op == "rebuy":
                    ok, msg = room.request_rebuy(pid, data.get("amountBB", 0))
                    if not ok:
                        return self.send_json(400, {"error": msg})
                    return self.send_json(200, {"ok": True, "message": msg, "state": room.snapshot_for(pid)})
                if op == "chat":
                    p = room.find_player(pid)
                    text = str(data.get("text", "")).strip()
                    if p and text:
                        room.add_chat(p["name"], text, "player", p["seat"])
                    return self.send_json(200, {"ok": True, "state": room.snapshot_for(pid)})

        return self.send_json(404, {"error": "Not found"})


def get_lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


if __name__ == "__main__":
    t = threading.Thread(target=ticker_loop, daemon=True)
    t.start()
    lan_ip = get_lan_ip()
    print(f"Royal Hold'em server listening on:")
    print(f"  Local:   http://127.0.0.1:{PORT}")
    print(f"  LAN/App: http://{lan_ip}:{PORT}")
    server = ThreadingHTTPServer((HOST, PORT), PokerHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
