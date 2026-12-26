// 段階⑤：「保存」「開く」ボタンと、作業中の自動の一時保存
import { buildSave, parseSave, videoMatches, videoKey, saveFileName, fmtDuration } from './saveFile.js';
import { getAutosave, putAutosave } from './autosave.js';

const AUTOSAVE_DELAY = 3000; // 最後に変更してから、この時間（ミリ秒）たったら自動保存する

// scenes：名前を付けた場面の出し入れ { get: () => [...], set: (list) => {} }
// onApplied：保存ファイルや「前回の続き」を当てはめ終わったときに呼ぶ
export function setupSaveLoad({ saveBtn, openInput, calibration, analysis, markers, scenes, onApplied }) {
  let video = null; // いま開いている動画 { name, size, duration, width, height }
  let pending = null; // 動画を開く前に選ばれた保存ファイル（次に開いた動画に当てはめる）
  let applying = false; // 保存ファイルを当てはめている途中（途中の状態を自動保存しない）
  let loading = false; // 動画を開いて「前回の続き」を確かめている途中
  let timer = null;

  // いまの作業内容
  function current() {
    const r = analysis.result;
    return buildSave({
      video,
      calibration: calibration.points,
      analysis: r ? {
        result: r, teams: analysis.teams, edits: analysis.edits, shots: analysis.shots, losses: analysis.losses, pointRule: analysis.pointRule,
        numbers: analysis.tracking?.numbers(), // 次に開いたときも、同じ番号にする
      } : null,
      markers: markers.getState(),
      scenes: scenes ? scenes.get() : [],
      savedAt: new Date(),
    });
  }

  function updateButton() {
    saveBtn.disabled = !video || analysis.busy;
  }

  // 保存ファイル（または自動保存）の内容を、いまの画面に当てはめる
  function apply(data) {
    applying = true;
    try {
      calibration.setPoints(data.calibration);
      if (data.analysis) {
        const { result, ...work } = data.analysis; // work：チーム色・手直し・シュートとボールを失った場面の記録・点の数え方・選手の番号
        analysis.setResult(result, work);
      } else {
        analysis.clear();
      }
      markers.setState(data.markers);
      if (scenes) scenes.set(data.scenes || []);
    } finally {
      applying = false;
    }
    changed(); // 当てはめ終わった状態を、自動保存にも残す
    onApplied && onApplied();
  }

  const confirmOtherVideo = (data) => confirm(
    `保存したときの動画（${data.video.name}、長さ ${fmtDuration(data.video.duration)}）と違う動画が開いています。それでも当てはめますか？`,
  );

  // ---------- 保存 ----------
  saveBtn.addEventListener('click', async () => {
    if (!video || analysis.busy) return;
    const file = new File([JSON.stringify(current())], saveFileName(video.name || '動画', new Date()), { type: 'application/json' });
    // iPadなど指で操作する端末では共有メニュー（「"ファイル"に保存」やAirDrop）を出す
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return; // 共有メニューを閉じただけ
      }
    }
    download(file);
  });

  function download(file) {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- 開く ----------
  openInput.addEventListener('change', async () => {
    const file = openInput.files && openInput.files[0];
    openInput.value = ''; // 同じファイルをもう一度選べるように
    if (!file) return;
    let text;
    try { text = await file.text(); } catch { alert('ファイルを読めませんでした。'); return; }
    const r = parseSave(text);
    if (!r.ok) { alert(r.message); return; }
    if (video) {
      if (videoMatches(r.data.video, video) || confirmOtherVideo(r.data)) apply(r.data);
    } else {
      pending = r.data;
      alert(`この保存ファイルの動画「${r.data.video.name}」（長さ ${fmtDuration(r.data.video.duration)}）を「準備」の「1 動画」から開いてください。`);
    }
  });

  // ---------- 自動の一時保存 ----------
  function changed() {
    updateButton();
    if (!video || applying || loading || analysis.busy) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!video || analysis.busy) return;
      putAutosave(videoKey(video), current());
    }, AUTOSAVE_DELAY);
  }

  const stamp = (iso) => {
    const d = new Date(iso);
    return `${d.getMonth() + 1}月${d.getDate()}日 ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  return {
    changed,
    // 動画を開いたとき（位置合わせ・解析をまっさらにしたあとに呼ぶ）
    async videoLoaded(info) {
      clearTimeout(timer);
      video = { ...info };
      updateButton();
      if (pending) {
        const data = pending;
        pending = null;
        if (videoMatches(data.video, video) || confirmOtherVideo(data)) apply(data);
        return;
      }
      loading = true;
      const key = videoKey(video);
      try {
        const saved = await getAutosave(key);
        if (!saved || !video || videoKey(video) !== key) return; // 待っている間に別の動画が開かれた
        const hasWork = (saved.calibration && saved.calibration.length > 0) || saved.analysis;
        const name = saved.video && saved.video.name ? `${saved.video.name}、` : '';
        if (hasWork && confirm(`前回の続き（${name}${stamp(saved.savedAt)}に自動保存）から始めますか？`)) {
          loading = false;
          apply(saved);
        }
      } finally {
        loading = false;
      }
    },
    videoCleared() {
      clearTimeout(timer);
      video = null;
      updateButton();
    },
  };
}
