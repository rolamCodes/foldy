import { randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import { bestHand, cardText, freshDeck, shuffle, type Card } from "../shared/cards";
import type { AwardView, LegalActions, Phase, PlayerView, TableView } from "../shared/types";

export interface Player {
  id: string;
  token: string;
  name: string;
  seat: number;
  stack: number;
  hole: [Card, Card] | null;
  streetBet: number;
  contributed: number;
  folded: boolean;
  allIn: boolean;
  acted: boolean;
  inHand: boolean;
  connected: boolean;
  sittingOut: boolean;
  departing: boolean;
  disconnectedAt: number;
  handName: string | null;
  ws: WebSocket | null;
}

function cleanName(raw: string): string {
  const name = raw.replace(/[\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, 16);
  return name || "Player";
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function money(value: number): string {
  return value.toLocaleString("en-US");
}

export class Table {
  readonly id: string;
  hostId = "";
  players: Player[] = [];
  phase: Phase = "lobby";
  community: Card[] = [];
  pot = 0;
  sb = 10;
  bb = 20;
  startingStack = 1000;
  turnTimer = 0;
  currentBet = 0;
  handNumber = 0;
  toActId: string | null = null;
  buttonSeat = -1;
  sbSeat = -1;
  bbSeat = -1;
  log: { id: number; text: string }[] = [];
  result: TableView["result"] = null;
  deadline: number | null = null;
  autoDealAt: number | null = null;
  lastTouch = Date.now();
  expectedChips = 0;

  private deck: Card[] = [];
  private minRaise = 20;
  private cardsFaceUp = false;
  private logSeq = 1;
  private turnHandle: ReturnType<typeof setTimeout> | null = null;
  private autoHandle: ReturnType<typeof setTimeout> | null = null;
  private readonly onChange: () => void;

  constructor(id: string, onChange: () => void) {
    this.id = id;
    this.onChange = onChange;
  }

  addPlayer(name: string, ws: WebSocket, token?: string): { player: Player } | { error: string; code: string } {
    if (token) {
      const existing = this.players.find((player) => player.token === token);
      if (existing) {
        existing.connected = true;
        existing.departing = false;
        existing.disconnectedAt = 0;
        const nextName = cleanName(name);
        if (nextName !== "Player") existing.name = nextName;
        this.attach(existing, ws);
        return { player: existing };
      }
    }

    if (this.phase === "lobby" || this.phase === "showdown") this.removeDeparting();
    const seated = this.players.filter((player) => !player.departing);
    if (seated.length >= 6) return { error: "This table is full.", code: "FULL" };
    const seat = [0, 1, 2, 3, 4, 5].find((slot) => !seated.some((player) => player.seat === slot));
    if (seat === undefined) return { error: "This table is full.", code: "FULL" };

    const player: Player = {
      id: randomUUID(),
      token: randomUUID(),
      name: cleanName(name),
      seat,
      stack: this.startingStack,
      hole: null,
      streetBet: 0,
      contributed: 0,
      folded: false,
      allIn: false,
      acted: false,
      inHand: false,
      connected: true,
      sittingOut: false,
      departing: false,
      disconnectedAt: 0,
      handName: null,
      ws: null,
    };
    this.players.push(player);
    this.expectedChips += player.stack;
    if (!this.hostId) this.hostId = player.id;
    this.attach(player, ws);
    this.pushLog(`${player.name} sits down`);
    return { player };
  }

  markDisconnected(playerId: string, ws: WebSocket) {
    const player = this.player(playerId);
    if (!player || player.ws !== ws) return;
    player.ws = null;
    player.connected = false;
    player.disconnectedAt = Date.now();
    if (this.toActId === player.id && this.inHandPhase()) {
      const cap = Date.now() + 20_000;
      if (!this.deadline || this.deadline > cap) this.deadline = cap;
      this.armTimer();
    }
  }

  act(playerId: string, action: "fold" | "check" | "call" | "raise", amount?: number): string | null {
    const player = this.player(playerId);
    if (!player) return "You are not at this table.";
    if (!this.inHandPhase()) return "No hand is being played.";
    if (this.toActId !== player.id) return "It isn't your turn.";
    if (!player.inHand || player.folded || player.allIn) return "You can't act right now.";

    if (action === "fold") this.fold(player, false);
    else if (action === "check") {
      const error = this.check(player, false);
      if (error) return error;
    } else if (action === "call") this.call(player);
    else {
      const error = this.raise(player, amount ?? 0);
      if (error) return error;
    }
    return null;
  }

  deal(playerId: string): string | null {
    const player = this.player(playerId);
    if (!player) return "You are not at this table.";
    if (player.id !== this.hostId) return "Only the host can deal.";
    if (this.phase !== "lobby" && this.phase !== "showdown") return "Finish the current hand first.";
    return this.startHand();
  }

  setSittingOut(playerId: string, sittingOut: boolean): string | null {
    const player = this.player(playerId);
    if (!player) return "You are not at this table.";
    player.sittingOut = sittingOut;
    this.pushLog(sittingOut ? `${player.name} will sit out` : `${player.name} is back in`);
    return null;
  }

  rebuy(playerId: string): string | null {
    const player = this.player(playerId);
    if (!player) return "You are not at this table.";
    if (player.stack > 0) return "You still have chips.";
    if (player.inHand && this.inHandPhase()) return "Wait for this hand to finish.";
    player.stack = this.startingStack;
    player.sittingOut = false;
    this.expectedChips += this.startingStack;
    this.pushLog(`${player.name} rebuys for ${money(this.startingStack)}`);
    return null;
  }

  applySettings(
    playerId: string,
    input: { sb: number; bb: number; startingStack: number; turnTimer: number },
  ): string | null {
    const player = this.player(playerId);
    if (!player) return "You are not at this table.";
    if (player.id !== this.hostId) return "Only the host can change the table.";
    if (this.phase !== "lobby" && this.phase !== "showdown") return "Wait until the hand is over.";
    const sb = clamp(input.sb, 1, 100_000);
    const bb = clamp(input.bb, sb, 200_000);
    const startingStack = clamp(input.startingStack, bb, 1_000_000);
    let turnTimer = clamp(input.turnTimer, 0, 180);
    if (turnTimer !== 0 && turnTimer < 10) turnTimer = 10;
    const changed = sb !== this.sb || bb !== this.bb || startingStack !== this.startingStack || turnTimer !== this.turnTimer;
    this.sb = sb;
    this.bb = bb;
    this.startingStack = startingStack;
    this.turnTimer = turnTimer;
    if (changed) {
      const timer = turnTimer ? `${turnTimer}s turns` : "no timer";
      this.pushLog(`Table set to ${money(sb)}/${money(bb)}, buy-in ${money(startingStack)}, ${timer}`);
    }
    return null;
  }

  leave(playerId: string) {
    const player = this.player(playerId);
    if (!player) return;
    player.departing = true;
    player.sittingOut = true;
    if (this.inHandPhase() && player.inHand && !player.folded && !player.allIn) {
      if (this.toActId === player.id) this.fold(player, false);
      else {
        player.folded = true;
        this.pushLog(`${player.name} folds`);
        const remaining = this.contenders();
        if (remaining.length === 1) this.uncontested(remaining[0]);
      }
    }
    if (this.phase === "lobby" || this.phase === "showdown") this.removeDeparting();
  }

  viewFor(viewerId: string): TableView {
    const you = this.player(viewerId);
    const players = this.players
      .slice()
      .sort((a, b) => a.seat - b.seat)
      .map((player) => this.playerView(player, viewerId));
    return {
      tableId: this.id,
      hostId: this.hostId,
      youId: viewerId,
      phase: this.phase,
      players,
      community: this.community.slice(),
      pot: this.pot,
      sb: this.sb,
      bb: this.bb,
      startingStack: this.startingStack,
      turnTimer: this.turnTimer,
      currentBet: this.currentBet,
      handNumber: this.handNumber,
      toActId: this.toActId,
      turnMs: this.deadline ? Math.max(0, this.deadline - Date.now()) : null,
      autoDealMs: this.autoDealAt ? Math.max(0, this.autoDealAt - Date.now()) : null,
      log: this.log.slice(-40),
      result: this.result,
      legal: you ? this.legal(you) : null,
    };
  }

  destroy() {
    this.clearTurnTimer();
    this.clearAuto();
  }

  private startHand(): string | null {
    this.removeDeparting();
    const eligible = this.players.filter((player) => player.connected && !player.sittingOut && !player.departing && player.stack > 0);
    if (eligible.length < 2) return "Need at least two players with chips.";

    this.clearAuto();
    this.clearTurnTimer();
    this.handNumber += 1;
    this.community = [];
    this.pot = 0;
    this.result = null;
    this.currentBet = 0;
    this.minRaise = this.bb;
    this.cardsFaceUp = false;
    this.deck = shuffle(freshDeck());
    this.toActId = null;
    this.deadline = null;

    for (const player of this.players) {
      player.hole = null;
      player.streetBet = 0;
      player.contributed = 0;
      player.folded = false;
      player.allIn = false;
      player.acted = false;
      player.inHand = false;
      player.handName = null;
    }

    const seats = eligible.map((player) => player.seat).sort((a, b) => a - b);
    this.buttonSeat = this.nextButton(seats);
    for (const player of eligible) player.inHand = true;

    const sbSeat = eligible.length === 2 ? this.buttonSeat : this.nextSeat(this.buttonSeat, seats);
    const bbSeat = this.nextSeat(sbSeat, seats);
    this.sbSeat = sbSeat;
    this.bbSeat = bbSeat;

    this.pushLog(`Hand ${this.handNumber}`);
    this.postBlind(this.playerBySeat(sbSeat), this.sb, "small blind");
    this.postBlind(this.playerBySeat(bbSeat), this.bb, "big blind");
    this.currentBet = Math.max(...eligible.map((player) => player.streetBet), 0);

    const order = this.clockwiseSeats(this.buttonSeat, seats);
    const dealt = new Map<number, Card[]>();
    for (let round = 0; round < 2; round++) {
      for (const seat of order) {
        const card = this.deck.pop();
        if (!card) continue;
        const cards = dealt.get(seat) ?? [];
        cards.push(card);
        dealt.set(seat, cards);
      }
    }
    for (const [seat, cards] of dealt) {
      const player = this.playerBySeat(seat);
      if (player && cards.length === 2) player.hole = [cards[0], cards[1]];
    }

    this.phase = "preflop";
    this.openBetting(bbSeat);
    return null;
  }

  private postBlind(player: Player | undefined, amount: number, label: string) {
    if (!player) return;
    const pay = Math.min(player.stack, amount);
    player.stack -= pay;
    player.streetBet += pay;
    player.contributed += pay;
    if (player.stack === 0) player.allIn = true;
    this.pushLog(`${player.name} posts the ${label} ${money(pay)}${player.allIn ? " and is all-in" : ""}`);
  }

  private fold(player: Player, timedOut: boolean) {
    player.folded = true;
    player.acted = true;
    this.pushLog(timedOut ? `${player.name} folds as time expires` : `${player.name} folds`);
    this.clearTurnTimer();
    this.openBetting(player.seat);
  }

  private check(player: Player, timedOut: boolean): string | null {
    if (player.streetBet !== this.currentBet) return "You need to call, raise, or fold.";
    player.acted = true;
    this.pushLog(timedOut ? `${player.name} checks as time expires` : `${player.name} checks`);
    this.clearTurnTimer();
    this.openBetting(player.seat);
    return null;
  }

  private call(player: Player) {
    const owed = this.currentBet - player.streetBet;
    if (owed <= 0) {
      this.check(player, false);
      return;
    }
    const pay = Math.min(player.stack, owed);
    player.stack -= pay;
    player.streetBet += pay;
    player.contributed += pay;
    const allIn = player.stack === 0;
    if (allIn) player.allIn = true;
    player.acted = true;
    this.pushLog(allIn ? `${player.name} calls ${money(pay)} and is all-in` : `${player.name} calls ${money(pay)}`);
    this.clearTurnTimer();
    this.openBetting(player.seat);
  }

  private raise(player: Player, raiseTo: number): string | null {
    raiseTo = Math.floor(raiseTo);
    if (raiseTo <= this.currentBet) return "That isn't a raise.";
    const pay = raiseTo - player.streetBet;
    if (pay <= 0) return "That isn't a raise.";
    if (pay > player.stack) return "You don't have that many chips.";
    const increment = raiseTo - this.currentBet;
    const allIn = pay === player.stack;
    if (!allIn && increment < this.minRaise) return `The minimum raise is to ${money(this.currentBet + this.minRaise)}.`;

    player.stack -= pay;
    player.streetBet = raiseTo;
    player.contributed += pay;
    if (allIn) player.allIn = true;
    const reopens = increment >= this.minRaise;
    if (reopens) {
      this.minRaise = increment;
      for (const other of this.players) {
        if (other.id !== player.id && other.inHand && !other.folded && !other.allIn) other.acted = false;
      }
    }
    this.currentBet = raiseTo;
    player.acted = true;
    this.pushLog(
      allIn ? `${player.name} raises to ${money(raiseTo)} and is all-in` : `${player.name} raises to ${money(raiseTo)}`,
    );
    this.clearTurnTimer();
    this.openBetting(player.seat);
    return null;
  }

  private openBetting(afterSeat: number) {
    const contenders = this.contenders();
    if (contenders.length <= 1) {
      if (contenders[0]) this.uncontested(contenders[0]);
      return;
    }
    if (this.bettingDone()) {
      this.nextStreet();
      return;
    }
    const next = this.playersAfter(afterSeat).find((player) => this.needsAction(player));
    if (!next) {
      this.nextStreet();
      return;
    }
    this.setTurn(next);
  }

  private nextStreet() {
    this.sweep();
    const contenders = this.contenders();
    if (contenders.length <= 1) {
      if (contenders[0]) this.uncontested(contenders[0]);
      return;
    }
    const actorsLeft = contenders.filter((player) => !player.allIn).length;
    if (this.phase === "river" || actorsLeft <= 1) {
      if (this.community.length < 5) this.runout();
      this.showdown();
      return;
    }

    if (this.phase === "preflop") {
      this.burnAndDeal(3);
      this.phase = "flop";
      this.pushLog(`Flop  ${this.community.map(cardText).join("  ")}`);
    } else if (this.phase === "flop") {
      this.burnAndDeal(1);
      this.phase = "turn";
      this.pushLog(`Turn  ${cardText(this.community[3] ?? "")}`);
    } else if (this.phase === "turn") {
      this.burnAndDeal(1);
      this.phase = "river";
      this.pushLog(`River  ${cardText(this.community[4] ?? "")}`);
    } else {
      this.showdown();
      return;
    }

    this.currentBet = 0;
    this.minRaise = this.bb;
    for (const player of this.players) {
      player.streetBet = 0;
      player.acted = !(player.inHand && !player.folded && !player.allIn);
    }
    this.openBetting(this.buttonSeat);
  }

  private runout() {
    if (this.community.length === 0) {
      this.burnAndDeal(3);
      this.pushLog(`Flop  ${this.community.map(cardText).join("  ")}`);
    }
    if (this.community.length === 3) {
      this.burnAndDeal(1);
      this.pushLog(`Turn  ${cardText(this.community[3] ?? "")}`);
    }
    if (this.community.length === 4) {
      this.burnAndDeal(1);
      this.pushLog(`River  ${cardText(this.community[4] ?? "")}`);
    }
  }

  private showdown() {
    this.sweep();
    const hands = new Map<string, { score: number; name: string }>();
    for (const player of this.players) {
      if (!player.inHand || player.folded || !player.hole) continue;
      const value = bestHand([...player.hole, ...this.community]);
      hands.set(player.id, value);
      player.handName = value.name;
    }

    const contribs = this.players.map((player) => ({
      id: player.id,
      contributed: player.contributed,
      folded: player.folded || !player.inHand,
      seat: player.seat,
    }));
    const levels = [...new Set(contribs.map((entry) => entry.contributed).filter((amount) => amount > 0))].sort((a, b) => a - b);
    const won = new Map<string, number>();
    let prev = 0;
    let distributed = 0;
    const potTotal = contribs.reduce((sum, entry) => sum + entry.contributed, 0);
    type Contrib = (typeof contribs)[number];

    for (const level of levels) {
      let amount = 0;
      const eligible: Contrib[] = [];
      for (const entry of contribs) {
        amount += Math.max(0, Math.min(entry.contributed, level) - Math.min(entry.contributed, prev));
        if (!entry.folded && entry.contributed >= level) eligible.push(entry);
      }
      prev = level;
      if (amount <= 0 || eligible.length === 0) continue;

      let bestScore = -1;
      let top: Contrib[] = [];
      for (const entry of eligible) {
        const score = hands.get(entry.id)?.score ?? -1;
        if (score > bestScore) {
          bestScore = score;
          top = [entry];
        } else if (score === bestScore) top.push(entry);
      }
      top.sort((a, b) => this.oddChipOrder(a.seat) - this.oddChipOrder(b.seat));
      const share = Math.floor(amount / top.length);
      let extra = amount % top.length;
      for (const entry of top) {
        const add = share + (extra > 0 ? 1 : 0);
        if (extra > 0) extra -= 1;
        const winner = this.player(entry.id);
        if (!winner) continue;
        winner.stack += add;
        won.set(entry.id, (won.get(entry.id) ?? 0) + add);
        distributed += add;
      }
    }

    if (distributed !== potTotal) {
      console.error(`[foldy] pot mismatch on ${this.id}: dealt ${potTotal}, paid ${distributed}`);
      const fallback = this.contenders()[0];
      if (fallback && distributed < potTotal) {
        const rest = potTotal - distributed;
        fallback.stack += rest;
        won.set(fallback.id, (won.get(fallback.id) ?? 0) + rest);
      }
    }

    const awards: AwardView[] = [...won.entries()]
      .filter(([, amount]) => amount > 0)
      .map(([id, amount]) => {
        const player = this.player(id);
        return { id, name: player?.name ?? "Player", amount, handName: player?.handName ?? null };
      });

    let title = "Showdown";
    let detail = "";
    if (awards.length === 1) {
      title = `${awards[0].name} wins ${money(awards[0].amount)}`;
      detail = awards[0].handName ?? "";
    } else {
      title = awards.map((award) => `${award.name} wins ${money(award.amount)}`).join("  ·  ");
      detail = awards
        .map((award) => award.handName)
        .filter((name): name is string => Boolean(name))
        .filter((name, index, list) => list.indexOf(name) === index)
        .join("   vs   ");
    }
    this.result = { title, detail, awards };
    for (const award of awards) {
      this.pushLog(`${award.name} wins ${money(award.amount)}${award.handName ? ` with ${award.handName}` : ""}`);
    }
    this.cardsFaceUp = true;
    this.enterShowdown();
  }

  private uncontested(winner: Player) {
    this.sweep();
    const amount = this.players.reduce((sum, player) => sum + player.contributed, 0);
    winner.stack += amount;
    this.result = {
      title: `${winner.name} wins ${money(amount)}`,
      detail: "Everyone else folded.",
      awards: [{ id: winner.id, name: winner.name, amount, handName: null }],
    };
    this.pushLog(`${winner.name} wins ${money(amount)}`);
    this.cardsFaceUp = false;
    this.enterShowdown();
  }

  private enterShowdown() {
    this.phase = "showdown";
    this.toActId = null;
    this.deadline = null;
    this.clearTurnTimer();
    this.scheduleAutoDeal();
  }

  private scheduleAutoDeal() {
    this.clearAuto();
    const eligibleSoon = this.players.filter((player) => !player.sittingOut && !player.departing && player.stack > 0);
    if (eligibleSoon.length < 2) {
      this.autoDealAt = null;
      return;
    }
    this.autoDealAt = Date.now() + 8000;
    this.autoHandle = setTimeout(() => this.fireAutoDeal(), 8000);
  }

  private fireAutoDeal() {
    this.autoHandle = null;
    if (this.phase !== "showdown" && this.phase !== "lobby") return;
    const waiting = this.players.some(
      (player) =>
        !player.connected &&
        !player.sittingOut &&
        !player.departing &&
        player.stack > 0 &&
        Date.now() - player.disconnectedAt < 10_000,
    );
    if (waiting) {
      this.autoDealAt = Date.now() + 2000;
      this.autoHandle = setTimeout(() => this.fireAutoDeal(), 2000);
      this.touch();
      return;
    }
    const error = this.startHand();
    if (error) this.autoDealAt = null;
    this.touch();
  }

  private timeoutAct() {
    this.turnHandle = null;
    if (!this.toActId || !this.deadline) return;
    if (Date.now() + 40 < this.deadline) {
      this.armTimer();
      return;
    }
    const player = this.player(this.toActId);
    if (!player || !this.inHandPhase()) return;
    if (this.currentBet - player.streetBet <= 0) this.check(player, true);
    else this.fold(player, true);
    this.touch();
  }

  private sweep() {
    for (const player of this.players) player.streetBet = 0;
    this.pot = this.players.reduce((sum, player) => sum + player.contributed, 0);
  }

  private burnAndDeal(count: number) {
    this.deck.pop();
    for (let i = 0; i < count; i++) {
      const card = this.deck.pop();
      if (card) this.community.push(card);
    }
  }

  private bettingDone(): boolean {
    const contenders = this.contenders();
    if (contenders.length <= 1) return true;
    return !contenders.some((player) => this.needsAction(player));
  }

  private needsAction(player: Player): boolean {
    return player.inHand && !player.folded && !player.allIn && !player.acted;
  }

  private contenders(): Player[] {
    return this.players.filter((player) => player.inHand && !player.folded);
  }

  private setTurn(player: Player) {
    this.toActId = player.id;
    let seconds = player.connected ? this.turnTimer : this.turnTimer > 0 ? Math.min(this.turnTimer, 20) : 20;
    if (seconds > 0) this.deadline = Date.now() + seconds * 1000;
    else this.deadline = null;
    this.armTimer();
  }

  private armTimer() {
    this.clearTurnTimer();
    if (!this.deadline || !this.toActId) return;
    const wait = Math.max(0, this.deadline - Date.now());
    this.turnHandle = setTimeout(() => this.timeoutAct(), wait);
  }

  private legal(player: Player): LegalActions | null {
    if (!this.inHandPhase() || this.toActId !== player.id || !player.inHand || player.folded || player.allIn) return null;
    const owed = Math.max(0, this.currentBet - player.streetBet);
    const canCheck = owed === 0;
    let raise: LegalActions["raise"] = null;
    const maxTo = player.streetBet + player.stack;
    if (player.stack > owed) {
      const minTo = this.currentBet + this.minRaise;
      if (maxTo >= minTo) raise = { min: minTo, max: maxTo };
      else if (maxTo > this.currentBet) raise = { min: maxTo, max: maxTo };
    }
    return {
      fold: true,
      check: canCheck,
      call: canCheck ? 0 : Math.min(owed, player.stack),
      raise,
    };
  }

  private playerView(player: Player, viewerId: string): PlayerView {
    const own = player.id === viewerId && player.hole ? player.hole : null;
    const revealed = this.cardsFaceUp && player.inHand && !player.folded && player.hole ? player.hole : null;
    const hole = revealed ?? own;
    return {
      id: player.id,
      name: player.name,
      seat: player.seat,
      stack: player.stack,
      streetBet: player.streetBet,
      folded: player.folded,
      allIn: player.allIn,
      inHand: player.inHand,
      connected: player.connected,
      sittingOut: player.sittingOut,
      departing: player.departing,
      isButton: player.seat === this.buttonSeat && this.phase !== "lobby",
      isSmallBlind: player.seat === this.sbSeat && this.phase !== "lobby",
      isBigBlind: player.seat === this.bbSeat && this.phase !== "lobby",
      hole,
      holeCount: player.inHand && !player.folded && player.hole ? 2 : 0,
      handName: this.cardsFaceUp ? player.handName : null,
    };
  }

  private removeDeparting() {
    const leaving = this.players.filter((player) => player.departing);
    if (leaving.length === 0) return;
    for (const player of leaving) {
      this.expectedChips -= player.stack;
      this.pushLog(`${player.name} left`);
      const ws = player.ws;
      player.ws = null;
      if (ws && ws.readyState === ws.OPEN) {
        try {
          ws.send(JSON.stringify({ type: "left" }));
          ws.close();
        } catch {
          /* socket already gone */
        }
      }
    }
    this.players = this.players.filter((player) => !player.departing);
    if (!this.players.some((player) => player.id === this.hostId)) {
      const next = this.players.slice().sort((a, b) => a.seat - b.seat)[0];
      this.hostId = next?.id ?? "";
    }
  }

  private attach(player: Player, ws: WebSocket) {
    const previous = player.ws;
    player.ws = ws;
    player.connected = true;
    if (previous && previous !== ws) {
      try {
        previous.close();
      } catch {
        /* ignore */
      }
    }
  }

  private playersAfter(seat: number): Player[] {
    const ordered = this.players.slice().sort((a, b) => a.seat - b.seat);
    const index = ordered.findIndex((player) => player.seat === seat);
    if (index === -1) {
      return [...ordered.filter((player) => player.seat > seat), ...ordered.filter((player) => player.seat < seat)];
    }
    return [...ordered.slice(index + 1), ...ordered.slice(0, index + 1)];
  }

  private clockwiseSeats(afterSeat: number, seats: number[]): number[] {
    const after = seats.filter((seat) => seat > afterSeat);
    const before = seats.filter((seat) => seat < afterSeat);
    const button = seats.includes(afterSeat) ? [afterSeat] : [];
    return [...after, ...before, ...button];
  }

  private nextSeat(from: number, seats: number[]): number {
    return seats.find((seat) => seat > from) ?? seats[0];
  }

  private nextButton(seats: number[]): number {
    if (this.buttonSeat < 0) return seats[0];
    if (!seats.includes(this.buttonSeat)) return seats.find((seat) => seat > this.buttonSeat) ?? seats[0];
    const index = seats.indexOf(this.buttonSeat);
    return seats[(index + 1) % seats.length];
  }

  private oddChipOrder(seat: number): number {
    const distance = (seat - this.buttonSeat + 6) % 6;
    return distance === 0 ? 6 : distance;
  }

  private inHandPhase(): boolean {
    return this.phase === "preflop" || this.phase === "flop" || this.phase === "turn" || this.phase === "river";
  }

  private player(id: string): Player | undefined {
    return this.players.find((player) => player.id === id);
  }

  private playerBySeat(seat: number): Player | undefined {
    return this.players.find((player) => player.seat === seat && !player.departing);
  }

  private pushLog(text: string) {
    this.log.push({ id: this.logSeq++, text });
    if (this.log.length > 80) this.log.splice(0, this.log.length - 80);
  }

  private clearTurnTimer() {
    if (this.turnHandle) clearTimeout(this.turnHandle);
    this.turnHandle = null;
  }

  private clearAuto() {
    if (this.autoHandle) clearTimeout(this.autoHandle);
    this.autoHandle = null;
    this.autoDealAt = null;
  }

  touch() {
    this.lastTouch = Date.now();
    this.audit();
    this.onChange();
  }

  private audit() {
    let actual = this.players.reduce((sum, player) => sum + player.stack, 0);
    if (this.inHandPhase()) actual += this.players.reduce((sum, player) => sum + player.contributed, 0);
    if (actual !== this.expectedChips) {
      console.error(
        `[foldy] chip mismatch on ${this.id} during ${this.phase}: expected ${this.expectedChips}, have ${actual}`,
      );
    }
  }
}
