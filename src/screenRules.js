// 画面（準備・手直し・分析）の切り替わりの決まり（画面には触らない部分）

// 手直しと分析は、解析結果があるときだけ開ける
export function canOpen(screen, { analyzed }) {
  return screen === 'prep' || analyzed;
}

// 保存ファイルや「前回の続き」を開いたあとの画面。チーム分けまで済んでいれば、すぐ分析を始められる
export function screenAfterLoad({ analyzed, teamsReady }) {
  return analyzed && teamsReady ? 'scene' : 'prep';
}

// 準備の4つの手順（動画・位置合わせ・AI解析・チーム色）の状態
// done：済み、now：次にすること、off：前の手順が済むまで押せない
export function stepStates({ video, calibrated, analyzed, teamsReady }) {
  const done = [video, calibrated, analyzed, teamsReady];
  const next = done.indexOf(false);
  return done.map((_, i) => (next === -1 || i < next ? 'done' : i === next ? 'now' : 'off'));
}
