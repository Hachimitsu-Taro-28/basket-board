// 解析の画面の「一部だけ」：調べる範囲のはじめとおわりを、つまみで選ぶ。それぞれの時刻の絵も見せる
import { closeVideo, openVideo, seekTo } from './analysis.js';
import { firstRange, moveRange } from './range.js';
import { fmtDuration } from './saveFile.js';

const PICTURE = 200; // px。絵の横幅（画面では半分の大きさ）

// box：[data-end="from"] と [data-end="to"] の行（絵 canvas・時刻 b・つまみ input）を入れた部分
// → open()：いま開いている時刻から選び始める、close()：動画全体に戻す、get()：{ from, to }（選んでいなければ null）
export function setupRange({ video, box, onChange }) {
  const rows = Object.fromEntries(['from', 'to'].map((end) => {
    const row = box.querySelector(`[data-end="${end}"]`);
    return [end, { picture: row.querySelector('canvas'), time: row.querySelector('b'), slider: row.querySelector('input') }];
  }));
  let range = null, pictures = null;

  function set(next) {
    for (const end of ['from', 'to']) {
      if (range?.[end] !== next[end]) pictures.show(end, next[end]);
      rows[end].time.textContent = fmtDuration(next[end]);
      rows[end].slider.value = String(Math.ceil(next[end]));
    }
    range = next;
    onChange();
  }
  for (const end of ['from', 'to']) {
    rows[end].slider.addEventListener('input', () => { if (range) set(moveRange(range, end, Number(rows[end].slider.value), video.duration)); });
  }

  function close() {
    box.hidden = true;
    range = null;
    pictures?.close();
    pictures = null;
  }
  return {
    open() {
      close();
      box.hidden = false;
      for (const { slider } of Object.values(rows)) slider.max = String(Math.ceil(video.duration));
      pictures = openPictures(video, rows);
      set(firstRange(video.currentTime, video.duration));
    },
    close,
    get: () => range,
  };
}

// 見ている動画は動かさず、別に開いた動画から絵を取る。つまみを動かしている間は、いちばん新しい時刻だけを描く
function openPictures(video, rows) {
  const opened = openVideo(video.currentSrc || video.src), wanted = new Map();
  let busy = false, closed = false;
  for (const { picture } of Object.values(rows)) {
    picture.width = PICTURE;
    picture.height = Math.round((PICTURE * video.videoHeight) / video.videoWidth);
  }
  async function draw() {
    if (busy) return;
    busy = true;
    try {
      const v = await opened.ready;
      while (wanted.size && !closed) {
        const [end, t] = wanted.entries().next().value, { picture } = rows[end];
        wanted.delete(end);
        await seekTo(v, Math.min(t, Math.max(0, video.duration - 0.05)));
        if (!closed) picture.getContext('2d').drawImage(v, 0, 0, picture.width, picture.height);
      }
    } catch { /* 絵が出なくても、時刻では選べる */ }
    busy = false;
  }
  return {
    show(end, t) { wanted.set(end, t); draw(); },
    close() { closed = true; closeVideo(opened); },
  };
}
