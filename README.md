# Foldy

Texas Hold'em for friends and family. Chips only — nothing to cash out. The table is a three.js scene: felt, rail, cards, chips, and the dealer button sit in 3D, with the betting controls overlaid on top.

One person starts a table and shares the link. Anyone who opens it sits at the same table. The game posts blinds, deals hole cards, and runs betting through the flop, turn, and river. The pot is paid, stacks update, and the next hand deals itself.

The first player is the host. No account is required. The host can change the buy-in, blinds, and an optional turn timer between hands. A player who busts can rebuy. Closing a tab keeps the seat, so a refresh reconnects to the same stack.

Two to six players.

## Play locally

```bash
npm install
npm run dev
```

Open http://localhost:5173, choose a name, and start a table. Copy the invite link into another browser. Tables live in the server process; restarting clears them.

## Production

```bash
npm run build
npm start
```

The app and the game socket are served together on port 8787 (override with `PORT`).
