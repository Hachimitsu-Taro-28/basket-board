// 背番号の手がかり：1枚ずつの読み取り（shirtReader.js）を、動画全体に出てくる番号と照らし合わせて、同じ人かを見分けるのに使う（画面には触らない部分）
//
// 1枚の読み取りは、4回に1回ほど間違う（かすれ・傾き・半分隠れた数字）。でも、着ている番号は試合の間ずっと同じなので、
// チームごとに「よく出てくる番号」を先に見つけ、それぞれの枠がそのうちのどれらしいかだけを使う。
// 前の版の解析結果や、背番号のない服では何もしない（findShirts が null）

const READABLE = 0.3; // 数字が見えていそうな度合いがこれより小さい枠は使わない
const CLEAR = 0.2; // 服の色でどちらのチームか、これより差がない枠は使わない
const CUT_OFF = 0.15; // 2けたの番号が、片方の数字だけに見える割合
const NOISE = 0.05; // どの番号でもない、読み間違いの割合
const RARE = 0.06, FEW = 4; // 出てくる割合や回数がこれより小さい番号は、読み間違いとみる
const HALF = 0.4; // 「16」があるとき、「6」の出てくる割合がこの倍より少なければ、「1」が隠れた 16 とみる
const LEAD = 2; // 1人の番号を決めるのに必要な、2番目との差（対数）

const DIGITS = Array.from({ length: 100 }, (_, n) => (n < 10 ? [10, n] : [Math.floor(n / 10), n % 10]));
// 0〜99 の番号それぞれの、らしさ
const likely = ({ tens, ones, seen }) => DIGITS.map(([a, b]) => seen * (tens[a] * ones[b] + (a < 10 ? CUT_OFF * tens[10] * (ones[a] + ones[b]) : 0)));

// all：動画のすべての枠（digits：背番号の読み取り、bad：赤・青との服の色の食い違い）
// → { names: [{ team, number }], of: Map(枠 → { at: names の何番目からか, v: それぞれの番号らしさ }) }。見分けに使える番号がなければ null
export function findShirts(all) {
  const names = [], of = new Map();
  for (const [k, team] of ['a', 'b'].entries()) {
    const list = all.filter((d) => d.digits?.seen > READABLE && d.bad[k] + CLEAR < d.bad[1 - k]).map((d) => ({ d, p: likely(d.digits) }));
    // 番号ごとの出てくる割合（w）を、読み取りとつじつまが合うまで少しずつ直す
    let w = new Array(100).fill(0.01), total = 0;
    for (let step = 0; step < 40 && list.length; step++) {
      const next = new Array(100).fill(0);
      for (const { p } of list) {
        const sum = p.reduce((s, v, n) => s + v * w[n], NOISE);
        p.forEach((v, n) => { next[n] += (v * w[n]) / sum; });
      }
      total = next.reduce((s, v) => s + v, 0);
      w = next.map((v) => v / (total || 1));
    }
    const often = DIGITS.map((_, n) => n).filter((n) => w[n] >= RARE && w[n] * total >= FEW);
    const found = often.filter((n) => n >= 10 || !often.some((m) => m >= 10 && DIGITS[m].includes(n) && w[n] < HALF * w[m]));
    if (found.length < 2) continue; // 1つだけでは、見分ける役に立たない
    const at = names.length;
    names.push(...found.map((number) => ({ team, number })));
    for (const { d, p } of list) {
      const sum = found.reduce((s, n) => s + p[n], (NOISE / 3) * found.length);
      of.set(d, { at, v: found.map((n) => p[n] / sum) });
    }
  }
  return names.length ? { names, of } : null;
}

// 1人分の枠（pts）の番号 → { number, lead: 2番目との差 }。決めきれなければ null
export function shirtOf(pts, team, shirts) {
  const score = shirts?.names.map(() => 0);
  let read = 0;
  for (const d of pts) {
    const one = shirts?.of.get(d);
    if (!one || shirts.names[one.at].team !== team) continue;
    const mean = one.v.reduce((s, v) => s + v, 0) / one.v.length;
    one.v.forEach((v, i) => { score[one.at + i] += Math.log((v + 0.03) / (mean + 0.03)); });
    read++;
  }
  if (!read) return null;
  const [first, second] = shirts.names.map((n, i) => ({ ...n, score: score[i] })).filter((n) => n.team === team).sort((p, q) => q.score - p.score);
  const lead = first.score - second.score;
  return lead > LEAD ? { number: first.number, lead } : null;
}

// ---------- つないだあとの仕上げ ----------
const STRAY = { sec: 1.1, far: 1.5 }; // 端のこの長さ（秒）までの数枠が、本体から far 秒より離れていたら、見間違いや別の人とみる
const TWIN = 0.25; // 同じ番号の2本の重なりを切り分けるのに、捨ててよい枠の割合

// 端の数枠だけが離れているものを、切り離す（残しておくと、その人がずっといたことになり、番号が空かない）
export function trimEnds(tracks, fps) {
  const far = STRAY.far * fps, few = Math.round(STRAY.sec * fps);
  return tracks.flatMap((pts) => {
    let from = 0, to = pts.length;
    const parts = [], gap = (i) => pts[i].fi - pts[i - 1].fi > far;
    for (let i = 1; i <= from + few && i < to; i++) if (gap(i) && to - i > i - from) { parts.push(pts.slice(from, i)); from = i; }
    for (let i = to - 1; i >= to - few && i > from; i--) if (gap(i) && i - from > to - i) { parts.push(pts.slice(i, to)); to = i; }
    return [pts.slice(from, to), ...parts];
  });
}

// 同じチームの同じ番号の2本が、端で少しだけ重なっていたら、捨てる枠がいちばん少ない時刻で切り分ける
// （同じ人が、途中で別のものにつながって2本に分かれている）。teamOf：1人分の枠のチーム
export function cutTwins(tracks, shirts, teamOf) {
  if (!shirts) return tracks;
  const list = tracks.map((pts) => { const team = teamOf(pts); return { pts, name: team + shirtOf(pts, team, shirts)?.number }; });
  const known = list.filter(({ name }) => !name.endsWith('undefined')).sort((p, q) => p.pts[0].fi - q.pts[0].fi), rest = [];
  known.forEach((P, i) => {
    for (const Q of known.slice(i + 1)) {
      const a = P.pts, b = Q.pts, end = a[a.length - 1].fi;
      if (P.name !== Q.name || b[0].fi > end || b[b.length - 1].fi <= end) continue;
      let least = Infinity, at = 0;
      for (let f = b[0].fi; f <= end + 1; f++) {
        const lost = b.filter((d) => d.fi < f).length + a.filter((d) => d.fi >= f).length;
        if (lost < least) { least = lost; at = f; }
      }
      if (least > TWIN * Math.min(a.length, b.length)) continue;
      rest.push(a.filter((d) => d.fi >= at), b.filter((d) => d.fi < at));
      P.pts = a.filter((d) => d.fi < at);
      Q.pts = b.filter((d) => d.fi >= at);
    }
  });
  return [...list.map(({ pts }) => pts), ...rest].filter((pts) => pts.length);
}

// ---------- 服のとおりの番号 ----------
// 人を見分けるには「よく出てくる番号のどれか」で足りるが、画面に出す番号は、服のとおりでないと困る。
// 1人分の読みをぜんぶ合わせ、読み取りの癖を考えに入れて、0〜99 から選び直す
const HABIT = { lost1: 0.5, twice: 0.2, half: 0.25 }; // 細い「1」を落とす（12→2）、1けたを二重に読む（4→44）、2けたの片方だけを読む（47→7）割合
const SLIP = 0.01; // どの番号でもない、読み間違いの割合
const HARDLY = 0.05; // そのチームの読みのうち、この割合より少ない番号は、読み間違いとみて使わない

// 服の番号が 0〜99 のそれぞれだったとき、この読み（tens・ones）になる度合い
function readAs({ tens, ones }) {
  const { lost1, twice, half } = HABIT;
  return DIGITS.map(([a, b]) => {
    const both = (a === 10 ? 0 : tens[a]) * ones[b], one = tens[10] * ones[b], other = a === 10 ? 0 : tens[10] * ones[a];
    if (a === 10) return SLIP + (1 - twice) * one + twice * tens[b] * ones[b];
    if (a === 1) return SLIP + (1 - lost1) * both + lost1 * (0.9 * one + 0.1 * other);
    return SLIP + (1 - half) * both + (half / 2) * (one + other);
  });
}
const add = (sum, one) => sum.map((v, i) => v + one[i]);
const top = (list) => [...list].sort((p, q) => q.v - p.v);

// people：[{ pts: 1人分の枠, team }] → { numbers: それぞれの背番号（決めきれなければ null）, worn: { a, b } チームごとの、着ている番号（小さい順） }
export function wornNumbers(people, shirts) {
  const numbers = people.map(() => null), worn = { a: [], b: [] };
  if (!shirts) return { numbers, worn };
  for (const team of ['a', 'b']) {
    const mine = people.map(({ pts }, i) => {
      const read = people[i].team === team ? pts.filter((d) => shirts.names[shirts.of.get(d)?.at]?.team === team) : [];
      return { i, pts, n: read.length, sum: read.map((d) => readAs(d.digits).map(Math.log)).reduce(add, new Array(100).fill(0)) };
    }).filter(({ n }) => n);
    // 見分けるのに使った番号ごとに読みを合わせ、本当の番号を選ぶ
    const groups = new Map();
    for (const { pts, n, sum } of mine) {
      const name = shirtOf(pts, team, shirts)?.number;
      if (name == null) continue;
      const g = groups.get(name);
      groups.set(name, { n: n + (g?.n ?? 0), sum: g ? add(g.sum, sum) : sum });
    }
    const all = [...groups.values()], total = all.reduce((s, { n }) => s + n, 0);
    const best = all.filter(({ n }) => n >= HARDLY * total).map(({ sum }) => top(sum.map((v, number) => ({ number, v })))[0].number);
    worn[team] = [...new Set(best)].sort((p, q) => p - q);
    // それぞれの人が、そのうちのどれか
    for (const { i, sum } of mine) {
      const [first, second] = top(worn[team].map((number) => ({ number, v: sum[number] })));
      if (first && !(second && first.v - second.v <= LEAD)) numbers[i] = first.number;
    }
  }
  return { numbers, worn };
}
