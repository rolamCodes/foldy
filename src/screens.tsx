import { useEffect, useRef, useState } from "react";
import type { ClientMsg, PlayerView, TableView } from "../shared/types";

const SUIT: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };

const SLOTS = [
  { left: "50%", top: "91%" },
  { left: "8%", top: "70%" },
  { left: "11%", top: "27%" },
  { left: "50%", top: "7%" },
  { left: "89%", top: "27%" },
  { left: "92%", top: "70%" },
];

function money(value: number): string {
  return value.toLocaleString("en-US");
}

function chipTone(amount: number): { face: string; edge: string } {
  if (amount >= 500) return { face: "#6d5a94", edge: "#d9d0ea" };
  if (amount >= 100) return { face: "#2a231c", edge: "#e0c48a" };
  if (amount >= 25) return { face: "#1c6842", edge: "#d7ecdf" };
  if (amount >= 5) return { face: "#a33b32", edge: "#f3d2cc" };
  return { face: "#e6ded0", edge: "#8d8374" };
}

export function CardFace({ card, size = "md" }: { card?: string | null; size?: "sm" | "md" | "lg" }) {
  if (!card) return <div className={`card back ${size}`} />;
  const red = card[1] === "h" || card[1] === "d";
  const rank = card[0] === "T" ? "10" : card[0];
  const suit = SUIT[card[1] ?? ""] ?? "";
  return (
    <div className={`card ${size} ${red ? "red" : "black"}`}>
      <span className={rank === "10" ? "pip ten" : "pip"}>
        {rank}
        <small>{suit}</small>
      </span>
      <span className="center-suit">{suit}</span>
      <span className={rank === "10" ? "pip ten flip" : "pip flip"}>
        {rank}
        <small>{suit}</small>
      </span>
    </div>
  );
}

function Chip({ amount }: { amount: number }) {
  if (amount <= 0) return null;
  const tone = chipTone(amount);
  return (
    <span className="chip">
      <i style={{ background: tone.face, boxShadow: `inset 0 0 0 2px ${tone.edge}, 0 2px 0 #00000055, 0 4px 0 ${tone.face}` }} />
      <em>{money(amount)}</em>
    </span>
  );
}

function useFlash(value: number): string {
  const previous = useRef(value);
  const [flash, setFlash] = useState("");
  useEffect(() => {
    if (previous.current === value) return;
    setFlash(value > previous.current ? "up" : "down");
    previous.current = value;
    const id = window.setTimeout(() => setFlash(""), 1400);
    return () => window.clearTimeout(id);
  }, [value]);
  return flash;
}

function Invite({ tableId }: { tableId: string }) {
  const url = `${location.origin}/t/${tableId}`;
  const [copied, setCopied] = useState(false);
  return (
    <div className="invite">
      <input readOnly value={url} aria-label="Invite link" onFocus={(event) => event.currentTarget.select()} />
      <button
        type="button"
        className="btn cream"
        onClick={() => {
          const field = document.querySelector<HTMLInputElement>(".invite input");
          field?.focus();
          field?.select();
          navigator.clipboard?.writeText(url).then(
            () => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            },
            () => setCopied(false),
          );
        }}
      >
        {copied ? "Copied" : "Copy link"}
      </button>
    </div>
  );
}

function statusLine(state: TableView, turnLeft: number | null): string {
  if (state.phase === "showdown") return state.result?.title ?? "Showdown";
  const actor = state.players.find((player) => player.id === state.toActId);
  if (!actor) return "Dealing";
  const clock = turnLeft != null ? ` · ${Math.max(1, Math.ceil(turnLeft / 1000))}s` : "";
  if (actor.id === state.youId) return `Your turn${clock}`;
  return `${actor.name} to act${clock}`;
}

function Seat({
  player,
  slot,
  turn,
  won,
  seconds,
}: {
  player: PlayerView;
  slot: number;
  turn: boolean;
  won: boolean;
  seconds: number | null;
}) {
  const place = SLOTS[slot] ?? SLOTS[0];
  const flash = useFlash(player.stack);
  const badge = player.departing
    ? "Left"
    : !player.connected
      ? "Away"
      : player.sittingOut && !player.inHand
        ? "Sitting out"
        : player.folded
          ? "Folded"
          : player.allIn
            ? "All-in"
            : null;
  return (
    <div className={`seat slot-${slot} ${turn ? "turn" : ""} ${player.folded ? "folded" : ""} ${won ? "won" : ""}`} style={place}>
      {player.streetBet > 0 && (
        <div className="bet">
          <Chip amount={player.streetBet} />
        </div>
      )}
      <div className="mini-cards">
        {player.hole
          ? player.hole.map((card) => <CardFace key={card} card={card} size="sm" />)
          : player.holeCount > 0
            ? [0, 1].map((index) => <CardFace key={index} size="sm" />)
            : null}
      </div>
      <div className="plate">
        <div className="plate-top">
          <strong>{player.name}</strong>
          <span className={flash}>{money(player.stack)}</span>
        </div>
        <div className="marks">
          {player.isButton && <i className="dealer">D</i>}
          {player.isSmallBlind && <i>SB</i>}
          {player.isBigBlind && <i>BB</i>}
          {badge && <i className="badge">{badge}</i>}
          {turn && seconds != null && <i className="clock">{seconds}s</i>}
        </div>
        {player.handName && <div className="made-hand">{player.handName}</div>}
      </div>
    </div>
  );
}

function Settings({ state, send }: { state: TableView; send: (message: ClientMsg) => void }) {
  const host = state.youId === state.hostId;
  const locked = state.phase !== "lobby" && state.phase !== "showdown";
  return (
    <form
      className="settings"
      key={`${state.sb}-${state.bb}-${state.startingStack}-${state.turnTimer}`}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        send({
          type: "settings",
          sb: Number(data.get("sb")),
          bb: Number(data.get("bb")),
          startingStack: Number(data.get("startingStack")),
          turnTimer: Number(data.get("turnTimer")),
        });
      }}
    >
      <div className="side-label">Table</div>
      <label>
        Small blind
        <input name="sb" type="number" min={1} defaultValue={state.sb} disabled={!host || locked} />
      </label>
      <label>
        Big blind
        <input name="bb" type="number" min={1} defaultValue={state.bb} disabled={!host || locked} />
      </label>
      <label>
        Buy-in
        <input name="startingStack" type="number" min={1} defaultValue={state.startingStack} disabled={!host || locked} />
      </label>
      <label>
        Turn timer
        <select name="turnTimer" defaultValue={String(state.turnTimer)} disabled={!host || locked}>
          <option value="0">Off</option>
          <option value="20">20 seconds</option>
          <option value="30">30 seconds</option>
          <option value="45">45 seconds</option>
          <option value="60">60 seconds</option>
        </select>
      </label>
      {host ? (
        <button className="btn cream" type="submit" disabled={locked}>
          {locked ? "Locked during the hand" : "Save"}
        </button>
      ) : (
        <p className="quiet">The host sets blinds, buy-in, and the timer.</p>
      )}
    </form>
  );
}

function Actions({ state, send }: { state: TableView; send: (message: ClientMsg) => void }) {
  const legal = state.legal;
  const raise = legal?.raise ?? null;
  const [amount, setAmount] = useState(raise?.min ?? 0);

  useEffect(() => {
    if (raise) setAmount(raise.min);
  }, [raise, state.toActId, state.handNumber, state.phase]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) return;
      if (!legal) return;
      const key = event.key.toLowerCase();
      if (key === "f" && legal.fold) send({ type: "action", action: "fold" });
      if (key === "c" && legal.check) send({ type: "action", action: "check" });
      else if (key === "c" && legal.call > 0) send({ type: "action", action: "call" });
      if (key === "r" && raise) send({ type: "action", action: "raise", amount });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [legal, raise, amount, send]);

  if (!legal) return null;
  const me = state.players.find((player) => player.id === state.youId);
  const verb = raise && raise.min === raise.max ? "All-in" : state.currentBet > 0 ? "Raise to" : "Bet";
  const street = state.players.reduce((sum, player) => sum + player.streetBet, 0);
  const owed = me ? Math.max(0, state.currentBet - me.streetBet) : 0;
  const potAfterCall = state.pot + street + owed;

  function preset(fraction: number) {
    if (!raise) return;
    const raw = state.currentBet + Math.floor(potAfterCall * fraction);
    setAmount(Math.max(raise.min, Math.min(raise.max, raw)));
  }

  return (
    <div className="actions">
      <button type="button" className="btn fold" onClick={() => send({ type: "action", action: "fold" })}>
        Fold
      </button>
      {legal.check && (
        <button type="button" className="btn cream" onClick={() => send({ type: "action", action: "check" })}>
          Check
        </button>
      )}
      {legal.call > 0 && (
        <button type="button" className="btn cream" onClick={() => send({ type: "action", action: "call" })}>
          {me && me.stack <= legal.call ? `All-in ${money(legal.call)}` : `Call ${money(legal.call)}`}
        </button>
      )}
      {raise && (
        <div className="raise">
          <div className="presets">
            <button type="button" onClick={() => setAmount(raise.min)}>
              Min
            </button>
            <button type="button" onClick={() => preset(0.5)}>
              ½ pot
            </button>
            <button type="button" onClick={() => preset(1)}>
              Pot
            </button>
            <button type="button" onClick={() => setAmount(raise.max)}>
              All-in
            </button>
          </div>
          <input
            type="range"
            min={raise.min}
            max={raise.max}
            step={1}
            value={Math.min(raise.max, Math.max(raise.min, amount))}
            onChange={(event) => setAmount(Number(event.target.value))}
            aria-label="Raise amount"
          />
          <button type="button" className="btn brass" onClick={() => send({ type: "action", action: "raise", amount })}>
            {verb} {money(amount)}
          </button>
        </div>
      )}
    </div>
  );
}

export function Room({
  state,
  elapsed,
  send,
  onLeave,
  reconnecting,
}: {
  state: TableView;
  elapsed: number;
  send: (message: ClientMsg) => void;
  onLeave: () => void;
  reconnecting?: boolean;
}) {
  const me = state.players.find((player) => player.id === state.youId);
  const heroSeat = me?.seat ?? 0;
  const flash = useFlash(me?.stack ?? 0);
  const endRef = useRef<HTMLDivElement | null>(null);
  const turnLeft = state.turnMs == null ? null : Math.max(0, state.turnMs - elapsed);
  const autoLeft = state.autoDealMs == null ? null : Math.max(0, state.autoDealMs - elapsed);
  const autoSecs = autoLeft == null ? null : Math.ceil(autoLeft / 1000);
  const host = state.youId === state.hostId;
  const between = state.phase === "lobby" || state.phase === "showdown";
  const street = state.players.reduce((sum, player) => sum + player.streetBet, 0);
  const total = state.pot + street;
  const winners = new Set((state.result?.awards ?? []).map((award) => award.id));

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [state.log.length, state.handNumber]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">Foldy</div>
        <div className="code">{state.tableId}</div>
        <div className="blinds">
          {money(state.sb)} / {money(state.bb)}
        </div>
        <Invite tableId={state.tableId} />
        <button type="button" className="btn ghost" onClick={onLeave}>
          Leave
        </button>
      </header>
      {reconnecting && <div className="reconnect">Reconnecting…</div>}
      <div className="layout">
        <div className="stage">
          <div className="scene">
            <div className="floor" />
            <div className="felt">
              <div className="board">
                {state.phase === "lobby" ? (
                  <div className="lobby-copy">
                    <p>{state.players.length < 2 ? "Send the link, then deal." : "Ready when you are."}</p>
                    <Invite tableId={state.tableId} />
                  </div>
                ) : (
                  <>
                    <div className="pot">
                      <span>Pot</span>
                      <strong>{money(total)}</strong>
                    </div>
                    <div className="board-cards">
                      {Array.from({ length: 5 }, (_, index) =>
                        state.community[index] ? (
                          <CardFace key={`${state.community[index]}-${index}`} card={state.community[index]} />
                        ) : (
                          <div key={`empty-${index}`} className="card ghost md" />
                        ),
                      )}
                    </div>
                    <p className="status-line" aria-live="polite">
                      {statusLine(state, turnLeft)}
                    </p>
                    {state.result && (
                      <div className="banner">
                        <strong>{state.result.title}</strong>
                        {state.result.detail && <span>{state.result.detail}</span>}
                      </div>
                    )}
                  </>
                )}
                {between && (
                  <div className="deal-row">
                    {host ? (
                      <button
                        type="button"
                        className="btn brass"
                        disabled={state.players.filter((player) => player.connected && !player.sittingOut && player.stack > 0).length < 2}
                        onClick={() => send({ type: "deal" })}
                      >
                        {state.phase === "lobby" ? "Deal" : autoSecs != null ? `Deal now · ${autoSecs}s` : "Deal"}
                      </button>
                    ) : (
                      <p className="quiet">{autoSecs != null ? `Next hand in ${autoSecs}s` : "Waiting for the host to deal."}</p>
                    )}
                  </div>
                )}
              </div>
            </div>
            {state.players.map((player) => (
              <Seat
                key={player.id}
                player={player}
                slot={(player.seat - heroSeat + 6) % 6}
                turn={player.id === state.toActId}
                won={winners.has(player.id)}
                seconds={player.id === state.toActId && turnLeft != null ? Math.max(0, Math.ceil(turnLeft / 1000)) : null}
              />
            ))}
          </div>
        </div>
        <aside className="side">
          <div className="side-label">{state.handNumber > 0 ? `Hand ${state.handNumber}` : "Hand history"}</div>
          <div className="log">
            {state.log.length === 0 && <p className="quiet">Blinds, bets, and winners show up here.</p>}
            {state.log.map((line) => (
              <p key={line.id}>{line.text}</p>
            ))}
            <div ref={endRef} />
          </div>
          <Settings state={state} send={send} />
        </aside>
        <footer className="dock">
        <div className="hole" aria-label="Your cards">
          {me?.hole ? (
            me.hole.map((card) => <CardFace key={card} card={card} size="lg" />)
          ) : (
            <>
              <div className="card ghost lg" />
              <div className="card ghost lg" />
            </>
          )}
        </div>
        <div className="you">
          <span className="you-name">{me?.name ?? "You"}</span>
          <span className={`you-stack ${flash}`}>{money(me?.stack ?? 0)}</span>
          {me?.handName && <span className="hand-name">{me.handName}</span>}
          <div className="you-links">
            {me && (
              <button
                type="button"
                className={me.sittingOut ? "text-btn on" : "text-btn"}
                onClick={() => send({ type: "sitout", sittingOut: !me.sittingOut })}
              >
                {me.sittingOut ? "Sitting out next hand" : "Sit out next hand"}
              </button>
            )}
            {me && me.stack === 0 && (!me.inHand || between) && (
              <button type="button" className="btn brass" onClick={() => send({ type: "rebuy" })}>
                Rebuy {money(state.startingStack)}
              </button>
            )}
          </div>
        </div>
        <Actions state={state} send={send} />
      </footer>
      </div>
    </div>
  );
}

export function Welcome({
  initialName,
  busy,
  onStart,
}: {
  initialName: string;
  busy: boolean;
  onStart: (name: string) => void;
}) {
  const [name, setName] = useState(initialName);
  return (
    <main className="gate">
      <div className="gate-card">
        <p className="eyebrow">Texas Hold'em</p>
        <h1>Foldy</h1>
        <p className="lede">A quiet table for friends. Share a link, deal the cards, play for chips.</p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onStart(name.trim() || "Player");
          }}
        >
          <label>
            Your name
            <input
              value={name}
              maxLength={16}
              autoFocus
              autoComplete="nickname"
              placeholder="Alex"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <button className="btn brass wide" type="submit" disabled={busy}>
            {busy ? "Opening the table…" : "Start a table"}
          </button>
        </form>
        <p className="fine">1,000 chips to start. Blinds 10 / 20. Two to six players. No accounts, no cash.</p>
      </div>
    </main>
  );
}

export function JoinScreen({
  tableId,
  initialName,
  busy,
  onJoin,
}: {
  tableId: string;
  initialName: string;
  busy: boolean;
  onJoin: (name: string) => void;
}) {
  const [name, setName] = useState(initialName);
  return (
    <main className="gate">
      <div className="gate-card">
        <p className="eyebrow">Table {tableId}</p>
        <h1>Pull up a chair</h1>
        <p className="lede">You'll sit at the same table as everyone with this link.</p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onJoin(name.trim() || "Player");
          }}
        >
          <label>
            Your name
            <input
              value={name}
              maxLength={16}
              autoFocus
              autoComplete="nickname"
              placeholder="Jordan"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <button className="btn brass wide" type="submit" disabled={busy}>
            {busy ? "Sitting down…" : "Join the table"}
          </button>
        </form>
        <p className="fine">
          <a href="/">Start your own table</a>
        </p>
      </div>
    </main>
  );
}
