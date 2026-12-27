import { useEffect, useState } from "react";
import { loadSeat, savedName, useGame } from "./useGame";
import { JoinScreen, Room, Welcome } from "./screens";
import { TableCanvas } from "./TableCanvas";

function tableFromPath(): string | null {
  const match = location.pathname.match(/^\/t\/([A-Za-z0-9]{4,8})\/?$/);
  return match ? match[1].toUpperCase() : null;
}

export function App() {
  const [tableId, setTableId] = useState<string | null>(tableFromPath);
  const [now, setNow] = useState(() => Date.now());
  const game = useGame((id) => {
    if (location.pathname !== `/t/${id}`) history.pushState({}, "", `/t/${id}`);
    setTableId(id);
  });

  useEffect(() => {
    const onPop = () => setTableId(tableFromPath());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (!tableId) return;
    game.resume(tableId);
  }, [tableId, game.resume]);

  useEffect(() => {
    document.title = game.state ? `Foldy · ${game.state.tableId}` : "Foldy";
  }, [game.state]);

  const ticking = Boolean(game.state?.turnMs || game.state?.autoDealMs);
  useEffect(() => {
    if (!ticking) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [ticking]);

  const elapsed = game.receivedAt ? now - game.receivedAt : 0;

  return (
    <>
      {game.error && (
        <button className="toast" onClick={game.clearError}>
          {game.error}
        </button>
      )}
      {!tableId && <Welcome busy={game.status === "connecting"} initialName={savedName()} onStart={game.create} />}
      {tableId && !game.state && !loadSeat(tableId) && (
        <JoinScreen
          tableId={tableId}
          busy={game.status === "connecting" || game.status === "reconnecting"}
          initialName={savedName()}
          onJoin={(name) => game.join(tableId, name)}
        />
      )}
      {tableId && !game.state && loadSeat(tableId) && (
        <main className="gate">
          <TableCanvas state={null} />
          <div className="gate-card">
            <p className="eyebrow">Table {tableId}</p>
            <h1>Sitting down…</h1>
            <p className="lede">{game.status === "reconnecting" ? "Reconnecting to your seat." : "Taking your seat."}</p>
          </div>
        </main>
      )}
      {tableId && game.state && (
        <Room
          state={game.state}
          elapsed={elapsed}
          send={game.send}
          onLeave={game.leave}
          reconnecting={game.status === "reconnecting"}
        />
      )}
    </>
  );
}
