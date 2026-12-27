import * as THREE from "three";

const SUIT: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };

function canvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const el = document.createElement("canvas");
  el.width = width;
  el.height = height;
  const ctx = el.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable");
  return [el, ctx];
}

function textureFrom(el: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(el);
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

export function cardFaceTexture(card: string): THREE.CanvasTexture {
  const [el, ctx] = canvas(256, 360);
  const red = card[1] === "h" || card[1] === "d";
  const rank = card[0] === "T" ? "10" : (card[0] ?? "");
  const suit = SUIT[card[1] ?? ""] ?? "";
  const ink = red ? "#b4332a" : "#1c1915";

  ctx.fillStyle = "#f7f1e6";
  roundRect(ctx, 0, 0, 256, 360, 22);
  ctx.fill();
  ctx.strokeStyle = "rgba(40, 28, 16, 0.18)";
  ctx.lineWidth = 4;
  roundRect(ctx, 6, 6, 244, 348, 18);
  ctx.stroke();

  ctx.fillStyle = ink;
  ctx.font = rank === "10" ? "700 52px Fraunces, Georgia, serif" : "700 64px Fraunces, Georgia, serif";
  ctx.textAlign = "left";
  ctx.fillText(rank, 18, 70);
  ctx.font = "42px serif";
  ctx.fillText(suit, 20, 112);

  ctx.save();
  ctx.translate(238, 348);
  ctx.rotate(Math.PI);
  ctx.font = rank === "10" ? "700 52px Fraunces, Georgia, serif" : "700 64px Fraunces, Georgia, serif";
  ctx.fillText(rank, 18, 70);
  ctx.font = "42px serif";
  ctx.fillText(suit, 20, 112);
  ctx.restore();

  ctx.textAlign = "center";
  ctx.font = "120px serif";
  ctx.fillText(suit, 128, 210);

  return textureFrom(el);
}

export function cardBackTexture(): THREE.CanvasTexture {
  const [el, ctx] = canvas(256, 360);
  ctx.fillStyle = "#143d2b";
  roundRect(ctx, 0, 0, 256, 360, 22);
  ctx.fill();

  ctx.save();
  roundRect(ctx, 10, 10, 236, 340, 16);
  ctx.clip();
  ctx.fillStyle = "#1a4a34";
  ctx.fillRect(0, 0, 256, 360);
  ctx.strokeStyle = "rgba(224, 196, 138, 0.28)";
  ctx.lineWidth = 2;
  for (let i = -360; i < 420; i += 14) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 360, 360);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i, 360);
    ctx.lineTo(i + 360, 0);
    ctx.stroke();
  }
  ctx.restore();

  ctx.strokeStyle = "#f3ecdf";
  ctx.lineWidth = 8;
  roundRect(ctx, 12, 12, 232, 336, 14);
  ctx.stroke();
  ctx.strokeStyle = "#e0c48a";
  ctx.lineWidth = 3;
  roundRect(ctx, 22, 22, 212, 316, 10);
  ctx.stroke();

  ctx.fillStyle = "#e0c48a";
  ctx.beginPath();
  ctx.arc(128, 180, 28, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#143d2b";
  ctx.font = "700 28px Fraunces, Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("F", 128, 182);

  return textureFrom(el);
}

export function feltTexture(): THREE.CanvasTexture {
  const [el, ctx] = canvas(1024, 1024);
  ctx.fillStyle = "#146143";
  ctx.fillRect(0, 0, 1024, 1024);
  const image = ctx.getImageData(0, 0, 1024, 1024);
  for (let i = 0; i < image.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 18;
    image.data[i] = clampByte(image.data[i] + n);
    image.data[i + 1] = clampByte(image.data[i + 1] + n * 1.1);
    image.data[i + 2] = clampByte(image.data[i + 2] + n * 0.7);
  }
  ctx.putImageData(image, 0, 0);

  const glow = ctx.createRadialGradient(512, 430, 40, 512, 512, 520);
  glow.addColorStop(0, "rgba(255, 255, 255, 0.10)");
  glow.addColorStop(0.45, "rgba(20, 90, 56, 0.0)");
  glow.addColorStop(1, "rgba(0, 0, 0, 0.28)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1024, 1024);

  ctx.strokeStyle = "rgba(224, 196, 138, 0.22)";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.ellipse(512, 512, 430, 250, 0, 0, Math.PI * 2);
  ctx.stroke();

  const texture = textureFrom(el);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

export function woodTexture(): THREE.CanvasTexture {
  const [el, ctx] = canvas(512, 512);
  ctx.fillStyle = "#5c4328";
  ctx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y++) {
    const wave = Math.sin(y * 0.08) * 8 + Math.sin(y * 0.021) * 18;
    ctx.fillStyle = `rgba(${90 + wave}, ${62 + wave * 0.6}, ${32 + wave * 0.3}, 0.35)`;
    ctx.fillRect(0, y, 512, 1);
  }
  for (let i = 0; i < 40; i++) {
    ctx.strokeStyle = `rgba(30, 18, 8, ${0.08 + Math.random() * 0.12})`;
    ctx.beginPath();
    ctx.moveTo(0, Math.random() * 512);
    ctx.bezierCurveTo(160, Math.random() * 512, 340, Math.random() * 512, 512, Math.random() * 512);
    ctx.stroke();
  }
  return textureFrom(el);
}

export function chipTexture(face: string, edge: string): THREE.CanvasTexture {
  const [el, ctx] = canvas(256, 256);
  ctx.fillStyle = face;
  ctx.beginPath();
  ctx.arc(128, 128, 124, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = edge;
  ctx.lineWidth = 18;
  ctx.beginPath();
  ctx.arc(128, 128, 108, 0, Math.PI * 2);
  ctx.stroke();

  ctx.setLineDash([16, 14]);
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(128, 128, 92, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = edge;
  ctx.beginPath();
  ctx.arc(128, 128, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = face;
  ctx.beginPath();
  ctx.arc(128, 128, 34, 0, Math.PI * 2);
  ctx.fill();

  return textureFrom(el);
}

export function dealerTexture(): THREE.CanvasTexture {
  const [el, ctx] = canvas(128, 128);
  ctx.fillStyle = "#f3ecdf";
  ctx.beginPath();
  ctx.arc(64, 64, 62, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#8a6840";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(64, 64, 52, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#231c14";
  ctx.font = "700 54px Fraunces, Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("D", 64, 68);
  return textureFrom(el);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, value));
}
