"use client";

import { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Environment, Stars } from "@react-three/drei";
import * as THREE from "three";
import type { Group, Mesh, MeshBasicMaterial, PointLight } from "three";

const BOOSTER_TOP = 2.6;

/**
 * One continuous scroll journey:
 *   climb the firing rocket -> engine cutoff -> fairing separation -> capsule away.
 */
const STAGES = [
  {
    title: "Raw power, up close",
    body: "Start at the engine bay — five bells of controlled fire, soot-stained from the last static fire.",
    center: 0.06,
  },
  {
    title: "Built for the journey",
    body: "Climb the hull. Welded panels, folded landing legs, and a raceway of cabling built to survive max-Q.",
    center: 0.24,
  },
  {
    title: "Engine cutoff",
    body: "The burn ends. Five bells go dark and the stack coasts silent above the atmosphere.",
    center: 0.44,
  },
  {
    title: "Fairing separation",
    body: "Pyro bolts fire. The nose splits open and the fairing halves peel away.",
    center: 0.58,
  },
  {
    title: "Capsule away",
    body: "Free of the booster, the capsule lights its thrusters, spreads its solar wings, and sails on alone.",
    center: 0.85,
  },
];

function smooth01(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/* ------------------------------ exhaust shader ------------------------------ */

const FLAME_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    float ax = 1.0 - uv.y; // 0 at nozzle exit, 1 at plume tail
    vec3 pos = position;

    float sway = 0.06 * ax * ax;
    pos.x += sin(uTime * 3.1 + ax * 7.0 + uSeed) * sway;
    pos.z += cos(uTime * 2.6 + ax * 5.0 + uSeed) * sway;
    pos.xz *= 1.0 + 0.08 * sin(uTime * 22.0 - ax * 9.0 + uSeed) * ax;

    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(pos, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FLAME_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  uniform float uIntensity;
  varying vec2 vUv;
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
    for (int i = 0; i < 3; i++) {
      v += a * noise(p);
      p *= 2.1;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    float axial = 1.0 - vUv.y;

    float angle = vUv.x * 6.28318;
    vec3 np = vec3(
      cos(angle) * 1.5,
      sin(angle) * 1.5,
      axial * 3.5 - uTime * 2.6 + uSeed * 11.0
    );
    float n = fbm(np);

    float falloff = pow(1.0 - axial, 1.6);
    float diamonds = pow(max(sin(axial * 24.0 + 1.2), 0.0), 4.0) * exp(-axial * 4.0);

    vec3 V = normalize(cameraPosition - vWorldPos);
    float edge = pow(abs(dot(normalize(vNormalW), V)), 1.4);

    float alpha = (falloff * (0.45 + 0.55 * n) + diamonds * 0.6) * edge * uIntensity;
    alpha *= 0.85 + 0.15 * sin(uTime * 47.0 + uSeed * 20.0);

    vec3 col = mix(vec3(0.78, 0.87, 1.0), vec3(1.0, 0.85, 0.5), smoothstep(0.02, 0.3, axial));
    col = mix(col, vec3(1.0, 0.4, 0.1), smoothstep(0.25, 0.75, axial));
    col += diamonds * vec3(1.0, 0.95, 0.85) * 0.8;

    gl_FragColor = vec4(col * (1.1 + 0.4 * n), alpha);
  }
`;

function createFlameMaterial(seed: number, intensity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: seed },
      uIntensity: { value: intensity },
    },
    vertexShader: FLAME_VERTEX,
    fragmentShader: FLAME_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/* ------------------------------- smoke shader ------------------------------- */

const SMOKE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SMOKE_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  uniform float uOpacity;
  uniform float uGlow;
  varying vec2 vUv;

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
    vec2 p = vUv - 0.5;
    float d = length(p) * 2.0;

    // two octaves of drifting noise give the cloud its wispy interior
    float n1 = fbm(vec3(vUv * 3.0 + uSeed, uTime * 0.25 + uSeed));
    float n2 = fbm(vec3(vUv * 6.0 - uSeed, uTime * 0.4));
    float density = n1 * 0.7 + n2 * 0.3;

    // very soft, noise-eroded edge — this is the "blur"
    float mask = smoothstep(1.0, 0.15, d + density * 0.55);
    float alpha = mask * (0.3 + 0.7 * density) * uOpacity;

    // cool gray smoke, warmed while the pyro flash is lit
    vec3 col = mix(vec3(0.72, 0.74, 0.78), vec3(1.0, 0.92, 0.82), uGlow);
    col *= 0.85 + density * 0.35;

    gl_FragColor = vec4(col, alpha);
  }
`;

function createSmokeMaterial(seed: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: seed },
      uOpacity: { value: 0 },
      uGlow: { value: 0 },
    },
    vertexShader: SMOKE_VERTEX,
    fragmentShader: SMOKE_FRAGMENT,
    transparent: true,
    depthWrite: false,
  });
}

/* --------------------------- glowing bell interior --------------------------- */

const BELL_GLOW_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BELL_GLOW_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uHeat;
  varying vec2 vUv;

  void main() {
    float heat = pow(1.0 - vUv.y, 2.4) * (1.25 + 0.25 * sin(uTime * 30.0)) * uHeat;
    vec3 col = vec3(0.06, 0.055, 0.06) + vec3(1.0, 0.42, 0.13) * heat;
    gl_FragColor = vec4(col, 1.0);
  }
`;

/* ------------------------- procedural hull textures ------------------------- */

function createHullMaps(): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const W = 2048;
  const H = 4096;

  const color = document.createElement("canvas");
  color.width = W;
  color.height = H;
  const c = color.getContext("2d")!;

  const bump = document.createElement("canvas");
  bump.width = W / 2;
  bump.height = H / 2;
  const b = bump.getContext("2d")!;

  const rough = document.createElement("canvas");
  rough.width = W / 2;
  rough.height = H / 2;
  const r = rough.getContext("2d")!;

  // base paint
  const base = c.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, "#f0f0f2");
  base.addColorStop(1, "#dadade");
  c.fillStyle = base;
  c.fillRect(0, 0, W, H);

  b.fillStyle = "#808080";
  b.fillRect(0, 0, bump.width, bump.height);

  r.fillStyle = "#787878";
  r.fillRect(0, 0, rough.width, rough.height);

  // per-panel tonal variation
  const panelW = W / 16;
  for (let px = 0; px < 16; px++) {
    for (let py = 0; py < 24; py++) {
      const warm = Math.random() > 0.5;
      c.fillStyle = `rgba(${warm ? "120,110,95" : "95,105,120"},${(Math.random() * 0.035).toFixed(3)})`;
      c.fillRect(px * panelW, (py * H) / 24, panelW, H / 24);
    }
  }

  // paint grain + scuffs
  for (let i = 0; i < 7000; i++) {
    const shade = Math.random() > 0.5 ? "0,0,0" : "255,255,255";
    c.fillStyle = `rgba(${shade},${(Math.random() * 0.04).toFixed(3)})`;
    c.fillRect(Math.random() * W, Math.random() * H, 2 + Math.random() * 3, 2 + Math.random() * 3);
  }
  for (let i = 0; i < 140; i++) {
    c.strokeStyle = `rgba(70,70,74,${(0.03 + Math.random() * 0.05).toFixed(3)})`;
    c.lineWidth = 1 + Math.random() * 2;
    const x = Math.random() * W;
    const y = Math.random() * H;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + (Math.random() - 0.5) * 90, y + Math.random() * 40);
    c.stroke();
  }

  // vertical panel seams with rivet lines
  for (let x = 0; x <= W; x += panelW) {
    c.strokeStyle = "rgba(0,0,0,0.07)";
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x, 0);
    c.lineTo(x, H);
    c.stroke();

    const bx = x / 2;
    b.strokeStyle = "#5a5a5a";
    b.lineWidth = 2;
    b.beginPath();
    b.moveTo(bx, 0);
    b.lineTo(bx, bump.height);
    b.stroke();

    for (let y = 30; y < H; y += 72) {
      c.fillStyle = "rgba(0,0,0,0.1)";
      c.beginPath();
      c.arc(x + 14, y, 3, 0, Math.PI * 2);
      c.fill();
      b.fillStyle = "#c8c8c8";
      b.beginPath();
      b.arc(bx + 7, y / 2, 2, 0, Math.PI * 2);
      b.fill();
    }
  }

  // horizontal weld lines with faint drip stains
  for (const f of [0.18, 0.32, 0.46, 0.58, 0.7, 0.82]) {
    const y = H * f;
    c.strokeStyle = "rgba(0,0,0,0.1)";
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(W, y);
    c.stroke();

    b.strokeStyle = "#d8d8d8";
    b.lineWidth = 3;
    b.beginPath();
    b.moveTo(0, y / 2);
    b.lineTo(bump.width, y / 2);
    b.stroke();

    for (let i = 0; i < 26; i++) {
      const x = Math.random() * W;
      const len = 25 + Math.random() * 110;
      const drip = c.createLinearGradient(0, y, 0, y + len);
      drip.addColorStop(0, `rgba(88,84,78,${(0.05 + Math.random() * 0.08).toFixed(3)})`);
      drip.addColorStop(1, "rgba(88,84,78,0)");
      c.fillStyle = drip;
      c.fillRect(x, y, 2 + Math.random() * 4, len);
    }
  }

  // interstage band at the very top of the barrel (v = 1 -> canvas top, flipY)
  c.fillStyle = "#1a1a1e";
  c.fillRect(0, 0, W, H * 0.05);
  r.fillStyle = "#909090";
  r.fillRect(0, 0, rough.width, (H / 2) * 0.05);

  // access hatch with bolt circle
  c.strokeStyle = "rgba(0,0,0,0.16)";
  c.lineWidth = 4;
  c.beginPath();
  c.arc(W * 0.72, H * 0.62, 70, 0, Math.PI * 2);
  c.stroke();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    c.fillStyle = "rgba(0,0,0,0.18)";
    c.beginPath();
    c.arc(W * 0.72 + Math.cos(a) * 58, H * 0.62 + Math.sin(a) * 58, 4, 0, Math.PI * 2);
    c.fill();
  }
  b.strokeStyle = "#4a4a4a";
  b.lineWidth = 3;
  b.beginPath();
  b.arc(bump.width * 0.72, bump.height * 0.62, 35, 0, Math.PI * 2);
  b.stroke();

  // vertical lettering
  c.save();
  c.translate(W * 0.5, H * 0.42);
  c.rotate(Math.PI / 2);
  c.fillStyle = "#1e293b";
  c.font = "bold 190px Arial, sans-serif";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.letterSpacing = "34px";
  c.fillText("SCILAB", 0, 0);
  c.restore();

  r.save();
  r.translate(rough.width * 0.5, rough.height * 0.42);
  r.rotate(Math.PI / 2);
  r.fillStyle = "#5c5c5c";
  r.font = "bold 95px Arial, sans-serif";
  r.textAlign = "center";
  r.textBaseline = "middle";
  r.fillText("SCILAB", 0, 0);
  r.restore();

  // launch soot at the base
  const soot = c.createLinearGradient(0, H, 0, H * 0.74);
  soot.addColorStop(0, "rgba(14,13,13,0.65)");
  soot.addColorStop(0.55, "rgba(20,18,18,0.3)");
  soot.addColorStop(1, "rgba(20,18,18,0)");
  c.fillStyle = soot;
  c.fillRect(0, H * 0.74, W, H * 0.26);

  const sootR = r.createLinearGradient(0, rough.height, 0, rough.height * 0.74);
  sootR.addColorStop(0, "rgba(200,200,200,0.85)");
  sootR.addColorStop(1, "rgba(200,200,200,0)");
  r.fillStyle = sootR;
  r.fillRect(0, rough.height * 0.74, rough.width, rough.height * 0.26);

  for (let i = 0; i < 110; i++) {
    const x = Math.random() * W;
    const len = 90 + Math.random() * 320;
    const streak = c.createLinearGradient(0, H, 0, H - len);
    streak.addColorStop(0, `rgba(12,11,11,${(0.12 + Math.random() * 0.22).toFixed(3)})`);
    streak.addColorStop(1, "rgba(12,11,11,0)");
    c.fillStyle = streak;
    c.fillRect(x, H - len, 3 + Math.random() * 10, len);
  }

  const map = new THREE.CanvasTexture(color);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 16;

  const bumpMap = new THREE.CanvasTexture(bump);
  bumpMap.anisotropy = 8;

  const roughnessMap = new THREE.CanvasTexture(rough);
  roughnessMap.anisotropy = 8;

  return { map, roughnessMap, bumpMap };
}

/** Painted fairing skin: white panels, seams, and livery near the tip. */
function createFairingTexture(): THREE.CanvasTexture {
  const S = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = S;
  canvas.height = S;
  const c = canvas.getContext("2d")!;

  const base = c.createLinearGradient(0, 0, 0, S);
  base.addColorStop(0, "#f2f2f4");
  base.addColorStop(1, "#e0e0e4");
  c.fillStyle = base;
  c.fillRect(0, 0, S, S);

  for (let i = 0; i < 2600; i++) {
    const shade = Math.random() > 0.5 ? "0,0,0" : "255,255,255";
    c.fillStyle = `rgba(${shade},${(Math.random() * 0.035).toFixed(3)})`;
    c.fillRect(Math.random() * S, Math.random() * S, 2, 2);
  }

  c.strokeStyle = "rgba(0,0,0,0.06)";
  c.lineWidth = 2;
  for (let x = 0; x <= S; x += 128) {
    c.beginPath();
    c.moveTo(x, 0);
    c.lineTo(x, S);
    c.stroke();
  }
  c.strokeStyle = "rgba(0,0,0,0.08)";
  c.beginPath();
  c.moveTo(0, S * 0.82);
  c.lineTo(S, S * 0.82);
  c.stroke();

  // livery: chevron + wordmark on the bulge (texture top = fairing tip, flipY)
  c.fillStyle = "#0891b2";
  c.beginPath();
  c.moveTo(S * 0.42, S * 0.2);
  c.lineTo(S * 0.5, S * 0.15);
  c.lineTo(S * 0.58, S * 0.2);
  c.lineTo(S * 0.58, S * 0.245);
  c.lineTo(S * 0.5, S * 0.195);
  c.lineTo(S * 0.42, S * 0.245);
  c.closePath();
  c.fill();

  c.fillStyle = "#1e293b";
  c.font = "bold 110px Arial, sans-serif";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText("SCILAB", S * 0.5, S * 0.38);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Capsule skin: paneling, rivets, hatch, scorch above the shield, decals. */
function createCapsuleMaps(): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const S = 1024;
  const color = document.createElement("canvas");
  color.width = S;
  color.height = S;
  const c = color.getContext("2d")!;

  const half = S / 2;
  const rough = document.createElement("canvas");
  rough.width = half;
  rough.height = half;
  const r = rough.getContext("2d")!;

  const bump = document.createElement("canvas");
  bump.width = half;
  bump.height = half;
  const b = bump.getContext("2d")!;

  const base = c.createLinearGradient(0, 0, 0, S);
  base.addColorStop(0, "#f3f4f6");
  base.addColorStop(1, "#e1e3e8");
  c.fillStyle = base;
  c.fillRect(0, 0, S, S);

  r.fillStyle = "#6a6a6a";
  r.fillRect(0, 0, half, half);
  b.fillStyle = "#808080";
  b.fillRect(0, 0, half, half);

  // grain
  for (let i = 0; i < 3200; i++) {
    const shade = Math.random() > 0.5 ? "0,0,0" : "255,255,255";
    c.fillStyle = `rgba(${shade},${(Math.random() * 0.035).toFixed(3)})`;
    c.fillRect(Math.random() * S, Math.random() * S, 2, 2);
  }

  // vertical seams with rivet lines
  for (let x = 0; x <= S; x += S / 12) {
    c.strokeStyle = "rgba(0,0,0,0.06)";
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x, 0);
    c.lineTo(x, S);
    c.stroke();
    b.strokeStyle = "#5c5c5c";
    b.lineWidth = 1.5;
    b.beginPath();
    b.moveTo(x / 2, 0);
    b.lineTo(x / 2, half);
    b.stroke();
    for (let y = 20; y < S; y += 46) {
      c.fillStyle = "rgba(0,0,0,0.09)";
      c.beginPath();
      c.arc(x + 9, y, 2.4, 0, Math.PI * 2);
      c.fill();
      b.fillStyle = "#c4c4c4";
      b.beginPath();
      b.arc(x / 2 + 5, y / 2, 1.6, 0, Math.PI * 2);
      b.fill();
    }
  }

  // horizontal panel joints
  c.strokeStyle = "rgba(0,0,0,0.07)";
  c.lineWidth = 2;
  for (const f of [0.2, 0.42, 0.62]) {
    c.beginPath();
    c.moveTo(0, S * f);
    c.lineTo(S, S * f);
    c.stroke();
    b.strokeStyle = "#d0d0d0";
    b.lineWidth = 2;
    b.beginPath();
    b.moveTo(0, half * f);
    b.lineTo(half, half * f);
    b.stroke();
  }

  // side hatch with bolt ring
  c.strokeStyle = "rgba(0,0,0,0.2)";
  c.lineWidth = 5;
  c.beginPath();
  c.arc(S * 0.28, S * 0.48, 92, 0, Math.PI * 2);
  c.stroke();
  c.fillStyle = "rgba(0,0,0,0.04)";
  c.beginPath();
  c.arc(S * 0.28, S * 0.48, 88, 0, Math.PI * 2);
  c.fill();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    c.fillStyle = "rgba(0,0,0,0.2)";
    c.beginPath();
    c.arc(S * 0.28 + Math.cos(a) * 78, S * 0.48 + Math.sin(a) * 78, 4, 0, Math.PI * 2);
    c.fill();
  }
  b.strokeStyle = "#484848";
  b.lineWidth = 3;
  b.beginPath();
  b.arc(half * 0.28, half * 0.48, 46, 0, Math.PI * 2);
  b.stroke();

  // decals: chevron + wordmark
  c.fillStyle = "#0891b2";
  c.beginPath();
  c.moveTo(S * 0.66, S * 0.38);
  c.lineTo(S * 0.72, S * 0.345);
  c.lineTo(S * 0.78, S * 0.38);
  c.lineTo(S * 0.78, S * 0.41);
  c.lineTo(S * 0.72, S * 0.375);
  c.lineTo(S * 0.66, S * 0.41);
  c.closePath();
  c.fill();
  c.fillStyle = "#16324a";
  c.font = "bold 64px Arial, sans-serif";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText("SCILAB", S * 0.72, S * 0.47);
  r.fillStyle = "#555555";
  r.font = "bold 32px Arial, sans-serif";
  r.textAlign = "center";
  r.textBaseline = "middle";
  r.fillText("SCILAB", half * 0.72, half * 0.47);

  // re-entry scorch above the heat shield (texture bottom = capsule base)
  const scorch = c.createLinearGradient(0, S, 0, S * 0.8);
  scorch.addColorStop(0, "rgba(58,44,34,0.5)");
  scorch.addColorStop(1, "rgba(58,44,34,0)");
  c.fillStyle = scorch;
  c.fillRect(0, S * 0.8, S, S * 0.2);
  for (let i = 0; i < 70; i++) {
    const x = Math.random() * S;
    const len = 30 + Math.random() * 110;
    const streak = c.createLinearGradient(0, S, 0, S - len);
    streak.addColorStop(0, `rgba(40,30,23,${(0.1 + Math.random() * 0.18).toFixed(3)})`);
    streak.addColorStop(1, "rgba(40,30,23,0)");
    c.fillStyle = streak;
    c.fillRect(x, S - len, 2 + Math.random() * 6, len);
  }
  const scorchR = r.createLinearGradient(0, half, 0, half * 0.8);
  scorchR.addColorStop(0, "rgba(190,190,190,0.8)");
  scorchR.addColorStop(1, "rgba(190,190,190,0)");
  r.fillStyle = scorchR;
  r.fillRect(0, half * 0.8, half, half * 0.2);

  const map = new THREE.CanvasTexture(color);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 16;
  const roughnessMap = new THREE.CanvasTexture(rough);
  roughnessMap.anisotropy = 8;
  const bumpMap = new THREE.CanvasTexture(bump);
  bumpMap.anisotropy = 8;
  return { map, roughnessMap, bumpMap };
}

/** Ablative heat shield: concentric tile rings, radial char streaks. */
function createShieldMap(): THREE.CanvasTexture {
  const S = 512;
  const canvas = document.createElement("canvas");
  canvas.width = S;
  canvas.height = S;
  const c = canvas.getContext("2d")!;

  c.fillStyle = "#46372b";
  c.fillRect(0, 0, S, S);

  // concentric tile rings (v runs center -> rim on the lathe)
  c.strokeStyle = "rgba(30,22,16,0.4)";
  c.lineWidth = 3;
  for (let y = 30; y < S; y += 38) {
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(S, y);
    c.stroke();
  }

  // radial char streaks
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * S;
    c.fillStyle = `rgba(28,20,14,${(0.08 + Math.random() * 0.14).toFixed(3)})`;
    c.fillRect(x, 0, 2 + Math.random() * 5, S);
  }

  // mottled ablation patches
  for (let i = 0; i < 900; i++) {
    const light = Math.random() > 0.5;
    c.fillStyle = light
      ? `rgba(96,74,52,${(Math.random() * 0.12).toFixed(3)})`
      : `rgba(26,19,13,${(Math.random() * 0.12).toFixed(3)})`;
    const s = 3 + Math.random() * 10;
    c.fillRect(Math.random() * S, Math.random() * S, s, s);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Photovoltaic cell grid for the capsule's solar wings. */
function createSolarTexture(): THREE.CanvasTexture {
  const S = 256;
  const canvas = document.createElement("canvas");
  canvas.width = S;
  canvas.height = S;
  const c = canvas.getContext("2d")!;

  const base = c.createLinearGradient(0, 0, S, S);
  base.addColorStop(0, "#0d2a54");
  base.addColorStop(1, "#123a72");
  c.fillStyle = base;
  c.fillRect(0, 0, S, S);

  // per-cell tonal variation
  for (let x = 0; x < S; x += 32) {
    for (let y = 0; y < S; y += 32) {
      const bright = Math.random();
      c.fillStyle = `rgba(${bright > 0.7 ? "140,180,240" : "10,20,40"},${(Math.random() * 0.14).toFixed(3)})`;
      c.fillRect(x, y, 32, 32);
    }
  }

  // silver gridlines between cells
  c.strokeStyle = "rgba(170,190,220,0.85)";
  c.lineWidth = 2;
  for (let i = 0; i <= S; i += 32) {
    c.beginPath();
    c.moveTo(i, 0);
    c.lineTo(i, S);
    c.stroke();
    c.beginPath();
    c.moveTo(0, i);
    c.lineTo(S, i);
    c.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/* ------------------------------- geometries ------------------------------- */

/** Booster: boat-tail + barrel, open at the top where the fairing sits. */
function createBoosterGeometry(): THREE.LatheGeometry {
  const points: THREE.Vector2[] = [];
  points.push(new THREE.Vector2(0.52, -3.5));
  points.push(new THREE.Vector2(0.6, -3.15));
  for (let i = 0; i <= 10; i++) {
    points.push(new THREE.Vector2(0.6, -3.0 + (i / 10) * (BOOSTER_TOP + 3.0)));
  }
  points.push(new THREE.Vector2(0.55, BOOSTER_TOP + 0.02));
  return new THREE.LatheGeometry(points, 96);
}

/** One half of the ogive fairing, hinged at its base. */
function createFairingGeometry(): THREE.LatheGeometry {
  const points: THREE.Vector2[] = [new THREE.Vector2(0.6, 0)];
  for (let i = 1; i <= 22; i++) {
    const t = i / 22;
    points.push(
      new THREE.Vector2(0.6 * Math.pow(1 - Math.pow(t, 1.9), 0.62), t * 1.9)
    );
  }
  return new THREE.LatheGeometry(points, 48, 0, Math.PI);
}

/** Parabolic engine bell, flared toward the exit. */
function createBellGeometry(): THREE.LatheGeometry {
  const points: THREE.Vector2[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    points.push(new THREE.Vector2(0.07 + 0.11 * Math.pow(t, 1.7), -0.5 * t));
  }
  return new THREE.LatheGeometry(points, 48);
}

/** Gumdrop capsule wall (origin at its base). */
function createCapsuleBodyGeometry(): THREE.LatheGeometry {
  const points: THREE.Vector2[] = [
    new THREE.Vector2(0.56, 0.02),
    new THREE.Vector2(0.58, 0.1),
    new THREE.Vector2(0.5, 0.45),
    new THREE.Vector2(0.4, 0.78),
    new THREE.Vector2(0.32, 0.98),
    new THREE.Vector2(0.24, 1.12),
    new THREE.Vector2(0.16, 1.2),
    new THREE.Vector2(0.13, 1.24),
    new THREE.Vector2(0.02, 1.26),
  ];
  return new THREE.LatheGeometry(points, 48);
}

/** Shallow curved heat shield under the capsule. */
function createHeatShieldGeometry(): THREE.LatheGeometry {
  const points: THREE.Vector2[] = [
    new THREE.Vector2(0.03, -0.09),
    new THREE.Vector2(0.28, -0.07),
    new THREE.Vector2(0.48, -0.03),
    new THREE.Vector2(0.57, 0.03),
  ];
  return new THREE.LatheGeometry(points, 48);
}

const ENGINE_OFFSETS: [number, number][] = [
  [0, 0],
  [0.32, 0],
  [-0.32, 0],
  [0, 0.32],
  [0, -0.32],
];

/* ------------------------------ fairing half ------------------------------ */

/**
 * One fairing half (the +x side): painted composite shell outside, dark
 * acoustic-lined interior with ring frames and longitudinal stringers.
 */
function FairingHalf({
  geometry,
  map,
}: {
  geometry: THREE.LatheGeometry;
  map: THREE.Texture;
}) {
  return (
    <group>
      <mesh geometry={geometry}>
        <meshPhysicalMaterial
          map={map}
          metalness={0.08}
          roughness={0.35}
          clearcoat={0.4}
          clearcoatRoughness={0.35}
          envMapIntensity={0.9}
        />
      </mesh>
      {/* interior lining */}
      <mesh geometry={geometry} scale={[0.985, 0.99, 0.985]}>
        <meshStandardMaterial
          color="#25272b"
          roughness={0.95}
          metalness={0.2}
          side={THREE.BackSide}
        />
      </mesh>
      {/* ring frames */}
      {[
        { y: 0.23, r: 0.57 },
        { y: 0.72, r: 0.53 },
        { y: 1.18, r: 0.42 },
      ].map(({ y, r }) => (
        <group key={y} position={[0, y, 0]} rotation={[0, Math.PI / 2, 0]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[r, 0.014, 8, 40, Math.PI]} />
            <meshStandardMaterial color="#3a3d42" roughness={0.8} metalness={0.4} />
          </mesh>
        </group>
      ))}
      {/* longitudinal stringers */}
      {[0.5, 1.05, 1.57, 2.09, 2.64].map((phi) => (
        <mesh
          key={phi}
          position={[Math.sin(phi) * 0.545, 0.55, Math.cos(phi) * 0.545]}
          rotation={[0, phi, 0]}
        >
          <boxGeometry args={[0.025, 0.95, 0.02]} />
          <meshStandardMaterial color="#31343a" roughness={0.85} metalness={0.4} />
        </mesh>
      ))}
    </group>
  );
}

/* ------------------------------ solar segment ------------------------------ */

/** One fold-out array segment: dark frame with PV cells on both faces. */
function SolarSegment({ texture }: { texture: THREE.Texture }) {
  return (
    <group position={[0.23, 0, 0]}>
      <mesh>
        <boxGeometry args={[0.42, 0.014, 0.4]} />
        <meshStandardMaterial color="#33363c" metalness={0.7} roughness={0.4} />
      </mesh>
      <mesh position={[0, 0.009, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.4, 0.38]} />
        <meshPhysicalMaterial
          map={texture}
          metalness={0.35}
          roughness={0.3}
          envMapIntensity={1.3}
        />
      </mesh>
      <mesh position={[0, -0.009, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.4, 0.38]} />
        <meshPhysicalMaterial
          map={texture}
          metalness={0.35}
          roughness={0.3}
          envMapIntensity={1.3}
        />
      </mesh>
    </group>
  );
}

/* --------------------------------- scene --------------------------------- */

function JourneyScene({ progressRef }: { progressRef: React.RefObject<number> }) {
  const rocket = useRef<Group>(null);
  const booster = useRef<Group>(null);
  const capsule = useRef<Group>(null);
  const fairingA = useRef<Group>(null);
  const fairingB = useRef<Group>(null);
  const capPlume = useRef<Mesh>(null);
  const capLight = useRef<PointLight>(null);
  const engineLight = useRef<PointLight>(null);
  const blueLight = useRef<PointLight>(null);
  const puffs = useRef<(Mesh | null)[]>([]);
  const boomLight = useRef<PointLight>(null);
  const flashRing = useRef<Mesh>(null);
  const vaporRefs = useRef<(Mesh | null)[]>([]);
  const debrisRefs = useRef<(Mesh | null)[]>([]);
  const wingRoots = useRef<(Group | null)[]>([]);
  const wingHinges2 = useRef<(Group | null)[]>([]);
  const wingHinges3 = useRef<(Group | null)[]>([]);
  const smoothed = useRef(0);

  const { map, roughnessMap, bumpMap } = useMemo(createHullMaps, []);
  const boosterGeometry = useMemo(createBoosterGeometry, []);
  const fairingGeometry = useMemo(createFairingGeometry, []);
  const bellGeometry = useMemo(createBellGeometry, []);
  const capsuleBodyGeometry = useMemo(createCapsuleBodyGeometry, []);
  const heatShieldGeometry = useMemo(createHeatShieldGeometry, []);
  const fairingTexture = useMemo(createFairingTexture, []);
  const capsuleMaps = useMemo(createCapsuleMaps, []);
  const shieldMap = useMemo(createShieldMap, []);
  const solarTexture = useMemo(createSolarTexture, []);

  const coreMaterials = useMemo(
    () => ENGINE_OFFSETS.map((_, i) => createFlameMaterial(i * 3.7, 1.0)),
    []
  );
  const plumeMaterial = useMemo(() => createFlameMaterial(23.1, 0.4), []);
  const bellGlowMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uHeat: { value: 1 } },
        vertexShader: BELL_GLOW_VERTEX,
        fragmentShader: BELL_GLOW_FRAGMENT,
        side: THREE.BackSide,
      }),
    []
  );
  const puffMaterials = useMemo(
    () => Array.from({ length: 8 }, (_, i) => createSmokeMaterial(i * 2.3 + 40)),
    []
  );
  const vaporMaterials = useMemo(
    () => Array.from({ length: 12 }, (_, i) => createSmokeMaterial(i * 1.7)),
    []
  );
  const flashMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#fff4e0",
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    []
  );
  const debrisMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#ffb066",
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    []
  );
  // pyro fragments: ring of directions with jittered speed, size, and tumble
  const debris = useMemo(
    () =>
      Array.from({ length: 22 }, (_, i) => {
        const a = (i / 22) * Math.PI * 2 + Math.random() * 0.35;
        return {
          dir: [Math.cos(a), (Math.random() - 0.3) * 0.5, Math.sin(a)] as const,
          speed: 0.7 + Math.random() * 1.2,
          spin: 2 + Math.random() * 9,
          size: 0.02 + Math.random() * 0.035,
        };
      }),
    []
  );

  useFrame(({ camera, clock }, delta) => {
    smoothed.current += (progressRef.current - smoothed.current) * 0.07;
    const p = smoothed.current;
    const t = clock.elapsedTime;

    if (rocket.current) rocket.current.rotation.y += delta * 0.05;

    // ---- timeline ----
    const climb = smooth01(p / 0.4); // camera rides up the hull
    const meco = smooth01((p - 0.38) / 0.08); // engines fade out
    const closeIn = smooth01((p - 0.42) / 0.13); // camera tightens on the nose
    const fairOpen = smooth01((p - 0.52) / 0.08); // snappy pyro pop
    const fairDrift = smooth01((p - 0.58) / 0.28);
    // separation boom: sharp attack right at the pop, fast decay
    const boomProg = smooth01((p - 0.52) / 0.1);
    const boomEnv =
      smooth01((p - 0.515) / 0.02) * (1 - smooth01((p - 0.545) / 0.075));
    const capT = smooth01((p - 0.62) / 0.3);
    const puffT = Math.min(1, Math.max(0, (p - 0.6) / 0.08));
    const puffFade = Math.sin(puffT * Math.PI);

    // ---- engines ----
    const burn = 1 - meco;
    coreMaterials.forEach((m) => {
      m.uniforms.uTime.value = t;
      m.uniforms.uIntensity.value = burn;
    });
    plumeMaterial.uniforms.uTime.value = t;
    plumeMaterial.uniforms.uIntensity.value = 0.4 * burn;
    bellGlowMaterial.uniforms.uTime.value = t;
    bellGlowMaterial.uniforms.uHeat.value = 1 - meco * 0.85;

    const n =
      Math.sin(t * 27) * 0.5 + Math.sin(t * 13.7) * 0.3 + Math.sin(t * 41.3) * 0.2;
    if (engineLight.current) engineLight.current.intensity = (32 + n * 10) * burn;
    if (blueLight.current) blueLight.current.intensity = 8 * burn;

    // ---- fairing halves hinge open around the base seam, then tumble off ----
    [fairingA.current, fairingB.current].forEach((half, i) => {
      if (!half) return;
      const s = i === 0 ? 1 : -1; // half A bulges +x, half B bulges -x
      half.rotation.z = -s * (fairOpen * 0.75 + fairDrift * 1.05);
      half.rotation.x = s * fairDrift * 0.5;
      half.rotation.y = s * fairDrift * 0.6;
      half.position.set(
        s * (fairOpen * 0.18 + Math.pow(fairDrift, 1.3) * 3.0),
        BOOSTER_TOP - Math.pow(fairDrift, 1.2) * 3.4,
        0
      );
    });

    // ---- capsule departs, booster falls back ----
    if (capsule.current) {
      capsule.current.position.y = BOOSTER_TOP + 0.02 + capT * 3.6;
      capsule.current.rotation.z = capT * (0.04 + Math.sin(t * 0.9) * 0.015);
    }
    if (booster.current) {
      booster.current.position.y = -capT * 2.8;
      booster.current.rotation.z = capT * 0.07;
    }

    // ---- pyro boom at the fairing seam ----
    const pyroFlicker = 0.7 + 0.3 * Math.sin(t * 90);
    if (boomLight.current) boomLight.current.intensity = boomEnv * 90 * pyroFlicker;

    flashMaterial.opacity = boomEnv * 0.9;
    if (flashRing.current) {
      const s = 1 + boomProg * 2.2;
      flashRing.current.scale.set(s, s, s);
    }

    vaporRefs.current.forEach((vapor, i) => {
      const m = vaporMaterials[i];
      m.uniforms.uTime.value = t;
      m.uniforms.uOpacity.value = Math.sin(boomProg * Math.PI) * 0.75;
      m.uniforms.uGlow.value = boomEnv;
      if (!vapor) return;
      const a = (i / vaporRefs.current.length) * Math.PI * 2;
      const rr = 0.62 + boomProg * 1.7;
      vapor.position.set(
        Math.cos(a) * rr,
        Math.sin(i * 7.3) * 0.3 * boomProg + boomProg * 0.15,
        Math.sin(a) * rr
      );
      const s = 0.4 + boomProg * 1.15 + (i % 3) * 0.12;
      vapor.scale.set(s, s, s);
      vapor.lookAt(camera.position); // billboard toward the camera
    });

    debrisMaterial.opacity = Math.sin(boomProg * Math.PI);
    debris.forEach((d, i) => {
      const frag = debrisRefs.current[i];
      if (!frag) return;
      const dist = 0.62 + boomProg * 3.2 * d.speed;
      frag.position.set(
        d.dir[0] * dist,
        d.dir[1] * dist - boomProg * boomProg * 0.6, // slight ballistic droop
        d.dir[2] * dist
      );
      frag.rotation.set(t * d.spin, t * d.spin * 0.7, 0);
    });

    // ---- separation puffs ----
    puffs.current.forEach((puffMesh, i) => {
      const m = puffMaterials[i];
      m.uniforms.uTime.value = t;
      m.uniforms.uOpacity.value = puffFade * 0.7;
      if (!puffMesh) return;
      const a = (i / puffs.current.length) * Math.PI * 2;
      const rr = 0.55 + puffT * 0.9;
      puffMesh.position.set(Math.cos(a) * rr, -0.05 - puffT * 0.35, Math.sin(a) * rr);
      const s = 0.2 + puffT * 0.7;
      puffMesh.scale.set(s, s, s);
      puffMesh.lookAt(camera.position);
    });

    // ---- capsule thruster ----
    const flick = 0.85 + 0.15 * Math.sin(t * 43);
    if (capPlume.current) {
      const m = capPlume.current.material as MeshBasicMaterial;
      m.opacity = capT * 0.5 * flick;
      capPlume.current.scale.set(1, 1 + Math.sin(t * 31) * 0.15, 1);
    }
    if (capLight.current) capLight.current.intensity = capT * 11 * flick;

    // ---- solar wings unfold once the capsule is clear ----
    const deploy = smooth01((p - 0.8) / 0.16);
    const d1 = smooth01(deploy / 0.45); // root swings out from the hull
    const d2 = smooth01((deploy - 0.3) / 0.45); // second segment unfolds
    const d3 = smooth01((deploy - 0.6) / 0.4); // outer segment unfolds
    wingRoots.current.forEach((g) => {
      if (g) g.rotation.z = (1 - d1) * 1.35;
    });
    wingHinges2.current.forEach((g) => {
      if (g) g.rotation.z = (1 - d2) * Math.PI;
    });
    wingHinges3.current.forEach((g) => {
      if (g) g.rotation.z = (1 - d3) * Math.PI;
    });

    // ---- camera: one continuous move through all phases ----
    const angle = -0.35 + smooth01(p) * 1.7;
    let lookY = lerp(-3.4 + climb * 6.8, 2.9, closeIn);
    lookY += capT * 3.4;
    const height = lookY + lerp(-0.4, 0.25, smooth01(p));
    const distance = lerp(4.8 + climb * 3.6, 4.6, closeIn) + capT * 1.5;

    camera.position.set(
      Math.sin(angle) * distance,
      height,
      Math.cos(angle) * distance
    );
    camera.lookAt(0, lookY, 0);

    // concussion shake while the pyro fires
    const shake = boomEnv * 0.07;
    if (shake > 0.001) {
      camera.position.x += Math.sin(t * 71) * shake;
      camera.position.y += Math.cos(t * 83) * shake * 0.8;
      camera.rotation.z += Math.sin(t * 97) * boomEnv * 0.015;
    }
  });

  return (
    <group ref={rocket}>
      {/* ============================ booster ============================ */}
      <group ref={booster}>
        <mesh geometry={boosterGeometry}>
          <meshPhysicalMaterial
            map={map}
            roughnessMap={roughnessMap}
            roughness={1}
            bumpMap={bumpMap}
            bumpScale={0.015}
            metalness={0.06}
            clearcoat={0.35}
            clearcoatRoughness={0.4}
            envMapIntensity={0.85}
          />
        </mesh>

        {/* open interstage: rim + bulkhead, revealed after separation */}
        <mesh position={[0, BOOSTER_TOP - 0.1, 0]}>
          <cylinderGeometry args={[0.61, 0.61, 0.26, 48, 1, true]} />
          <meshStandardMaterial
            color="#1a1a1e"
            metalness={0.6}
            roughness={0.5}
            side={THREE.DoubleSide}
          />
        </mesh>
        <mesh position={[0, BOOSTER_TOP - 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.6, 48]} />
          <meshStandardMaterial color="#0e0e10" metalness={0.5} roughness={0.6} />
        </mesh>
        <mesh position={[0, BOOSTER_TOP - 0.04, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.42, 0.03, 10, 40]} />
          <meshStandardMaterial color="#26262a" metalness={0.7} roughness={0.4} />
        </mesh>

        {/* cable raceway + clamps */}
        <mesh position={[0, -0.3, 0.6]}>
          <boxGeometry args={[0.1, 5.4, 0.07]} />
          <meshStandardMaterial color="#3f3f46" metalness={0.4} roughness={0.5} />
        </mesh>
        {[-2.4, -1.2, 0, 1.2, 2.4].map((y) => (
          <mesh key={y} position={[0, y - 0.3, 0.61]}>
            <boxGeometry args={[0.14, 0.06, 0.08]} />
            <meshStandardMaterial color="#26262a" metalness={0.6} roughness={0.45} />
          </mesh>
        ))}

        {/* grid fins */}
        {[0, 1, 2, 3].map((i) => {
          const a = (i * Math.PI) / 2 + Math.PI / 4;
          return (
            <group key={i} position={[Math.cos(a) * 0.86, 2.2, Math.sin(a) * 0.86]}>
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[0.29, 0.022, 10, 32]} />
                <meshStandardMaterial color="#4a4238" metalness={0.85} roughness={0.45} />
              </mesh>
              {[0, 1, 2, 3].map((j) => (
                <mesh key={j} rotation={[0, (j * Math.PI) / 4, 0]}>
                  <boxGeometry args={[0.56, 0.035, 0.018]} />
                  <meshStandardMaterial color="#544c40" metalness={0.85} roughness={0.5} />
                </mesh>
              ))}
              <mesh position={[-Math.cos(a) * 0.28, 0, -Math.sin(a) * 0.28]}>
                <boxGeometry args={[0.16, 0.1, 0.16]} />
                <meshStandardMaterial color="#2f2f33" metalness={0.7} roughness={0.5} />
              </mesh>
            </group>
          );
        })}

        {/* folded landing legs */}
        {[0, 1, 2, 3].map((i) => {
          const a = (i * Math.PI) / 2;
          return (
            <group
              key={i}
              position={[Math.cos(a) * 0.63, -2.05, Math.sin(a) * 0.63]}
              rotation={[0, -a + Math.PI / 2, 0.06]}
            >
              <mesh>
                <boxGeometry args={[0.24, 2.3, 0.07]} />
                <meshStandardMaterial color="#26262a" metalness={0.75} roughness={0.4} />
              </mesh>
              <mesh position={[0, -1.2, 0.01]} rotation={[0.18, 0, 0]}>
                <boxGeometry args={[0.28, 0.32, 0.09]} />
                <meshStandardMaterial color="#1f1f23" metalness={0.75} roughness={0.4} />
              </mesh>
            </group>
          );
        })}

        {/* hold-down lugs */}
        {[0, 1, 2, 3].map((i) => {
          const a = (i * Math.PI) / 2 + Math.PI / 4;
          return (
            <mesh
              key={i}
              position={[Math.cos(a) * 0.55, -3.32, Math.sin(a) * 0.55]}
              rotation={[0, -a, 0]}
            >
              <boxGeometry args={[0.16, 0.18, 0.12]} />
              <meshStandardMaterial color="#26262a" metalness={0.7} roughness={0.45} />
            </mesh>
          );
        })}

        {/* engine mount plate */}
        <mesh position={[0, -3.55, 0]}>
          <cylinderGeometry args={[0.5, 0.46, 0.16, 48]} />
          <meshStandardMaterial color="#1c1c1f" metalness={0.85} roughness={0.45} />
        </mesh>

        {/* engine bells */}
        {ENGINE_OFFSETS.map(([x, z], i) => (
          <group key={i} position={[x, -3.62, z]}>
            <mesh geometry={bellGeometry}>
              <meshStandardMaterial
                color="#3a3a3e"
                metalness={0.95}
                roughness={0.3}
                envMapIntensity={1.2}
              />
            </mesh>
            <mesh geometry={bellGeometry} scale={[0.97, 1, 0.97]}>
              <primitive object={bellGlowMaterial} attach="material" />
            </mesh>
          </group>
        ))}

        {/* exhaust */}
        {ENGINE_OFFSETS.map(([x, z], i) => (
          <mesh key={i} position={[x, -4.95, z]}>
            <cylinderGeometry args={[0.065, 0.2, 1.7, 24, 24, true]} />
            <primitive object={coreMaterials[i]} attach="material" />
          </mesh>
        ))}
        <mesh position={[0, -5.75, 0]}>
          <cylinderGeometry args={[0.32, 0.78, 3.4, 32, 32, true]} />
          <primitive object={plumeMaterial} attach="material" />
        </mesh>
        <pointLight
          ref={engineLight}
          position={[0, -4.2, 0]}
          color="#ff9c50"
          intensity={32}
          distance={10}
        />
        <pointLight
          ref={blueLight}
          position={[0, -4.05, 0]}
          color="#9db8ff"
          intensity={8}
          distance={4}
        />
      </group>

      {/* ========================= fairing halves ========================= */}
      <group ref={fairingA} position={[0, BOOSTER_TOP, 0]}>
        <FairingHalf geometry={fairingGeometry} map={fairingTexture} />
      </group>
      <group ref={fairingB} position={[0, BOOSTER_TOP, 0]}>
        <group rotation={[0, Math.PI, 0]}>
          <FairingHalf geometry={fairingGeometry} map={fairingTexture} />
        </group>
      </group>

      {/* ==================== pyro boom at the seam ==================== */}
      <group position={[0, BOOSTER_TOP, 0]}>
        {/* expanding shockwave ring */}
        <mesh ref={flashRing} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.62, 0.05, 8, 48]} />
          <primitive object={flashMaterial} attach="material" />
        </mesh>
        {/* vented gas burst — soft shader smoke billboards */}
        {Array.from({ length: 12 }, (_, i) => (
          <mesh
            key={i}
            ref={(node) => {
              vaporRefs.current[i] = node;
            }}
          >
            <planeGeometry args={[1, 1]} />
            <primitive object={vaporMaterials[i]} attach="material" />
          </mesh>
        ))}
        {/* glowing pyro fragments */}
        {debris.map((d, i) => (
          <mesh
            key={i}
            ref={(node) => {
              debrisRefs.current[i] = node;
            }}
          >
            <boxGeometry args={[d.size, d.size * 0.3, d.size * 0.3]} />
            <primitive object={debrisMaterial} attach="material" />
          </mesh>
        ))}
        <pointLight ref={boomLight} color="#ffddb0" intensity={0} distance={8} />
      </group>

      {/* ============================ capsule ============================ */}
      <group ref={capsule} position={[0, BOOSTER_TOP + 0.02, 0]}>
        <mesh geometry={capsuleBodyGeometry}>
          <meshPhysicalMaterial
            map={capsuleMaps.map}
            roughnessMap={capsuleMaps.roughnessMap}
            roughness={1}
            bumpMap={capsuleMaps.bumpMap}
            bumpScale={0.008}
            metalness={0.1}
            clearcoat={0.65}
            clearcoatRoughness={0.25}
            envMapIntensity={1.1}
          />
        </mesh>
        <mesh geometry={heatShieldGeometry}>
          <meshStandardMaterial map={shieldMap} metalness={0.05} roughness={0.85} />
        </mesh>

        {/* polished separation ring at the base */}
        <mesh position={[0, 0.05, 0]}>
          <cylinderGeometry args={[0.575, 0.585, 0.07, 48, 1, true]} />
          <meshStandardMaterial color="#aeb4bc" metalness={0.9} roughness={0.3} />
        </mesh>

        {/* framed windows with reflective glass */}
        {[0, 1, 2, 3].map((i) => {
          const a = (i * Math.PI) / 2 + Math.PI / 4;
          return (
            <group key={i} rotation={[0, -a, 0]}>
              <group position={[0.44, 0.55, 0]} rotation={[0, 0, Math.PI / 2 - 0.28]}>
                <mesh>
                  <cylinderGeometry args={[0.075, 0.075, 0.045, 24]} />
                  <meshPhysicalMaterial
                    color="#1b2735"
                    metalness={1}
                    roughness={0.08}
                    envMapIntensity={1.8}
                  />
                </mesh>
                <mesh position={[0, 0.024, 0]} rotation={[Math.PI / 2, 0, 0]}>
                  <torusGeometry args={[0.082, 0.013, 8, 28]} />
                  <meshStandardMaterial color="#9aa2ad" metalness={0.9} roughness={0.3} />
                </mesh>
              </group>
            </group>
          );
        })}

        {/* RCS quads: pod housings with twin nozzles */}
        {[0, 1, 2, 3].map((i) => {
          const a = (i * Math.PI) / 2;
          return (
            <group key={i} rotation={[0, -a, 0]}>
              <mesh position={[0.5, 0.22, 0]}>
                <boxGeometry args={[0.09, 0.11, 0.16]} />
                <meshStandardMaterial color="#2b2b2f" metalness={0.7} roughness={0.45} />
              </mesh>
              {[-0.045, 0.045].map((dz) => (
                <mesh key={dz} position={[0.55, 0.19, dz]} rotation={[0, 0, -1.95]}>
                  <coneGeometry args={[0.028, 0.07, 12, 1, true]} />
                  <meshStandardMaterial
                    color="#131316"
                    metalness={0.9}
                    roughness={0.35}
                    side={THREE.DoubleSide}
                  />
                </mesh>
              ))}
            </group>
          );
        })}

        {/* fold-out solar wings on both sides */}
        {[0, 1].map((side) => (
          <group key={side} rotation={[0, side * Math.PI, 0]}>
            {/* mount strut on the hull */}
            <mesh position={[0.47, 0.32, 0]}>
              <boxGeometry args={[0.08, 0.1, 0.12]} />
              <meshStandardMaterial color="#2b2b2f" metalness={0.7} roughness={0.45} />
            </mesh>
            <group position={[0.5, 0.32, 0]}>
              <group
                ref={(node) => {
                  wingRoots.current[side] = node;
                }}
                rotation={[0, 0, 1.35]}
              >
                <SolarSegment texture={solarTexture} />
                <group
                  ref={(node) => {
                    wingHinges2.current[side] = node;
                  }}
                  position={[0.45, 0.02, 0]}
                  rotation={[0, 0, Math.PI]}
                >
                  <SolarSegment texture={solarTexture} />
                  <group
                    ref={(node) => {
                      wingHinges3.current[side] = node;
                    }}
                    position={[0.45, 0.02, 0]}
                    rotation={[0, 0, Math.PI]}
                  >
                    <SolarSegment texture={solarTexture} />
                  </group>
                </group>
              </group>
            </group>
          </group>
        ))}

        {/* docking assembly: ring, recessed hatch, capture latches */}
        <mesh position={[0, 1.29, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.135, 0.022, 10, 32]} />
          <meshStandardMaterial color="#9ca3af" metalness={0.95} roughness={0.25} />
        </mesh>
        <mesh position={[0, 1.27, 0]}>
          <cylinderGeometry args={[0.11, 0.11, 0.05, 24]} />
          <meshStandardMaterial color="#101114" metalness={0.6} roughness={0.4} />
        </mesh>
        {[0, 1, 2].map((i) => {
          const a = i * ((Math.PI * 2) / 3);
          return (
            <mesh
              key={i}
              position={[Math.cos(a) * 0.16, 1.28, Math.sin(a) * 0.16]}
              rotation={[0, -a, 0]}
            >
              <boxGeometry args={[0.05, 0.03, 0.03]} />
              <meshStandardMaterial color="#6b7280" metalness={0.9} roughness={0.3} />
            </mesh>
          );
        })}

        {/* separation puffs — soft shader smoke billboards */}
        {Array.from({ length: 8 }, (_, i) => (
          <mesh
            key={i}
            ref={(node) => {
              puffs.current[i] = node;
            }}
          >
            <planeGeometry args={[1, 1]} />
            <primitive object={puffMaterials[i]} attach="material" />
          </mesh>
        ))}

        {/* thruster plume */}
        <mesh ref={capPlume} position={[0, -0.55, 0]} rotation={[Math.PI, 0, 0]}>
          <coneGeometry args={[0.2, 0.85, 24, 1, true]} />
          <meshBasicMaterial
            color="#ffd9a8"
            transparent
            opacity={0}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
          />
        </mesh>
        <pointLight
          ref={capLight}
          position={[0, -0.7, 0]}
          color="#ffb877"
          intensity={0}
          distance={6}
        />
      </group>
    </group>
  );
}

export default function RocketJourneySection() {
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
        const t = Math.min(1, Math.max(0, 1 - Math.abs(p - stage.center) / 0.11));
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
    <section ref={sectionRef} className="relative h-[700vh] bg-[#050507]">
      <div className="sticky top-0 h-screen w-full overflow-hidden">
        <Canvas
          camera={{ position: [0, -3.8, 4.8], fov: 45 }}
          dpr={[1, 2]}
          gl={{ antialias: true, alpha: true }}
          style={{ background: "transparent" }}
        >
          <ambientLight intensity={0.22} />
          <directionalLight position={[6, 5, 4]} intensity={2.4} color="#fff3e0" />
          <directionalLight position={[-5, 1, -3]} intensity={0.7} color="#8ab4ff" />

          <Stars
            radius={60}
            depth={40}
            count={2600}
            factor={3}
            saturation={0}
            fade
            speed={0.5}
          />

          <JourneyScene progressRef={progressRef} />
          <Environment preset="city" />
        </Canvas>

        {/* readability gradients */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-linear-to-b from-[#050507] to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-linear-to-t from-[#050507] to-transparent" />

        {/* stage captions */}
        {STAGES.map((stage, i) => (
          <div
            key={stage.title}
            ref={(node) => {
              stageRefs.current[i] = node;
            }}
            className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 px-6 opacity-0"
          >
            <div className="mx-auto w-full max-w-6xl">
              <div className="max-w-sm">
                <p className="text-xs tracking-[0.3em] text-cyan-300/80 uppercase">
                  Mission event {i + 1}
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
