// テスト用のカメラ：コートのうしろの高い所から、ゴールのほうを見下ろしている
import { computeHomography, invert3, applyH } from '../src/homography.js';

const FOCAL = 1000, W = 1280, H = 720;
const EYE = { x: 6, y: 19, z: 5 }, PITCH = 0.2; // 場所（m）と、下を向く角度

// コートの (x, y)・高さ z（m）→ 動画の点
export function project(x, y, z = 0) {
  const dx = x - EYE.x, dy = EYE.y - y, dz = z - EYE.z;
  const depth = dy * Math.cos(PITCH) - dz * Math.sin(PITCH);
  const up = dy * Math.sin(PITCH) + dz * Math.cos(PITCH);
  return { x: W / 2 + (FOCAL * dx) / depth, y: H / 2 - (FOCAL * up) / depth };
}

const FLOOR = [{ x: 0, y: 0 }, { x: 15, y: 0 }, { x: 9.95, y: 5.8 }, { x: 5.05, y: 5.8 }];
const toVideo = computeHomography(FLOOR, FLOOR.map((p) => project(p.x, p.y)));
const toCourt = invert3(toVideo);

// アプリの位置合わせと同じ形
export const calibration = {
  ready: true,
  courtToVideo: (p) => applyH(toVideo, p),
  videoToCourt: (p) => applyH(toCourt, p),
};

export const RIM = project(7.5, 1.575, 3.05);

// (x, y) に立っている人の枠
export function person(x, y, height = 1.72) {
  const foot = project(x, y), top = project(x, y, height).y, half = (foot.y - top) * 0.2;
  return [foot.x - half, top, foot.x + half, foot.y];
}
