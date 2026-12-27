import { useEffect, useRef } from "react";
import type { TableView } from "../shared/types";
import { PokerTableScene, type SeatAnchor } from "./three/tableScene";

export function TableCanvas({
  state,
  onAnchors,
}: {
  state: TableView | null;
  onAnchors?: (anchors: SeatAnchor[]) => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<PokerTableScene | null>(null);
  const stateRef = useRef(state);
  const anchorsRef = useRef(onAnchors);
  stateRef.current = state;
  anchorsRef.current = onAnchors;

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const scene = new PokerTableScene(canvas);
    sceneRef.current = scene;
    const hero = () => stateRef.current?.players.find((player) => player.id === stateRef.current?.youId)?.seat ?? 0;
    scene.setView(stateRef.current, hero());
    scene.start();

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      scene.resize(rect.width, rect.height);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);
    window.addEventListener("resize", resize);

    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      anchorsRef.current?.(scene.projectSeats());
    };
    tick();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", resize);
      scene.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const hero = state?.players.find((player) => player.id === state.youId)?.seat ?? 0;
    scene.setView(state, hero);
  }, [state]);

  return (
    <div className="table-canvas" ref={wrapRef}>
      <canvas ref={canvasRef} />
    </div>
  );
}
