// 解析の段取り：動画を進める・AIに見せる・読み取るを、待ち時間が重なるように進める（画面にも動画にも触らない部分）

// AIの順番待ち：AIは一度に1つしか動かせないので、頼まれた順に1つずつ動かす
export function oneAtATime() {
  let last = Promise.resolve();
  return {
    run(job) {
      const done = last.then(job);
      last = done.catch(() => {});
      return done;
    },
    idle: () => last, // 頼まれた分が、ぜんぶ終わるまで待つ
  };
}

// total コマを順に進める。slots：交互に使う動画（1つでもよい）
// show(slot, k)：動画を k コマ目へ進める　look(slot, k)：AIに渡す形まで作り、AIを動かす関数を返す
// finish(slot, k, found, free)：AIの答え found を使って k コマ目を仕上げる。必ず順番に、1コマずつ呼ぶ。
//   その動画をもう使わなくなったら free() を呼ぶと、仕上げの途中でも次のコマへ進める（free() を待つと、進み終わるまで待つ）
// → 最後まで進んだら true。stopped() が true になってやめたら false
export async function overlap({ total, slots, ai = oneAtATime(), show, look, finish, stopped }) {
  const ahead = new Map(); // 先に始めたコマ → { seen: AIの答え }
  let over = false;
  const start = (k) => {
    if (k >= total || ahead.has(k)) return ahead.get(k);
    const slot = slots[k % slots.length];
    const shown = show(slot, k).then(() => {
      const seen = over ? null : ai.run(look(slot, k));
      seen?.catch(() => {}); // 失敗は、そのコマの番になったときに伝える
      return { seen };
    });
    shown.catch(() => {});
    ahead.set(k, shown);
    return shown;
  };
  try {
    slots.forEach((_, k) => start(k));
    for (let k = 0; k < total; k++) {
      if (stopped()) return false;
      const found = await (await ahead.get(k)).seen;
      const free = () => start(k + slots.length);
      await finish(slots[k % slots.length], k, found, free);
      free();
      ahead.delete(k);
    }
    return true;
  } finally {
    over = true;
    await Promise.allSettled(ahead.values()); // 動いている途中のAIを片付けると壊れるので、終わるまで待つ
    await ai.idle();
  }
}
