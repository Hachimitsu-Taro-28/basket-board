// 動画の読み込み・再生・シークバー

export function setupPlayer({ video, fileInput, playBtn, seek, speed, timeLabel, emptyMsg, onLoaded, onError }) {
  let currentUrl = null;
  let currentFile = null;
  let seeking = false;

  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    if (currentUrl) URL.revokeObjectURL(currentUrl);
    currentUrl = URL.createObjectURL(file); // 動画はiPadの中だけで扱い、どこにも送らない
    currentFile = file;
    video.src = currentUrl;
    video.load();
    fileInput.value = ''; // 同じファイルをもう一度選べるように
  });

  video.addEventListener('loadedmetadata', () => {
    emptyMsg.hidden = true;
    seek.max = String(video.duration || 0);
    seek.value = '0';
    seek.disabled = false;
    playBtn.disabled = false;
    updateTime();
    // 動画の名前・大きさ・長さ（保存ファイルや自動保存で、同じ動画かどうかを見分けるのに使う）
    const info = { name: currentFile ? currentFile.name : '', size: currentFile ? currentFile.size : 0, duration: video.duration || 0 };
    onLoaded && onLoaded(video.videoWidth, video.videoHeight, info);
  });

  video.addEventListener('error', () => {
    emptyMsg.hidden = false;
    emptyMsg.innerHTML = 'この動画は再生できませんでした。<br>撮影の形式を「互換性優先」にして撮り直すと再生できることがあります。';
    playBtn.disabled = true;
    seek.disabled = true;
    onError && onError();
  });

  playBtn.addEventListener('click', () => {
    if (video.paused || video.ended) video.play()?.catch(() => {}); // 始まる前に別の動画を開いたときなどは、何もしない
    else video.pause();
  });

  video.addEventListener('play', () => { playBtn.textContent = '❚❚'; playBtn.setAttribute('aria-label', '一時停止'); tick(); });
  video.addEventListener('pause', () => { playBtn.textContent = '▶'; playBtn.setAttribute('aria-label', '再生'); updateTime(); });
  video.addEventListener('seeked', updateTime);

  // 再生の速さ。動画を読み込むと1倍に戻るので、再生を始めるたびに、選んだ速さに合わせ直す
  const applySpeed = () => { video.playbackRate = Number(speed.value); };
  speed.addEventListener('change', applySpeed);
  video.addEventListener('play', applySpeed);

  // シークバーを動かしたとき
  seek.addEventListener('input', () => {
    seeking = true;
    video.currentTime = Number(seek.value);
    updateTime();
  });
  seek.addEventListener('change', () => { seeking = false; });

  // 再生中はなめらかにシークバーと時間を更新する
  function tick() {
    updateTime();
    if (!video.paused && !video.ended) requestAnimationFrame(tick);
  }

  function updateTime() {
    const t = video.currentTime || 0;
    const d = video.duration || 0;
    if (!seeking) seek.value = String(t);
    timeLabel.textContent = `${fmt(t)} / ${fmt(d)}`;
  }
}

function fmt(sec) {
  if (!isFinite(sec)) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
