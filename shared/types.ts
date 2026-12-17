export type Phase = "lobby" | "preflop" | "flop" | "turn" | "river" | "showdown";

export interface PlayerView {
  id: string;
  name: string;
  seat: number;
  stack: number;
  streetBet: number;
  folded: boolean;
  allIn: boolean;
  inHand: boolean;
  connected: boolean;
  sittingOut: boolean;
  departing: boolean;
  isButton: boolean;
  isSmallBlind: boolean;
  isBigBlind: boolean;
  hole: [string, string] | null;
  holeCount: number;
  handName: string | null;
}

export interface AwardView {
  id: string;
  name: string;
  amount: number;
  handName: string | null;
}

export interface LegalActions {
  fold: boolean;
  check: boolean;
  call: number;
  raise: { min: number; max: number } | null;
}

export interface TableView {
  tableId: string;
  hostId: string;
  youId: string;
  phase: Phase;
  players: PlayerView[];
  community: string[];
  pot: number;
  sb: number;
  bb: number;
  startingStack: number;
  turnTimer: number;
  currentBet: number;
  handNumber: number;
  toActId: string | null;
  turnMs: number | null;
  autoDealMs: number | null;
  log: { id: number; text: string }[];
  result: { title: string; detail: string; awards: AwardView[] } | null;
  legal: LegalActions | null;
}

export type ClientMsg =
  | { type: "create"; name: string }
  | { type: "join"; tableId: string; name: string; token?: string }
  | { type: "action"; action: "fold" | "check" | "call" | "raise"; amount?: number }
  | { type: "deal" }
  | { type: "sitout"; sittingOut: boolean }
  | { type: "rebuy" }
  | { type: "settings"; sb: number; bb: number; startingStack: number; turnTimer: number }
  | { type: "leave" };

export type ServerMsg =
  | { type: "hello"; tableId: string; playerId: string; token: string; name: string }
  | { type: "state"; state: TableView }
  | { type: "error"; message: string; code?: string }
  | { type: "left" };
