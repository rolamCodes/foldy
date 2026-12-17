import { useCallback, useEffect, useRef, useState } from "react";
import type { ClientMsg, ServerMsg, TableView } from "../shared/types";

const NAME_KEY = "foldy-name";

export interface SeatSession {
  token: string;
  name: string;
}

export function savedName(): string {
  return localStorage.getItem(NAME_KEY) ?? "";
}

export function loadSeat(tableId: string): SeatSession | null {
  const raw = localStorage.getItem(`foldy:${tableId}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as SeatSession;
    if (!parsed.token || !parsed.name) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveSeat(tableId: string, session: SeatSession) {
  localStorage.setItem(`foldy:${tableId}`, JSON.stringify(session));
  localStorage.setItem(NAME_KEY, session.name);
}

function clearSeat(tableId: string) {
  localStorage.removeItem(`foldy:${tableId}`);
}

function socketUrl(): string {
  const protocol = location.protocol === "https:" ? "wss" : "ws";
  return `${protocol}://${location.host}/ws`;
}

export interface GameConnection {
  state: TableView | null;
  receivedAt: number;
  status: "idle" | "connecting" | "live" | "reconnecting";
  error: string | null;
  clearError: () => void;
  create: (name: string) => void;
  join: (tableId: string, name: string, token?: string) => void;
  resume: (tableId: string) => boolean;
  send: (message: ClientMsg) => void;
  leave: () => void;
}

export function useGame(onTable: (tableId: string) => void): GameConnection {
  const [state, setState] = useState<TableView | null>(null);
  const [receivedAt, setReceivedAt] = useState(0);
  const [status, setStatus] = useState<GameConnection["status"]>("idle");
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const resumeRef = useRef<ClientMsg | null>(null);
  const sessionTable = useRef<string | null>(null);
  const stopRef = useRef(false);
  const backoffRef = useRef(400);
  const onTableRef = useRef(onTable);
  onTableRef.current = onTable;

  const open = useCallback((first: ClientMsg) => {
    stopRef.current = false;
    const previous = wsRef.current;
    const ws = new WebSocket(socketUrl());
    wsRef.current = ws;
    previous?.close();
    setStatus((current) => (current === "live" ? "reconnecting" : "connecting"));

    ws.onopen = () => {
      ws.send(JSON.stringify(first));
    };

    ws.onmessage = (event) => {
      let message: ServerMsg;
      try {
        message = JSON.parse(String(event.data)) as ServerMsg;
      } catch {
        return;
      }
      if (message.type === "hello") {
        const session = { token: message.token, name: message.name };
        saveSeat(message.tableId, session);
        resumeRef.current = { type: "join", tableId: message.tableId, name: message.name, token: message.token };
        sessionTable.current = message.tableId;
        backoffRef.current = 400;
        setStatus("live");
        onTableRef.current(message.tableId);
        return;
      }
      if (message.type === "state") {
        setState(message.state);
        setReceivedAt(Date.now());
        setStatus("live");
        backoffRef.current = 400;
        return;
      }
      if (message.type === "error") {
        setError(message.message);
        if (message.code === "NO_TABLE") {
          stopRef.current = true;
          resumeRef.current = null;
          const tableId = sessionTable.current;
          sessionTable.current = null;
          if (tableId) clearSeat(tableId);
          setStatus("idle");
        }
        return;
      }
      if (message.type === "left") {
        const tableId = sessionTable.current;
        stopRef.current = true;
        resumeRef.current = null;
        sessionTable.current = null;
        if (tableId) clearSeat(tableId);
        setState(null);
        ws.close();
        history.pushState({}, "", "/");
        window.dispatchEvent(new PopStateEvent("popstate"));
      }
    };

    ws.onclose = () => {
      if (stopRef.current || wsRef.current !== ws) return;
      const resume = resumeRef.current;
      if (!resume) {
        setStatus("idle");
        return;
      }
      setStatus("reconnecting");
      const delay = backoffRef.current;
      backoffRef.current = Math.min(5000, delay * 2);
      window.setTimeout(() => {
        if (!stopRef.current && resumeRef.current) open(resumeRef.current);
      }, delay);
    };
  }, []);

  const create = useCallback(
    (name: string) => {
      setError(null);
      setState(null);
      sessionTable.current = null;
      open({ type: "create", name });
    },
    [open],
  );

  const join = useCallback(
    (tableId: string, name: string, token?: string) => {
      setError(null);
      sessionTable.current = tableId;
      open({ type: "join", tableId, name, token });
    },
    [open],
  );

  const resume = useCallback(
    (tableId: string) => {
      const socket = wsRef.current;
      const live = socket && socket.readyState !== WebSocket.CLOSED && socket.readyState !== WebSocket.CLOSING;
      if (sessionTable.current === tableId && live) return true;
      const saved = loadSeat(tableId);
      if (!saved) return false;
      setError(null);
      sessionTable.current = tableId;
      open({ type: "join", tableId, name: saved.name, token: saved.token });
      return true;
    },
    [open],
  );

  const send = useCallback((message: ClientMsg) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setError("Reconnecting…");
      return;
    }
    ws.send(JSON.stringify(message));
  }, []);

  const leave = useCallback(() => {
    const tableId = sessionTable.current;
    send({ type: "leave" });
    stopRef.current = true;
    resumeRef.current = null;
    sessionTable.current = null;
    if (tableId) clearSeat(tableId);
    wsRef.current?.close();
    wsRef.current = null;
    setState(null);
    setStatus("idle");
    history.pushState({}, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, [send]);

  useEffect(() => {
    return () => {
      stopRef.current = true;
      const socket = wsRef.current;
      wsRef.current = null;
      socket?.close();
    };
  }, []);

  return {
    state,
    receivedAt,
    status,
    error,
    clearError: () => setError(null),
    create,
    join,
    resume,
    send,
    leave,
  };
}
