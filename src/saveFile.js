// 段階⑤：保存ファイルの中身を作る・読む（画面には触らない部分）
//
// 保存ファイルには、動画以外の作業内容をすべて入れる：
// 位置合わせの点・AI解析の結果・チーム色・手直し・作戦盤のマーカー。
// 動画は大きいので入れない（開くときに同じ動画を選んでもらう）。

export const SAVE_VERSION = 1; // 保存ファイルの形の版（解析結果の版とは別）
const APP = 'basket-board';

// scenes：名前を付けて残した場面 [{ name, t0, t1 }]（段階⑤の古いファイルには無いので、無ければ空）
export function buildSave({ video, calibration, analysis, markers, scenes, savedAt }) {
  return {
    app: APP,
    kind: 'save',
    version: SAVE_VERSION,
    savedAt: savedAt.toISOString(),
    video,
    calibration,
    analysis,
    markers,
    scenes: scenes || [],
  };
}

// 読み込めたら { ok: true, data }、だめなら { ok: false, message }（そのまま画面に出す文）
export function parseSave(text) {
  const bad = { ok: false, message: 'この保存ファイルは読み込めませんでした（形式が違います）' };
  let data;
  try { data = JSON.parse(text); } catch { return bad; }
  if (!data || typeof data !== 'object' || data.app !== APP || data.kind !== 'save') return bad;
  if (!(data.version <= SAVE_VERSION)) {
    return { ok: false, message: '新しい版のアプリで保存されたファイルです。ページを再読み込みしてから、もう一度開いてください。' };
  }
  return { ok: true, data };
}

// 保存したときの動画と、いま開いている動画が同じか（長さと画素数で見る）
export function videoMatches(saved, current) {
  return Math.abs(saved.duration - current.duration) <= 0.2
    && saved.width === current.width && saved.height === current.height;
}

// 自動保存で動画を見分けるための名前（長さと画素数）。
// iPadの写真の選び方によっては、同じ動画でもファイル名や大きさが毎回変わることがあるので使わない
export function videoKey({ duration, width, height }) {
  return `${duration.toFixed(1)}|${width}x${height}`;
}

// 「動画の名前_作戦盤_日付-時刻.json」
export function saveFileName(videoName, date) {
  const base = videoName.replace(/\.[^.]*$/, '').replace(/[\\/:*?"<>|]/g, '_');
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
  return `${base}_作戦盤_${stamp}.json`;
}

// 自動保存を新しい順に max 本だけ残すとき、消すもののキー
export function pruneKeys(entries, max = 10) {
  return [...entries].sort((a, b) => b.savedAt - a.savedAt).slice(max).map((e) => e.key);
}

export function fmtDuration(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
