// かかった時間の内訳を取る（iPadで速さを測り比べるときだけ使う）

// → { run(name, job)：job をして、かかった時間を name に足す（答えはそのまま返す）、spent：{ name: { ms, times } } }
export function stopwatch(now = () => performance.now()) {
  const spent = {};
  return {
    spent,
    run(name, job) {
      const from = now(), add = () => {
        spent[name] ??= { ms: 0, times: 0 };
        spent[name].ms += now() - from;
        spent[name].times++;
      };
      let out;
      try { out = job(); } catch (e) { add(); throw e; }
      if (typeof out?.then !== 'function') { add(); return out; }
      return out.then((v) => { add(); return v; }, (e) => { add(); throw e; });
    },
  };
}

// ふだんの解析では測らない
export const NO_WATCH = { run: (name, job) => job() };
