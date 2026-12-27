// 動画を進めた合図（seeked）のすぐあとでも、機器が重いと、まだ前の絵が写ることがある。
// そのまま調べると、そのコマだけ少し前の選手の場所になる。前とまったく同じ絵なら、変わるまで少し待つ

const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// look()：いまの絵（画素の並び）、before：進める前の絵、pause()：少し待つ → 新しい絵になったか
// 動きのない動画では絵が変わらないので、待つのは tries 回まで
export async function waitForNew(look, before, pause, tries = 10) {
  for (let i = 0; i < tries; i++) {
    if (!same(look(), before)) return true;
    await pause();
  }
  return !same(look(), before);
}
