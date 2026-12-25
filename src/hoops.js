// バスケ専用AIの出力（選手・ボールを持つ選手・シュート・審判・ボール・リング）を読み取る計算。画面やAIには触らない部分

// AIの区分の番号：1 ボール、2 ゴールに入ったボール、3 背番号、4 選手、5 ボールを持つ選手、
// 6 ジャンプシュート、7 レイアップ・ダンク、8 シュートブロック、9 審判、10 リング
const BALL = 1, HAVE = 5, REF = 9, RIM = 10;
const SHOTS = [6, 7];
const PLAYER_KINDS = [4, 5, 6, 7, 8];
const MIN_PERSON = 0.4; // これより自信が低い人は使わない
const MIN_HINT = 0.15; // 「ボールを持つ」などの手がかりは、弱いものも残す（前後のコマと合わせて使う）
const MIN_RIM = 0.3;
const SAME = 0.6; // 枠がこれ以上重なっていたら同じ人

function overlap(a, b) {
  const w = Math.min(a.xmax, b.xmax) - Math.max(a.xmin, b.xmin), h = Math.min(a.ymax, b.ymax) - Math.max(a.ymin, b.ymin);
  if (w <= 0 || h <= 0) return 0;
  const area = (r) => (r.xmax - r.xmin) * (r.ymax - r.ymin);
  return (w * h) / (area(a) + area(b) - w * h);
}

// 同じ所に重なって見つかったものは、いちばん自信のある1つにする（自信の順に並ぶ）
function onePerPlace(list) {
  const kept = [];
  for (const b of list.sort((p, q) => q.score - p.score)) {
    if (!kept.some((k) => Math.hypot(k.x - b.x, k.y - b.y) < Math.max(k.r, b.r))) kept.push(b);
  }
  return kept;
}

// logits：候補の数×n、boxes：候補の数×4（中心x, 中心y, 幅, 高さ。0〜1）
// → { people: [{ xmin, ymin, xmax, ymax, score, ref, have, shot }], balls: [{ x, y, w, score }], rims: [{ x, y, w, score }] }（画像のピクセル単位）
export function readPeople(logits, boxes, n, width, height) {
  const people = [], balls = [], rims = [];
  for (let i = 0; i < boxes.length / 4; i++) {
    const p = (k) => 1 / (1 + Math.exp(-logits[i * n + k]));
    const cx = boxes[i * 4] * width, cy = boxes[i * 4 + 1] * height, w = boxes[i * 4 + 2] * width, h = boxes[i * 4 + 3] * height;
    if (p(BALL) >= MIN_HINT) balls.push({ x: cx, y: cy, w, r: Math.max(w, h) / 2, score: p(BALL) });
    if (p(RIM) >= MIN_RIM) rims.push({ x: cx, y: cy, w, r: Math.max(w, h) / 2, score: p(RIM) });
    const asPlayer = Math.max(...PLAYER_KINDS.map(p)), asRef = p(REF);
    if (Math.max(asPlayer, asRef) < MIN_HINT) continue;
    people.push({ xmin: cx - w / 2, ymin: cy - h / 2, xmax: cx + w / 2, ymax: cy + h / 2, asPlayer, asRef, have: p(HAVE), shot: Math.max(...SHOTS.map(p)) });
  }
  const top = (d) => Math.max(d.asPlayer, d.asRef);
  const kept = [];
  for (const d of people.sort((a, b) => top(b) - top(a))) {
    const same = kept.find((k) => overlap(k, d) > SAME);
    if (same) for (const k of ['asPlayer', 'asRef', 'have', 'shot']) same[k] = Math.max(same[k], d[k]);
    else if (top(d) >= MIN_PERSON) kept.push(d);
  }
  return {
    people: kept.map(({ asPlayer, asRef, ...d }) => ({ ...d, score: Math.max(asPlayer, asRef), ref: asRef > asPlayer })),
    balls: onePerPlace(balls).map(({ x, y, w, score }) => ({ x, y, w, score })),
    rims: onePerPlace(rims).map(({ x, y, w, score }) => ({ x, y, w, score })),
  };
}
