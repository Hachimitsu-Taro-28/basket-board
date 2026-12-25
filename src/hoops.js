// バスケ専用AIの出力（選手・ボールを持つ選手・審判など）を読み取る計算。画面やAIには触らない部分

const person = true;
// AIの区分の番号 → 意味
export const KINDS = {
  1: { kind: 'ball', label: 'ボール', color: '#ff8c00' },
  2: { kind: 'made', label: 'ゴールに入ったボール', color: '#2fd12f' },
  4: { kind: 'player', label: '選手', color: '#19d3f3', person },
  5: { kind: 'holder', label: 'ボールを持つ選手', color: '#ffe600', person },
  6: { kind: 'shooter', label: 'シュート', color: '#ff3b30', person },
  7: { kind: 'shooter', label: 'シュート', color: '#ff3b30', person },
  8: { kind: 'player', label: '選手', color: '#19d3f3', person }, // ブロックに跳んだ選手
  9: { kind: 'referee', label: '審判など', color: '#a0a0a0', person },
  10: { kind: 'rim', label: 'リング', color: '#f49ac1' },
};
const MIN_SCORE = 0.4;
const SAME = 0.7; // 枠がこれ以上重なっていたら、同じ人（物）とみなす

function overlap(a, b) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const area = (r) => (r[2] - r[0]) * (r[3] - r[1]);
  return (w * h) / (area(a) + area(b) - w * h);
}

// logits: 候補の数×n、boxes: 候補の数×4（中心x, 中心y, 幅, 高さ。0〜1）→ [{ kind, s, b:[左,上,右,下] }]
export function readDetections(logits, boxes, n, width, height, minScore = MIN_SCORE) {
  const found = [];
  for (let i = 0; i < boxes.length / 4; i++) {
    let best = 0;
    for (let k = 1; k < n; k++) if (logits[i * n + k] > logits[i * n + best]) best = k;
    const s = 1 / (1 + Math.exp(-logits[i * n + best]));
    if (s < minScore || !KINDS[best]) continue;
    const [cx, cy, w, h] = boxes.subarray(i * 4, i * 4 + 4);
    found.push({ ...KINDS[best], s, b: [(cx - w / 2) * width, (cy - h / 2) * height, (cx + w / 2) * width, (cy + h / 2) * height] });
  }
  found.sort((p, q) => q.s - p.s);
  const kept = [];
  for (const d of found) if (!kept.some((k) => !!k.person === !!d.person && (d.person || k.kind === d.kind) && overlap(k.b, d.b) > SAME)) kept.push(d);
  return kept;
}

// ボールを持つ選手（シュートを含む）やボールが見つかったコマの数と、1コマあたりの選手の人数
export function summarizeFrames(frames) {
  const has = (...kinds) => frames.filter((f) => f.some((d) => kinds.includes(d.kind))).length;
  const people = frames.reduce((sum, f) => sum + f.filter((d) => ['player', 'holder', 'shooter'].includes(d.kind)).length, 0);
  return { frames: frames.length, holder: has('holder', 'shooter'), ball: has('ball'), players: frames.length ? Math.round((people / frames.length) * 10) / 10 : 0 };
}
