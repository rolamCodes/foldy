import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomInt } from "node:crypto";
import { extname, join, normalize } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import type { ClientMsg, ServerMsg } from "../shared/types";
import { Table } from "./table";

const PORT = Number(process.env.PORT) || 8787;
const production = process.env.NODE_ENV === "production";
const tables = new Map<string, Table>();
const sockets = new WeakMap<WebSocket, { tableId: string; playerId: string }>();

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

function send(ws: WebSocket, message: ServerMsg) {
  if (ws.readyState !== ws.OPEN) return;
  ws.send(JSON.stringify(message));
}

function broadcast(table: Table) {
  for (const player of table.players) {
    if (!player.ws) continue;
    send(player.ws, { type: "state", state: table.viewFor(player.id) });
  }
}

function makeCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) code += alphabet[randomInt(alphabet.length)];
  return code;
}

function tableFor(ws: WebSocket): { table: Table; playerId: string } | null {
  const bound = sockets.get(ws);
  if (!bound) return null;
  const table = tables.get(bound.tableId);
  if (!table) return null;
  return { table, playerId: bound.playerId };
}

function bind(ws: WebSocket, table: Table, playerId: string, token: string, name: string) {
  sockets.set(ws, { tableId: table.id, playerId });
  send(ws, { type: "hello", tableId: table.id, playerId, token, name });
  table.touch();
}

function readMessage(raw: WebSocket.RawData): ClientMsg | null {
  if (raw instanceof Buffer && raw.length > 8_000) return null;
  try {
    const value = JSON.parse(String(raw)) as ClientMsg;
    if (!value || typeof value !== "object" || typeof value.type !== "string") return null;
    return value;
  } catch {
    return null;
  }
}

function serveStatic(req: IncomingMessage, res: ServerResponse) {
  const dist = join(process.cwd(), "dist");
  const url = new URL(req.url ?? "/", "http://localhost");
  let pathname = decodeURIComponent(url.pathname);
  if (pathname.includes("\0") || pathname.includes("..")) {
    res.writeHead(400);
    res.end("Bad path");
    return;
  }
  const relative = normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, "");
  let file = join(dist, relative);
  if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) file = join(dist, "index.html");
  if (!existsSync(file)) {
    res.writeHead(404);
    res.end("Build the app first: npm run build");
    return;
  }
  const type = TYPES[extname(file)] ?? "application/octet-stream";
  res.writeHead(200, {
    "content-type": type,
    "cache-control": file.endsWith("index.html") ? "no-cache" : "public, max-age=3600",
  });
  createReadStream(file).pipe(res);
}

const server = createServer((req, res) => {
  if (production) {
    serveStatic(req, res);
    return;
  }
  res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
  res.end("Foldy game server. Open the Vite app at http://localhost:5173\n");
});

const wss = new WebSocketServer({ server, path: "/ws" });

wss.on("connection", (ws) => {
  ws.on("message", (raw) => {
    const message = readMessage(raw);
    if (!message) {
      send(ws, { type: "error", message: "Bad message", code: "BAD" });
      return;
    }

    if ((message.type === "create" || message.type === "join") && sockets.has(ws)) return;

    if (message.type === "create") {
      let id = makeCode();
      while (tables.has(id)) id = makeCode();
      const table = new Table(id, () => broadcast(table));
      tables.set(id, table);
      const result = table.addPlayer(message.name ?? "", ws);
      if ("error" in result) {
        tables.delete(id);
        send(ws, { type: "error", message: result.error, code: result.code });
        return;
      }
      console.log(`[foldy] table ${id} opened by ${result.player.name}`);
      bind(ws, table, result.player.id, result.player.token, result.player.name);
      return;
    }

    if (message.type === "join") {
      const tableId = String(message.tableId ?? "").toUpperCase();
      const table = tables.get(tableId);
      if (!table) {
        send(ws, { type: "error", message: "That table doesn't exist.", code: "NO_TABLE" });
        return;
      }
      const result = table.addPlayer(message.name ?? "", ws, message.token);
      if ("error" in result) {
        send(ws, { type: "error", message: result.error, code: result.code });
        return;
      }
      console.log(`[foldy] ${result.player.name} joined ${tableId}`);
      bind(ws, table, result.player.id, result.player.token, result.player.name);
      return;
    }

    const bound = tableFor(ws);
    if (!bound) {
      send(ws, { type: "error", message: "Join a table first.", code: "BAD" });
      return;
    }
    const { table, playerId } = bound;
    let error: string | null = null;
    if (message.type === "action") {
      const action = message.action;
      if (action !== "fold" && action !== "check" && action !== "call" && action !== "raise") error = "Unknown action.";
      else error = table.act(playerId, action, message.amount);
    }
    else if (message.type === "deal") error = table.deal(playerId);
    else if (message.type === "sitout") error = table.setSittingOut(playerId, Boolean(message.sittingOut));
    else if (message.type === "rebuy") error = table.rebuy(playerId);
    else if (message.type === "settings") error = table.applySettings(playerId, message);
    else if (message.type === "leave") table.leave(playerId);
    if (error) send(ws, { type: "error", message: error, code: "BAD" });
    table.touch();
    if (table.players.length === 0) {
      table.destroy();
      tables.delete(table.id);
      console.log(`[foldy] table ${table.id} closed`);
    }
  });

  ws.on("close", () => {
    const bound = sockets.get(ws);
    if (!bound) return;
    sockets.delete(ws);
    const table = tables.get(bound.tableId);
    if (!table) return;
    table.markDisconnected(bound.playerId, ws);
    table.touch();
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [id, table] of tables) {
    const empty = table.players.every((player) => !player.connected);
    const stale = now - table.lastTouch > (empty ? 15 * 60 * 1000 : 6 * 60 * 60 * 1000);
    if (table.players.length === 0 || stale) {
      table.destroy();
      tables.delete(id);
    }
  }
}, 60_000).unref();

setInterval(() => {
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) client.ping();
  }
}, 25_000).unref();

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[foldy] game server on :${PORT}`);
});
