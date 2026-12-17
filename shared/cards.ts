export type Card = string;

const RANKS = "23456789TJQKA";
const SUITS = "shdc";

const RANK_WORD = [
  "",
  "",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Jack",
  "Queen",
  "King",
  "Ace",
];

const RANK_PLURAL = [
  "",
  "",
  "Twos",
  "Threes",
  "Fours",
  "Fives",
  "Sixes",
  "Sevens",
  "Eights",
  "Nines",
  "Tens",
  "Jacks",
  "Queens",
  "Kings",
  "Aces",
];

export function freshDeck(): Card[] {
  const deck: Card[] = [];
  for (const rank of RANKS) {
    for (const suit of SUITS) deck.push(`${rank}${suit}`);
  }
  return deck;
}

export function shuffle(deck: Card[]): Card[] {
  const cards = deck.slice();
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

export function rankValue(card: Card): number {
  return RANKS.indexOf(card[0] ?? "") + 2;
}

export function cardText(card: Card): string {
  const rank = card[0] === "T" ? "10" : card[0];
  const suit = { s: "♠", h: "♥", d: "♦", c: "♣" }[card[1] ?? ""] ?? "";
  return `${rank}${suit}`;
}

export interface HandValue {
  score: number;
  name: string;
}

function scoreOf(category: number, tiebreak: number[]): number {
  let score = category;
  for (let i = 0; i < 5; i++) score = score * 16 + (tiebreak[i] ?? 0);
  return score;
}

function evalFive(cards: Card[]): HandValue {
  const ranks = cards.map(rankValue).sort((a, b) => b - a);
  const flush = cards.every((card) => card[1] === cards[0]?.[1]);
  const counts = new Map<number, number>();
  for (const rank of ranks) counts.set(rank, (counts.get(rank) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const unique = [...new Set(ranks)];

  let straightHigh = 0;
  if (unique.length === 5 && unique[0] - unique[4] === 4) straightHigh = unique[0];
  if (unique.length === 5 && unique[0] === 14 && unique[1] === 5 && unique[4] === 2) straightHigh = 5;

  if (straightHigh && flush) {
    const name = straightHigh === 14 ? "Royal flush" : `Straight flush, ${RANK_WORD[straightHigh]} high`;
    return { score: scoreOf(8, [straightHigh]), name };
  }
  if (groups[0][1] === 4) {
    const kicker = groups.find((group) => group[1] === 1)?.[0] ?? 0;
    return { score: scoreOf(7, [groups[0][0], kicker]), name: `Four of a kind, ${RANK_PLURAL[groups[0][0]]}` };
  }
  if (groups[0][1] === 3 && groups[1]?.[1] === 2) {
    return {
      score: scoreOf(6, [groups[0][0], groups[1][0]]),
      name: `Full house, ${RANK_PLURAL[groups[0][0]]} full of ${RANK_PLURAL[groups[1][0]]}`,
    };
  }
  if (flush) return { score: scoreOf(5, ranks), name: `Flush, ${RANK_WORD[ranks[0]]} high` };
  if (straightHigh) return { score: scoreOf(4, [straightHigh]), name: `Straight, ${RANK_WORD[straightHigh]} high` };
  if (groups[0][1] === 3) {
    const kickers = groups.filter((group) => group[1] === 1).map((group) => group[0]);
    return { score: scoreOf(3, [groups[0][0], ...kickers]), name: `Three of a kind, ${RANK_PLURAL[groups[0][0]]}` };
  }
  if (groups[0][1] === 2 && groups[1]?.[1] === 2) {
    const kicker = groups.find((group) => group[1] === 1)?.[0] ?? 0;
    return {
      score: scoreOf(2, [groups[0][0], groups[1][0], kicker]),
      name: `Two pair, ${RANK_PLURAL[groups[0][0]]} and ${RANK_PLURAL[groups[1][0]]}`,
    };
  }
  if (groups[0][1] === 2) {
    const kickers = groups.filter((group) => group[1] === 1).map((group) => group[0]);
    return { score: scoreOf(1, [groups[0][0], ...kickers]), name: `Pair of ${RANK_PLURAL[groups[0][0]]}` };
  }
  return { score: scoreOf(0, ranks), name: `${RANK_WORD[ranks[0]]} high` };
}

export function bestHand(cards: Card[]): HandValue {
  if (cards.length < 5) return { score: 0, name: "Incomplete hand" };
  let best: HandValue | null = null;
  const n = cards.length;
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      for (let c = b + 1; c < n; c++) {
        for (let d = c + 1; d < n; d++) {
          for (let e = d + 1; e < n; e++) {
            const value = evalFive([cards[a], cards[b], cards[c], cards[d], cards[e]]);
            if (!best || value.score > best.score) best = value;
          }
        }
      }
    }
  }
  return best ?? { score: 0, name: "High card" };
}
