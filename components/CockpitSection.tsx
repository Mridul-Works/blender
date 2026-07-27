"use client";

import { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Environment } from "@react-three/drei";
import {
  Bloom,
  ChromaticAberration,
  EffectComposer,
  Noise,
  ToneMapping,
  Vignette,
} from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import * as THREE from "three";
import { MathUtils } from "three";
import type { Group, Mesh, MeshStandardMaterial } from "three";

const STAR_DEPTH = 140;
const TRAVEL_DIST = 160;

const STAGES = [
  {
    title: "Somewhere between worlds",
    body: "Cruise velocity. Nothing but starlight and the hum of the cabin.",
    center: 0.22,
  },
  {
    title: "New worlds ahead",
    body: "Gas giants and frozen moons drift past the glass. Every one is a lesson waiting to happen.",
    center: 0.72,
  },
];

function smooth01(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

/* ------------------------------ warp shaders ------------------------------ */

const STAR_VERTEX = /* glsl */ `
  uniform float uTravel;
  uniform float uDepth;
  attribute float aTint;
  varying float vTint;

  void main() {
    vTint = aTint;
    vec3 pos = position;
    float z = mod(pos.z + uTravel, uDepth) - uDepth + 1.5;
    vec4 mv = modelViewMatrix * vec4(pos.x, pos.y, z, 1.0);
    gl_PointSize = clamp(120.0 / -mv.z, 1.0, 4.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const STAR_FRAGMENT = /* glsl */ `
  varying float vTint;

  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c) * 2.0;
    float a = smoothstep(1.0, 0.2, d);
    vec3 col = mix(vec3(0.85, 0.9, 1.0), vec3(0.65, 0.78, 1.0), vTint);
    gl_FragColor = vec4(col, a * 0.6);
  }
`;

/**
 * Motion-blur streaks as screen-aligned ribbon quads: each streak is a quad
 * stretched between its head and tail projections, offset sideways in screen
 * space, with a soft cross-section and a bright head — like a long-exposure
 * photograph of a star field.
 */
const STREAK_VERTEX = /* glsl */ `
  uniform float uTravel;
  uniform float uDepth;
  uniform float uStretch;
  attribute float aHead;
  attribute float aSide;
  attribute float aTint;
  attribute float aWidth;
  varying float vHead;
  varying float vSide;
  varying float vTint;

  void main() {
    vHead = aHead;
    vSide = aSide;
    vTint = aTint;

    float zh = mod(position.z + uTravel, uDepth) - uDepth + 1.5;
    float zt = zh - uStretch * (0.6 + aTint * 0.9);

    vec4 ph = projectionMatrix * modelViewMatrix * vec4(position.xy, zh, 1.0);
    vec4 pt = projectionMatrix * modelViewMatrix * vec4(position.xy, zt, 1.0);

    vec2 dir = pt.xy / max(pt.w, 1e-4) - ph.xy / max(ph.w, 1e-4);
    float len = max(length(dir), 1e-5);
    vec2 perp = vec2(-dir.y, dir.x) / len;

    vec4 pos = mix(pt, ph, aHead);
    float w = 0.0016 * aWidth * (0.7 + aHead * 0.6);
    pos.xy += perp * aSide * w * pos.w;
    gl_Position = pos;
  }
`;

const STREAK_FRAGMENT = /* glsl */ `
  varying float vHead;
  varying float vSide;
  varying float vTint;

  void main() {
    float edge = 1.0 - vSide * vSide; // soft ribbon cross-section
    float along = 0.2 + 0.8 * vHead; // tail fades, head bright
    vec3 col = mix(vec3(0.92, 0.95, 1.0), vec3(0.55, 0.7, 0.95), vTint);
    col += vHead * 0.25;
    gl_FragColor = vec4(col, edge * along * (0.22 + vTint * 0.3));
  }
`;

/* ---------------------------- atmosphere shader ---------------------------- */

const ATMO_VERTEX = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vWorldPos;

  void main() {
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const ATMO_FRAGMENT = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vWorldPos;

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    float glow = pow(1.0 - abs(dot(normalize(vNormalW), V)), 2.2);
    gl_FragColor = vec4(vec3(0.4, 0.62, 0.95) * glow, glow * 0.9);
  }
`;

/* ------------------------------ planet shader ------------------------------ */

const PLANET_VERTEX = /* glsl */ `
  varying vec3 vPos;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;

  void main() {
    vPos = normalize(position);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const PLANET_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uSeed;
  uniform float uBandMix;
  uniform vec3 uLightDir;
  varying vec3 vPos;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;

  float hash(vec3 p) {
    return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
  }

  float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash(i);
    float n100 = hash(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z
    );
  }

  float fbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p *= 2.1;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    float n = fbm(vPos * 2.5 + uSeed);
    float bands = 0.5 + 0.5 * sin(vPos.y * 6.0 + n * 4.0 + uSeed);
    float m = mix(n * 1.2, bands, uBandMix);
    vec3 albedo = mix(uColorA, uColorB, clamp(m, 0.0, 1.0));

    vec3 N = normalize(vNormalW);
    vec3 L = normalize(uLightDir);
    float ndl = clamp(dot(N, L), 0.0, 1.0);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float fres = pow(1.0 - max(dot(N, V), 0.0), 2.5);

    vec3 col = albedo * (0.16 + 0.8 * ndl) + albedo * fres * 0.3;
    gl_FragColor = vec4(col, 1.0);
  }
`;

/* --------------------------- procedural textures --------------------------- */

/* ------------------ instrument drawing helpers (canvas) ------------------ */

type Ctx = CanvasRenderingContext2D;

function drawScrew(c: Ctx, x: number, y: number) {
  c.fillStyle = "#33363d";
  c.beginPath();
  c.arc(x, y, 4, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = "#565b64";
  c.lineWidth = 1;
  c.stroke();
  const a = ((x * 13 + y * 7) % 180) * (Math.PI / 180);
  c.strokeStyle = "#1b1d21";
  c.beginPath();
  c.moveTo(x - Math.cos(a) * 2.5, y - Math.sin(a) * 2.5);
  c.lineTo(x + Math.cos(a) * 2.5, y + Math.sin(a) * 2.5);
  c.stroke();
}

function panelLabel(c: Ctx, text: string, x: number, y: number, size = 12, color = "#8f96a1") {
  c.fillStyle = color;
  c.font = `${size}px monospace`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(text.toUpperCase(), x, y);
}

function drawBezel(c: Ctx, x: number, y: number, w: number, h: number) {
  c.fillStyle = "#1a1c21";
  c.fillRect(x - 5, y - 5, w + 10, h + 10);
  c.fillStyle = "#0b0c0f";
  c.fillRect(x, y, w, h);
  c.strokeStyle = "rgba(255,255,255,0.06)";
  c.lineWidth = 1;
  c.strokeRect(x, y, w, h);
  drawScrew(c, x - 1, y - 1);
  drawScrew(c, x + w + 1, y - 1);
  drawScrew(c, x - 1, y + h + 1);
  drawScrew(c, x + w + 1, y + h + 1);
}

function drawSevenSeg(c: Ctx, text: string, x: number, y: number, size = 28, color = "#f2b354") {
  c.save();
  c.shadowColor = color;
  c.shadowBlur = 9;
  c.fillStyle = color;
  c.font = `bold ${size}px monospace`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(text, x, y);
  c.restore();
}

function drawToggle(c: Ctx, x: number, y: number, on: boolean) {
  c.fillStyle = "#0c0d10";
  c.fillRect(x - 9, y - 15, 18, 30);
  c.strokeStyle = "#2a2d34";
  c.strokeRect(x - 9, y - 15, 18, 30);
  const dir = on ? -1 : 1;
  c.strokeStyle = "#b9bec7";
  c.lineWidth = 3.5;
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(x, y + dir * 11);
  c.stroke();
  c.fillStyle = "#d8dbe1";
  c.beginPath();
  c.arc(x, y + dir * 11, 4.5, 0, Math.PI * 2);
  c.fill();
}

function drawKnob(c: Ctx, x: number, y: number, r: number) {
  c.fillStyle = "#20232a";
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = "#3a3e46";
  c.lineWidth = 2;
  c.stroke();
  const a = -Math.PI / 2 + (Math.random() - 0.5) * 2;
  c.strokeStyle = "#cfd4dc";
  c.lineWidth = 3;
  c.beginPath();
  c.moveTo(x + Math.cos(a) * r * 0.3, y + Math.sin(a) * r * 0.3);
  c.lineTo(x + Math.cos(a) * r * 0.85, y + Math.sin(a) * r * 0.85);
  c.stroke();
}

function drawRoundGauge(c: Ctx, x: number, y: number, r: number, value: number, label: string, unit: string) {
  c.fillStyle = "#0b0c0f";
  c.beginPath();
  c.arc(x, y, r + 6, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = "#2a2d34";
  c.lineWidth = 2;
  c.stroke();

  const start = Math.PI * 0.75;
  const sweep = Math.PI * 1.5;
  // redline zone
  c.strokeStyle = "#b4552e";
  c.lineWidth = 4;
  c.beginPath();
  c.arc(x, y, r - 6, start + sweep * 0.82, start + sweep);
  c.stroke();
  // ticks
  for (let i = 0; i <= 10; i++) {
    const a = start + (sweep * i) / 10;
    c.strokeStyle = "rgba(215,220,228,0.75)";
    c.lineWidth = i % 5 === 0 ? 2.5 : 1.3;
    c.beginPath();
    c.moveTo(x + Math.cos(a) * (r - 13), y + Math.sin(a) * (r - 13));
    c.lineTo(x + Math.cos(a) * (r - 4), y + Math.sin(a) * (r - 4));
    c.stroke();
  }
  // needle
  const a = start + sweep * value;
  c.strokeStyle = "#e6e9ee";
  c.lineWidth = 2.5;
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(x + Math.cos(a) * (r - 10), y + Math.sin(a) * (r - 10));
  c.stroke();
  c.fillStyle = "#d8dbe1";
  c.beginPath();
  c.arc(x, y, 4.5, 0, Math.PI * 2);
  c.fill();
  // readout + label
  c.fillStyle = "#7fd99a";
  c.font = "bold 15px monospace";
  c.textAlign = "center";
  c.fillText((value * 100).toFixed(1), x, y + r * 0.55);
  panelLabel(c, `${label} ${unit}`, x, y + r + 20, 12);
}

function drawTapeGauge(c: Ctx, x: number, y: number, w: number, h: number, value: number, label: string) {
  c.fillStyle = "#0b0c0f";
  c.fillRect(x, y, w, h);
  c.strokeStyle = "#2a2d34";
  c.strokeRect(x, y, w, h);
  const fh = (h - 8) * value;
  const grad = c.createLinearGradient(0, y + h - 4 - fh, 0, y + h - 4);
  grad.addColorStop(0, "#69c98a");
  grad.addColorStop(1, "#2e7a4c");
  c.fillStyle = grad;
  c.fillRect(x + 4, y + h - 4 - fh, w - 8, fh);
  for (let i = 1; i < 5; i++) {
    c.strokeStyle = "rgba(215,220,228,0.4)";
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(x, y + (h * i) / 5);
    c.lineTo(x + 6, y + (h * i) / 5);
    c.stroke();
  }
  panelLabel(c, label, x + w / 2, y + h + 16, 11);
}

/**
 * Main instrument deck, laid out like a real flight panel: PFD, engine
 * gauge cluster, autopilot mode panel, radio stack, and systems tapes —
 * symmetric, aligned, and labeled.
 */
function createPanelTexture(): THREE.CanvasTexture {
  const W = 2048;
  const H = 416;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d")!;

  // brushed panel base
  const base = c.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, "#17191e");
  base.addColorStop(1, "#101216");
  c.fillStyle = base;
  c.fillRect(0, 0, W, H);
  for (let i = 0; i < 260; i++) {
    c.fillStyle = `rgba(255,255,255,${(Math.random() * 0.02).toFixed(3)})`;
    c.fillRect(0, Math.random() * H, W, 1);
  }

  // section dividers
  for (const dx of [560, 900, 1470, 1710]) {
    c.fillStyle = "#08090b";
    c.fillRect(dx, 12, 2, H - 24);
    c.fillStyle = "#262a30";
    c.fillRect(dx + 2, 12, 1, H - 24);
  }
  // edge screws
  for (let x = 90; x < W; x += 160) {
    drawScrew(c, x, 14);
    drawScrew(c, x + 80, H - 12);
  }

  /* --- primary flight display --- */
  drawBezel(c, 50, 36, 460, 336);
  const cx = 280;
  const hy = 190; // horizon
  c.save();
  c.beginPath();
  c.rect(50, 36, 460, 336);
  c.clip();
  c.translate(cx, hy);
  c.rotate(-0.035);
  c.fillStyle = "#22384f";
  c.fillRect(-300, -220, 600, 220);
  c.fillStyle = "#453723";
  c.fillRect(-300, 0, 600, 220);
  c.strokeStyle = "#e6e9ee";
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(-300, 0);
  c.lineTo(300, 0);
  c.stroke();
  // pitch ladder
  for (const step of [-2, -1, 1, 2]) {
    const py = step * 52;
    c.strokeStyle = "rgba(230,233,238,0.85)";
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(-45, py);
    c.lineTo(45, py);
    c.stroke();
    c.fillStyle = "rgba(230,233,238,0.85)";
    c.font = "11px monospace";
    c.textAlign = "left";
    c.fillText(String(Math.abs(step) * 10), 52, py + 4);
  }
  c.restore();
  // aircraft symbol
  c.strokeStyle = "#e8d44c";
  c.lineWidth = 3.5;
  c.beginPath();
  c.moveTo(cx - 70, hy);
  c.lineTo(cx - 30, hy);
  c.lineTo(cx - 30, hy + 10);
  c.moveTo(cx + 70, hy);
  c.lineTo(cx + 30, hy);
  c.lineTo(cx + 30, hy + 10);
  c.stroke();
  c.fillStyle = "#e8d44c";
  c.fillRect(cx - 3, hy - 3, 6, 6);
  // speed / altitude tapes
  for (const [tx, val] of [[64, "742"], [452, "412"]] as const) {
    c.fillStyle = "rgba(7,8,10,0.82)";
    c.fillRect(tx, 60, 44, 290);
    c.strokeStyle = "#2a2d34";
    c.strokeRect(tx, 60, 44, 290);
    for (let ty = 74; ty < 344; ty += 27) {
      c.strokeStyle = "rgba(215,220,228,0.5)";
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(tx, ty);
      c.lineTo(tx + 8, ty);
      c.stroke();
    }
    c.fillStyle = "#0d1a12";
    c.fillRect(tx - 2, hy - 14, 48, 28);
    c.strokeStyle = "#7fd99a";
    c.strokeRect(tx - 2, hy - 14, 48, 28);
    c.fillStyle = "#7fd99a";
    c.font = "bold 15px monospace";
    c.textAlign = "center";
    c.fillText(val, tx + 22, hy + 5);
  }
  // mode annunciations
  c.fillStyle = "#7fd99a";
  c.font = "bold 13px monospace";
  c.textAlign = "center";
  c.fillText("AP1   ALT   NAV", cx, 56);
  // CRT scanlines on the screen only
  c.fillStyle = "rgba(0,0,0,0.14)";
  for (let y = 36; y < 372; y += 3) c.fillRect(50, y, 460, 1);

  /* --- engine gauge cluster --- */
  drawRoundGauge(c, 660, 122, 54, 0.62 + Math.random() * 0.2, "N1", "%");
  drawRoundGauge(c, 812, 122, 54, 0.55 + Math.random() * 0.2, "EGT", "°C");
  drawRoundGauge(c, 660, 292, 54, 0.4 + Math.random() * 0.3, "FF", "KG/H");
  drawRoundGauge(c, 812, 292, 54, 0.5 + Math.random() * 0.25, "OIL", "PSI");

  /* --- autopilot mode panel --- */
  panelLabel(c, "AUTO FLIGHT", 1185, 30, 13, "#aab1bc");
  const apWindows: [string, string][] = [
    ["HDG", "044"],
    ["ALT", "41200"],
    ["SPD", "742"],
    ["V/S", "+0200"],
  ];
  apWindows.forEach(([lbl, val], i) => {
    const x = 940 + i * 133;
    panelLabel(c, lbl, x + 55, 56, 11);
    drawBezel(c, x, 68, 110, 52);
    drawSevenSeg(c, val, x + 55, 95, 24);
  });
  // mode buttons
  const buttons = ["AP1", "A/T", "HDG", "NAV", "APPR", "ALT"];
  buttons.forEach((lbl, i) => {
    const x = 945 + i * 86;
    const lit = i === 0 || i === 3;
    c.fillStyle = lit ? "rgba(52,211,153,0.12)" : "#0c0d10";
    c.fillRect(x, 158, 72, 46);
    c.strokeStyle = "#2a2d34";
    c.strokeRect(x, 158, 72, 46);
    if (lit) {
      c.fillStyle = "#34d399";
      c.fillRect(x + 22, 164, 28, 4);
    }
    panelLabel(c, lbl, x + 36, 186, 13, lit ? "#8ee6bb" : "#7d848f");
  });
  // selector knobs
  ["HDG SEL", "ALT SEL", "BARO"].forEach((lbl, i) => {
    const x = 1010 + i * 150;
    drawKnob(c, x, 300, 27);
    panelLabel(c, lbl, x, 344, 11);
  });

  /* --- radio stack --- */
  const radios: [string, string][] = [
    ["COM 1", "118.25"],
    ["NAV 1", "110.30"],
    ["XPDR", "4517"],
  ];
  radios.forEach(([lbl, val], i) => {
    const y = 46 + i * 92;
    panelLabel(c, lbl, 1548, y - 6, 11);
    drawBezel(c, 1495, y + 4, 130, 48);
    drawSevenSeg(c, val, 1560, y + 29, 20);
    drawKnob(c, 1662, y + 28, 16);
  });
  panelLabel(c, "COMM / NAV", 1590, 366, 12, "#aab1bc");

  /* --- systems tapes + switches --- */
  ["FUEL", "O2", "H2O", "PWR"].forEach((lbl, i) => {
    drawTapeGauge(c, 1745 + i * 66, 46, 36, 212, 0.3 + Math.random() * 0.6, lbl);
  });
  ["PUMP", "VENT", "IMU", "RAD"].forEach((lbl, i) => {
    const x = 1765 + i * 66;
    drawToggle(c, x, 330, Math.random() > 0.4);
    panelLabel(c, lbl, x, 366, 10);
  });

  // gentle wear over everything
  for (let i = 0; i < 1400; i++) {
    const shade = Math.random() > 0.5 ? "255,255,255" : "0,0,0";
    c.fillStyle = `rgba(${shade},${(Math.random() * 0.025).toFixed(3)})`;
    c.fillRect(Math.random() * W, Math.random() * H, 1.5, 1.5);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 16;
  return texture;
}

/** Side console: circuit breaker field, pumps and fuel readout. */
function createSideConsoleTexture(): THREE.CanvasTexture {
  const W = 1024;
  const H = 470;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d")!;

  const base = c.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, "#16181d");
  base.addColorStop(1, "#0f1115");
  c.fillStyle = base;
  c.fillRect(0, 0, W, H);

  c.fillStyle = "#08090b";
  c.fillRect(510, 16, 2, H - 32);
  for (let y = 30; y < H; y += 130) {
    drawScrew(c, 16, y);
    drawScrew(c, W - 16, y + 60);
  }

  // circuit breaker field
  panelLabel(c, "CIRCUIT BREAKERS", 265, 36, 13, "#aab1bc");
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 7; col++) {
      const x = 80 + col * 62;
      const y = 84 + row * 74;
      const pulled = Math.random() < 0.08;
      c.fillStyle = "#1e2126";
      c.beginPath();
      c.arc(x, y, 9, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = pulled ? "#c8ccd2" : "#3c4048";
      c.lineWidth = pulled ? 2.5 : 1.5;
      c.stroke();
      c.fillStyle = "rgba(200,204,210,0.35)";
      c.fillRect(x - 14, y + 16, 28, 2);
    }
  }

  // pumps and ignition
  panelLabel(c, "FUEL SYS", 765, 36, 13, "#aab1bc");
  drawKnob(c, 650, 120, 30);
  panelLabel(c, "FUEL PUMP", 650, 170, 11);
  drawKnob(c, 860, 120, 30);
  panelLabel(c, "IGNITION", 860, 170, 11);

  const rockers: [string, boolean][] = [
    ["PUMP 1", true],
    ["PUMP 2", true],
    ["XFEED", false],
    ["HTR L", false],
    ["HTR R", true],
    ["DUMP", false],
  ];
  rockers.forEach(([lbl, on], i) => {
    const x = 610 + (i % 3) * 125;
    const y = 235 + Math.floor(i / 3) * 90;
    drawToggle(c, x, y, on);
    panelLabel(c, lbl, x, y + 36, 10);
  });

  // fuel readout
  drawBezel(c, 600, 396, 320, 52);
  drawSevenSeg(c, "FUEL  8420 KG", 760, 423, 20);

  for (let i = 0; i < 900; i++) {
    const shade = Math.random() > 0.5 ? "255,255,255" : "0,0,0";
    c.fillStyle = `rgba(${shade},${(Math.random() * 0.025).toFixed(3)})`;
    c.fillRect(Math.random() * W, Math.random() * H, 1.5, 1.5);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Worn graphite for the cockpit frame: grain, seams, scuffs, fasteners. */
function createFrameMaps(): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const S = 512;
  const color = document.createElement("canvas");
  color.width = S;
  color.height = S;
  const c = color.getContext("2d")!;

  const rough = document.createElement("canvas");
  rough.width = S;
  rough.height = S;
  const r = rough.getContext("2d")!;

  c.fillStyle = "#111318";
  c.fillRect(0, 0, S, S);
  r.fillStyle = "#8c8c8c";
  r.fillRect(0, 0, S, S);

  // surface grain
  for (let i = 0; i < 5200; i++) {
    const shade = Math.random() > 0.5 ? "255,255,255" : "0,0,0";
    c.fillStyle = `rgba(${shade},${(Math.random() * 0.05).toFixed(3)})`;
    c.fillRect(Math.random() * S, Math.random() * S, 1.5, 1.5);
  }

  // panel seams with fastener dots
  c.strokeStyle = "rgba(0,0,0,0.4)";
  c.lineWidth = 2;
  for (const f of [0.25, 0.55, 0.8]) {
    c.beginPath();
    c.moveTo(0, S * f);
    c.lineTo(S, S * f);
    c.stroke();
    c.beginPath();
    c.moveTo(S * f, 0);
    c.lineTo(S * f, S);
    c.stroke();
    for (let i = 0; i < 6; i++) {
      c.fillStyle = "rgba(190,195,205,0.25)";
      c.beginPath();
      c.arc(S * f + 8, 30 + i * 85, 2.5, 0, Math.PI * 2);
      c.fill();
    }
  }

  // scuffs and wear — glossier where paint has rubbed off
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * S;
    const y = Math.random() * S;
    const len = 10 + Math.random() * 60;
    const ang = Math.random() * Math.PI;
    c.strokeStyle = `rgba(160,166,178,${(0.03 + Math.random() * 0.07).toFixed(3)})`;
    c.lineWidth = 1 + Math.random() * 1.5;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    c.stroke();
    r.strokeStyle = `rgba(70,70,70,${(0.2 + Math.random() * 0.3).toFixed(3)})`;
    r.lineWidth = 1 + Math.random() * 1.5;
    r.beginPath();
    r.moveTo(x, y);
    r.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    r.stroke();
  }

  const map = new THREE.CanvasTexture(color);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.anisotropy = 8;

  const roughnessMap = new THREE.CanvasTexture(rough);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2, 2);

  return { map, roughnessMap };
}

/** Smudges and wipe marks for the canopy glass. */
function createGlassTexture(): THREE.CanvasTexture {
  const S = 512;
  const canvas = document.createElement("canvas");
  canvas.width = S;
  canvas.height = S;
  const c = canvas.getContext("2d")!;

  c.fillStyle = "#000000";
  c.fillRect(0, 0, S, S);

  // broad wipe arcs
  for (let i = 0; i < 7; i++) {
    c.strokeStyle = `rgba(255,255,255,${(0.015 + Math.random() * 0.02).toFixed(3)})`;
    c.lineWidth = 22 + Math.random() * 40;
    c.beginPath();
    c.arc(
      S * (0.2 + Math.random() * 0.6),
      S * (0.9 + Math.random() * 0.4),
      S * (0.4 + Math.random() * 0.4),
      Math.PI * 1.1,
      Math.PI * 1.9
    );
    c.stroke();
  }
  // fine smudge speckle
  for (let i = 0; i < 900; i++) {
    c.fillStyle = `rgba(255,255,255,${(Math.random() * 0.03).toFixed(3)})`;
    c.fillRect(Math.random() * S, Math.random() * S, 2 + Math.random() * 5, 1 + Math.random() * 3);
  }

  const texture = new THREE.CanvasTexture(canvas);
  return texture;
}

/** Center pedestal screen: blue nav map. */
function createNavTexture(): THREE.CanvasTexture {
  const W = 512;
  const H = 320;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d")!;

  c.fillStyle = "#060b12";
  c.fillRect(0, 0, W, H);

  c.strokeStyle = "rgba(56,142,255,0.14)";
  c.lineWidth = 1;
  for (let x = 0; x < W; x += 28) {
    c.beginPath();
    c.moveTo(x, 0);
    c.lineTo(x, H);
    c.stroke();
  }
  for (let y = 0; y < H; y += 28) {
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(W, y);
    c.stroke();
  }

  // route line with waypoints
  c.strokeStyle = "#5aa2ff";
  c.lineWidth = 2.5;
  c.beginPath();
  c.moveTo(40, 250);
  c.bezierCurveTo(160, 190, 240, 120, 460, 70);
  c.stroke();
  for (const [x, y] of [[40, 250], [180, 178], [310, 112], [460, 70]] as const) {
    c.fillStyle = "#9cc4ff";
    c.beginPath();
    c.arc(x, y, 5, 0, Math.PI * 2);
    c.fill();
  }
  c.strokeStyle = "rgba(90,162,255,0.6)";
  c.beginPath();
  c.arc(180, 178, 14, 0, Math.PI * 2);
  c.stroke();

  c.fillStyle = "#7fb2ff";
  c.font = "bold 17px monospace";
  c.fillText("ROUTE 7G — ORION SPUR", 24, 34);
  c.font = "13px monospace";
  c.fillStyle = "rgba(127,178,255,0.8)";
  c.fillText("WARP 2.4c   ETA 06:12", 24, 58);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Overhead annunciator grid: labeled caution lamps, a few lit. */
function createOverheadTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 138;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d")!;

  c.fillStyle = "#101114";
  c.fillRect(0, 0, W, H);

  const lamps: [string, "amber" | "green" | "off"][] = [
    ["AP ENG", "amber"],
    ["O2 NORM", "green"],
    ["HYD", "off"],
    ["PRESS", "off"],
    ["IMU", "off"],
    ["BUS TIE", "amber"],
    ["ANTI ICE", "off"],
    ["DOORS", "off"],
    ["APU", "off"],
  ];
  lamps.forEach(([lbl, state], i) => {
    const x = 14 + (i % 3) * 78;
    const y = 12 + Math.floor(i / 3) * 42;
    c.fillStyle =
      state === "amber"
        ? "rgba(232,163,60,0.16)"
        : state === "green"
          ? "rgba(52,211,153,0.14)"
          : "#0b0c0f";
    c.fillRect(x, y, 70, 32);
    c.strokeStyle = "#2a2d34";
    c.lineWidth = 1;
    c.strokeRect(x, y, 70, 32);
    c.save();
    if (state !== "off") {
      c.shadowColor = state === "amber" ? "#e8a33c" : "#34d399";
      c.shadowBlur = 6;
    }
    c.fillStyle =
      state === "amber" ? "#f0b45c" : state === "green" ? "#7fe0b0" : "#4c525b";
    c.font = "bold 10px monospace";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(lbl, x + 35, y + 16);
    c.restore();
  });

  drawScrew(c, 8, 8);
  drawScrew(c, W - 8, 8);
  drawScrew(c, 8, H - 8);
  drawScrew(c, W - 8, H - 8);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/* -------------------------------- geometry -------------------------------- */

function createStarGeometry(count: number): THREE.BufferGeometry {
  const positions = new Float32Array(count * 3);
  const tints = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 50;
    positions[i * 3 + 1] = (Math.random() - 0.5) * 34;
    positions[i * 3 + 2] = Math.random() * STAR_DEPTH;
    tints[i] = Math.random();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aTint", new THREE.BufferAttribute(tints, 1));
  return geometry;
}

function createStreakGeometry(count: number): THREE.BufferGeometry {
  // 4 vertices per streak: (head/tail) x (side -1/+1), indexed as two triangles
  const positions = new Float32Array(count * 4 * 3);
  const heads = new Float32Array(count * 4);
  const sides = new Float32Array(count * 4);
  const tints = new Float32Array(count * 4);
  const widths = new Float32Array(count * 4);
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const x = (Math.random() - 0.5) * 48;
    const y = (Math.random() - 0.5) * 32;
    const z = Math.random() * STAR_DEPTH;
    const tint = Math.random();
    const width = 0.5 + Math.random() * 1.3;
    for (let j = 0; j < 4; j++) {
      const v = i * 4 + j;
      positions[v * 3] = x;
      positions[v * 3 + 1] = y;
      positions[v * 3 + 2] = z;
      heads[v] = j < 2 ? 1 : 0;
      sides[v] = j % 2 === 0 ? -1 : 1;
      tints[v] = tint;
      widths[v] = width;
    }
    const base = i * 4;
    indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aHead", new THREE.BufferAttribute(heads, 1));
  geometry.setAttribute("aSide", new THREE.BufferAttribute(sides, 1));
  geometry.setAttribute("aTint", new THREE.BufferAttribute(tints, 1));
  geometry.setAttribute("aWidth", new THREE.BufferAttribute(widths, 1));
  geometry.setIndex(indices);
  return geometry;
}

/** Dust motes drifting in the cabin light. */
const DUST_VERTEX = /* glsl */ `
  uniform float uTime;
  attribute float aPhase;

  void main() {
    vec3 pos = position;
    pos.x += sin(uTime * 0.4 + aPhase * 6.28) * 0.03;
    pos.y += sin(uTime * 0.27 + aPhase * 12.0) * 0.03;
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = clamp(5.0 / -mv.z, 1.0, 3.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const DUST_FRAGMENT = /* glsl */ `
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float a = smoothstep(0.5, 0.1, length(c));
    gl_FragColor = vec4(vec3(0.9, 0.88, 0.82), a * 0.12);
  }
`;

function createDustGeometry(count: number): THREE.BufferGeometry {
  const positions = new Float32Array(count * 3);
  const phases = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 3.6;
    positions[i * 3 + 1] = -1.2 + Math.random() * 2.8;
    positions[i * 3 + 2] = -0.4 - Math.random() * 1.6;
    phases[i] = Math.random();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
  return geometry;
}

/** Soft radial glow for the warp convergence point. */
function createGlowTexture(color: string): THREE.CanvasTexture {
  const S = 256;
  const canvas = document.createElement("canvas");
  canvas.width = S;
  canvas.height = S;
  const c = canvas.getContext("2d")!;
  const g = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, color);
  g.addColorStop(1, "rgba(0,0,0,0)");
  c.fillStyle = g;
  c.fillRect(0, 0, S, S);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/* ---------------------------------- scene ---------------------------------- */

const PLANET_PALETTES: [string, string][] = [
  ["#93b7cf", "#27435e"],
  ["#c9908b", "#5e2a28"],
  ["#d9b36a", "#7a5222"],
  ["#8fbf9d", "#2e5747"],
  ["#a89ecf", "#3f3566"],
  ["#8a94a3", "#232a35"],
];

const SUN_DIR = new THREE.Vector3(4, 2, 3).normalize();
const FRAME_COLOR = "#0b0c10";

function TravelScene({ progressRef }: { progressRef: React.RefObject<number> }) {
  const world = useRef<Group>(null);
  const planetRefs = useRef<(Mesh | null)[]>([]);
  const blinkRefs = useRef<(Mesh | null)[]>([]);
  const smoothed = useRef(0);
  const lastP = useRef(0);
  const boost = useRef(0);

  const starGeometry = useMemo(() => createStarGeometry(900), []);
  const streakGeometry = useMemo(() => createStreakGeometry(700), []);
  const dustGeometry = useMemo(() => createDustGeometry(90), []);

  const starMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uTravel: { value: 0 }, uDepth: { value: STAR_DEPTH } },
        vertexShader: STAR_VERTEX,
        fragmentShader: STAR_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    []
  );
  const streakMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uTravel: { value: 0 },
          uDepth: { value: STAR_DEPTH },
          uStretch: { value: 2.8 },
        },
        vertexShader: STREAK_VERTEX,
        fragmentShader: STREAK_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    []
  );
  const dustMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 } },
        vertexShader: DUST_VERTEX,
        fragmentShader: DUST_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    []
  );
  const atmoMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: ATMO_VERTEX,
        fragmentShader: ATMO_FRAGMENT,
        transparent: true,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    []
  );

  const panelTexture = useMemo(createPanelTexture, []);
  const panelTexture2 = useMemo(createSideConsoleTexture, []);
  const navTexture = useMemo(createNavTexture, []);
  const overheadTexture = useMemo(createOverheadTexture, []);
  const glassTexture = useMemo(createGlassTexture, []);
  const coreGlowTexture = useMemo(
    () => createGlowTexture("rgba(175,205,255,0.6)"),
    []
  );
  // shared screen materials so refresh flicker can be animated per frame
  const screenMaterials = useMemo(
    () =>
      [panelTexture, panelTexture2, navTexture, overheadTexture].map(
        (map) => new THREE.MeshBasicMaterial({ map, toneMapped: false })
      ),
    [panelTexture, panelTexture2, navTexture, overheadTexture]
  );
  const frameMaterial = useMemo(() => {
    const { map, roughnessMap } = createFrameMaps();
    return new THREE.MeshStandardMaterial({
      map,
      roughnessMap,
      roughness: 1,
      metalness: 0.55,
      envMapIntensity: 0.22,
    });
  }, []);

  const planets = useMemo(
    () =>
      PLANET_PALETTES.map((palette, i) => ({
        z: -(24 + i * 20 + Math.random() * 8),
        x: (i % 2 === 0 ? 1 : -1) * (4.5 + Math.random() * 6),
        y: -0.5 + Math.random() * 3.5,
        radius: 0.9 + Math.random() * 2.2,
        spin: 0.02 + Math.random() * 0.1,
        seed: Math.random() * 10,
        bandMix: Math.random(),
        hasRing: Math.random() > 0.55,
        ringTilt: 1.2 + Math.random() * 0.5,
        palette,
      })),
    []
  );

  const planetMaterials = useMemo(
    () =>
      planets.map(
        (planet) =>
          new THREE.ShaderMaterial({
            uniforms: {
              uColorA: { value: new THREE.Color(planet.palette[0]) },
              uColorB: { value: new THREE.Color(planet.palette[1]) },
              uSeed: { value: planet.seed },
              uBandMix: { value: planet.bandMix },
              uLightDir: { value: SUN_DIR },
            },
            vertexShader: PLANET_VERTEX,
            fragmentShader: PLANET_FRAGMENT,
          })
      ),
    [planets]
  );

  useFrame(({ camera, pointer, clock }, delta) => {
    smoothed.current += (progressRef.current - smoothed.current) * 0.08;
    const p = smoothed.current;
    const t = clock.elapsedTime;

    // scroll velocity -> extra warp
    const dv = Math.abs(p - lastP.current);
    lastP.current = p;
    const boostTarget = Math.min(7, dv * 700);
    boost.current += (boostTarget - boost.current) * 0.08;

    // always cruising fast; scrolling adds distance and stretch
    const travel = p * TRAVEL_DIST + t * 6.5;
    starMaterial.uniforms.uTravel.value = travel;
    streakMaterial.uniforms.uTravel.value = travel;
    streakMaterial.uniforms.uStretch.value = 2.8 + boost.current * 1.3;

    if (world.current) world.current.position.z = p * TRAVEL_DIST;
    planets.forEach((planet, i) => {
      const mesh = planetRefs.current[i];
      if (mesh) mesh.rotation.y += delta * planet.spin;
    });

    // look around + cruise sway + warp vibration
    const shake = 0.0015 + boost.current * 0.0035;
    camera.rotation.y = MathUtils.damp(
      camera.rotation.y,
      -pointer.x * 0.14 + Math.sin(t * 0.26) * 0.01,
      3,
      delta
    );
    camera.rotation.x = MathUtils.damp(
      camera.rotation.x,
      pointer.y * 0.09 + Math.sin(t * 0.34) * 0.006,
      3,
      delta
    );
    camera.position.x = Math.sin(t * 47) * shake;
    camera.position.y = Math.cos(t * 53) * shake;

    const cam = camera as THREE.PerspectiveCamera;
    cam.fov = 66 + boost.current * 1.1;
    cam.updateProjectionMatrix();

    // cabin dust drift + screen refresh flicker
    dustMaterial.uniforms.uTime.value = t;
    screenMaterials.forEach((m, i) => {
      const f =
        0.93 + 0.05 * Math.sin(t * (22 + i * 3.7) + i * 9) + 0.02 * Math.sin(t * 173 + i * 13);
      m.color.setScalar(f);
    });

    // blinking annunciators
    blinkRefs.current.forEach((light, i) => {
      if (!light) return;
      const m = light.material as MeshStandardMaterial;
      m.emissiveIntensity = Math.sin(t * 2.7 + i * 1.9) > 0.35 ? 2.4 : 0.15;
    });
  });

  return (
    <>
      <ambientLight intensity={0.12} />

      {/* warp starfield */}
      <points geometry={starGeometry} frustumCulled={false}>
        <primitive object={starMaterial} attach="material" />
      </points>
      <mesh geometry={streakGeometry} frustumCulled={false}>
        <primitive object={streakMaterial} attach="material" />
      </mesh>

      {/* bright convergence glow at the warp vanishing point */}
      <mesh position={[0, 0, -100]}>
        <planeGeometry args={[46, 46]} />
        <meshBasicMaterial
          map={coreGlowTexture}
          transparent
          opacity={0.32}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </mesh>

      {/* dust motes hanging in the cabin light */}
      <points geometry={dustGeometry} frustumCulled={false}>
        <primitive object={dustMaterial} attach="material" />
      </points>

      {/* planet horizon below: dark limb + glowing atmosphere arc */}
      <mesh position={[0, -84, -60]}>
        <sphereGeometry args={[80, 64, 64]} />
        <meshBasicMaterial color="#04060a" />
      </mesh>
      <mesh position={[0, -84, -60]}>
        <sphereGeometry args={[81.6, 64, 64]} />
        <primitive object={atmoMaterial} attach="material" />
      </mesh>
      {/* cool horizon light spilling into the cabin */}
      <pointLight position={[0, -3, -9]} color="#6fa8ff" intensity={4} distance={26} />

      {/* planets along the route */}
      <group ref={world}>
        {planets.map((planet, i) => (
          <group key={i} position={[planet.x, planet.y, planet.z]}>
            <mesh
              ref={(node) => {
                planetRefs.current[i] = node;
              }}
            >
              <sphereGeometry args={[planet.radius, 48, 48]} />
              <primitive object={planetMaterials[i]} attach="material" />
            </mesh>
            {planet.hasRing && (
              <mesh rotation={[planet.ringTilt, 0.2, 0]}>
                <ringGeometry args={[planet.radius * 1.4, planet.radius * 2.1, 48]} />
                <meshBasicMaterial
                  color={planet.palette[0]}
                  transparent
                  opacity={0.3}
                  side={THREE.DoubleSide}
                  depthWrite={false}
                />
              </mesh>
            )}
          </group>
        ))}
      </group>

      {/* ====================== cockpit (silhouette frame) ====================== */}

      {/* dashboard deck */}
      <mesh position={[0, -1.15, -1.7]} rotation={[0.12, 0, 0]}>
        <boxGeometry args={[5.6, 0.6, 1.5]} />
        <primitive object={frameMaterial} attach="material" />
      </mesh>

      {/* main instrument strip across the deck */}
      <mesh position={[0, -0.9, -1.5]} rotation={[-0.6, 0, 0]}>
        <planeGeometry args={[3.7, 0.75]} />
        <primitive object={screenMaterials[0]} attach="material" />
      </mesh>

      {/* angled side consoles */}
      <mesh position={[-1.62, -0.72, -1.3]} rotation={[-0.5, 0.52, 0.14]}>
        <planeGeometry args={[1.35, 0.62]} />
        <primitive object={screenMaterials[1]} attach="material" />
      </mesh>
      <mesh position={[1.62, -0.72, -1.3]} rotation={[-0.5, -0.52, -0.14]}>
        <planeGeometry args={[1.35, 0.62]} />
        <primitive object={screenMaterials[1]} attach="material" />
      </mesh>

      {/* center pedestal with nav map */}
      <mesh position={[0, -0.66, -1.42]} rotation={[-0.28, 0, 0]}>
        <boxGeometry args={[0.84, 0.56, 0.22]} />
        <primitive object={frameMaterial} attach="material" />
      </mesh>
      <mesh position={[0, -0.64, -1.3]} rotation={[-0.28, 0, 0]}>
        <planeGeometry args={[0.68, 0.42]} />
        <primitive object={screenMaterials[2]} attach="material" />
      </mesh>

      {/* A-pillars slanting inward — trapezoid canopy sides */}
      <mesh position={[-2.25, 0.4, -1.8]} rotation={[0, 0.45, 0.42]}>
        <boxGeometry args={[0.55, 3.4, 0.3]} />
        <primitive object={frameMaterial} attach="material" />
      </mesh>
      <mesh position={[2.25, 0.4, -1.8]} rotation={[0, -0.45, -0.42]}>
        <boxGeometry args={[0.55, 3.4, 0.3]} />
        <primitive object={frameMaterial} attach="material" />
      </mesh>

      {/* upper canopy bar + corner fills complete the trapezoid */}
      <mesh position={[0, 1.85, -1.85]} rotation={[-0.35, 0, 0]}>
        <boxGeometry args={[5.4, 1.0, 0.35]} />
        <primitive object={frameMaterial} attach="material" />
      </mesh>
      <mesh position={[-1.7, 1.5, -1.82]} rotation={[-0.2, 0.15, -0.55]}>
        <boxGeometry args={[1.7, 0.55, 0.28]} />
        <primitive object={frameMaterial} attach="material" />
      </mesh>
      <mesh position={[1.7, 1.5, -1.82]} rotation={[-0.2, -0.15, 0.55]}>
        <boxGeometry args={[1.7, 0.55, 0.28]} />
        <primitive object={frameMaterial} attach="material" />
      </mesh>

      {/* overhead pod with amber readout */}
      <mesh position={[0, 1.42, -1.6]} rotation={[-0.5, 0, 0]}>
        <boxGeometry args={[1.0, 0.5, 0.4]} />
        <primitive object={frameMaterial} attach="material" />
      </mesh>
      <mesh position={[0, 1.33, -1.42]} rotation={[-0.5, 0, 0]}>
        <planeGeometry args={[0.52, 0.28]} />
        <primitive object={screenMaterials[3]} attach="material" />
      </mesh>
      {/* blinking annunciators beside the pod */}
      {Array.from({ length: 4 }, (_, i) => (
        <mesh
          key={i}
          ref={(node) => {
            blinkRefs.current[i] = node;
          }}
          position={[(i < 2 ? -1 : 1) * (0.68 + (i % 2) * 0.14), 1.36, -1.5]}
          rotation={[-0.5, 0, 0]}
        >
          <sphereGeometry args={[0.02, 12, 12]} />
          <meshStandardMaterial
            color={i % 2 === 0 ? "#22d3ee" : "#f59e0b"}
            emissive={i % 2 === 0 ? "#22d3ee" : "#f59e0b"}
            emissiveIntensity={0.15}
            toneMapped={false}
          />
        </mesh>
      ))}

      {/* side walls + floor closing the cabin */}
      <mesh position={[-2.85, 0, -0.8]} rotation={[0, 0.35, 0]}>
        <boxGeometry args={[0.5, 3.8, 3.0]} />
        <primitive object={frameMaterial} attach="material" />
      </mesh>
      <mesh position={[2.85, 0, -0.8]} rotation={[0, -0.35, 0]}>
        <boxGeometry args={[0.5, 3.8, 3.0]} />
        <primitive object={frameMaterial} attach="material" />
      </mesh>
      <mesh position={[0, -1.8, -0.7]}>
        <boxGeometry args={[5.8, 0.25, 3.4]} />
        <primitive object={frameMaterial} attach="material" />
      </mesh>
      <mesh position={[0, 2.15, -0.4]}>
        <boxGeometry args={[4.6, 0.3, 2.4]} />
        <primitive object={frameMaterial} attach="material" />
      </mesh>

      {/* canopy glass: faint tint + smudges that catch the light */}
      <mesh position={[0, 0.4, -2.12]}>
        <planeGeometry args={[4.2, 2.9]} />
        <meshBasicMaterial color="#88ccff" transparent opacity={0.025} depthWrite={false} />
      </mesh>
      <mesh position={[0, 0.4, -2.11]}>
        <planeGeometry args={[4.2, 2.9]} />
        <meshBasicMaterial
          map={glassTexture}
          transparent
          opacity={0.5}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </mesh>

      {/* cabin glow */}
      <pointLight position={[0, -0.5, -1.1]} color="#f59e0b" intensity={0.9} distance={2.6} />
      <pointLight position={[0, -0.4, -1.0]} color="#22d3ee" intensity={0.7} distance={2.2} />

      {/* dim reflections on the frame */}
      <Environment preset="city" />
    </>
  );
}

export default function CockpitSection() {
  const sectionRef = useRef<HTMLElement>(null);
  const stageRefs = useRef<(HTMLDivElement | null)[]>([]);
  const progressRef = useRef(0);

  useEffect(() => {
    const onScroll = () => {
      const el = sectionRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const total = rect.height - window.innerHeight;
      const p = Math.min(1, Math.max(0, -rect.top / total));
      progressRef.current = p;

      STAGES.forEach((stage, i) => {
        const node = stageRefs.current[i];
        if (!node) return;
        const t = Math.min(1, Math.max(0, 1 - Math.abs(p - stage.center) / 0.18));
        node.style.opacity = String(t);
        node.style.transform = `translateY(${(1 - t) * 20}px)`;
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return (
    <section ref={sectionRef} className="relative h-[500vh] bg-[#050507]">
      <div className="sticky top-0 h-screen w-full overflow-hidden">
        <Canvas
          camera={{ position: [0, 0, 0], fov: 66 }}
          dpr={[1, 2]}
          gl={{ antialias: true, alpha: true }}
          style={{ background: "transparent" }}
        >
          <TravelScene progressRef={progressRef} />
          <EffectComposer>
            <Bloom
              mipmapBlur
              intensity={1.05}
              luminanceThreshold={0.4}
              luminanceSmoothing={0.25}
            />
            <ChromaticAberration offset={[0.0006, 0.0006]} />
            <Noise opacity={0.055} />
            <Vignette offset={0.22} darkness={0.75} />
            <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
          </EffectComposer>
        </Canvas>

        {/* persistent flight readout */}
        <div className="pointer-events-none absolute top-8 left-8 font-mono text-[11px] tracking-widest text-cyan-300/70 uppercase">
          <p>En route · Sector 7G · Warp 2.4c</p>
          <p className="mt-1 text-zinc-500">Move your cursor to look around</p>
        </div>

        {/* stage captions */}
        {STAGES.map((stage, i) => (
          <div
            key={stage.title}
            ref={(node) => {
              stageRefs.current[i] = node;
            }}
            className="pointer-events-none absolute inset-x-0 top-[26%] px-6 opacity-0"
          >
            <div className="mx-auto w-full max-w-6xl">
              <div className="max-w-sm">
                <p className="text-xs tracking-[0.3em] text-cyan-300/80 uppercase">
                  Deep space
                </p>
                <h2 className="mt-4 text-3xl font-medium tracking-tight text-zinc-50 sm:text-5xl">
                  {stage.title}
                </h2>
                <p className="mt-5 text-base leading-7 text-zinc-400">
                  {stage.body}
                </p>
              </div>
            </div>
          </div>
        ))}

        {/* scroll hint */}
        <div className="pointer-events-none absolute inset-x-0 bottom-8 flex justify-center">
          <p className="text-xs tracking-widest text-zinc-600 uppercase">
            Keep scrolling
          </p>
        </div>
      </div>
    </section>
  );
}
