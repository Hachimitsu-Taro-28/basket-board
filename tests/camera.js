// テスト用のカメラ：コートと同じ寸法の世界を、決めた場所から見た絵にする
import { computeHomography, invert3, applyH } from '../src/homography.js';

const FOCAL = 1000, W = 1280, H = 720;
const FLOOR = [{ x: 0, y: 0 }, { x: 15, y: 0 }, { x: 9.95, y: 5.8 }, { x: 5.05, y: 5.8 }];

// eye：カメラの場所、to：カメラが向いている所（どちらもコート上の x・y と高さ z、m）
export function camera(eye, to) {
  const far = Math.hypot(to.x - eye.x, to.y - eye.y, to.z - eye.z);
  const f = { x: (to.x - eye.x) / far, y: (to.y - eye.y) / far, z: (to.z - eye.z) / far }; // 奥
  const flat = Math.hypot(f.x, f.y);
  const r = { x: -f.y / flat, y: f.x / flat }; // 右
  const u = { x: -f.z * r.y, y: f.z * r.x, z: f.x * r.y - f.y * r.x }; // 上

  // コートの (x, y)・高さ z（m）→ 動画の点
  const project = (x, y, z = 0) => {
    const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z;
    const depth = dx * f.x + dy * f.y + dz * f.z;
    return {
      x: W / 2 + (FOCAL * (dx * r.x + dy * r.y)) / depth,
      y: H / 2 - (FOCAL * (dx * u.x + dy * u.y + dz * u.z)) / depth,
    };
  };
  const toVideo = computeHomography(FLOOR, FLOOR.map((p) => project(p.x, p.y)));
  const toCourt = invert3(toVideo);
  return {
    project,
    // アプリの位置合わせと同じ形
    calibration: { ready: true, courtToVideo: (p) => applyH(toVideo, p), videoToCourt: (p) => applyH(toCourt, p) },
    RIM: project(7.5, 1.575, 3.05),
    // (x, y) に立っている人の枠
    person(x, y, height = 1.72) {
      const foot = project(x, y), top = project(x, y, height).y, half = (foot.y - top) * 0.2;
      return [foot.x - half, top, foot.x + half, foot.y];
    },
  };
}

// コートのうしろの高い所から、ゴールのほうを見下ろしている
export const BACK = camera({ x: 6, y: 19, z: 5 }, { x: 6, y: 0, z: 1.15 });
// コートの横の高い所から、ゴールのほうを見ている
export const SIDE = camera({ x: -9, y: 8, z: 6 }, { x: 7, y: 3, z: 1.5 });
export const { project, calibration, RIM, person } = BACK;
