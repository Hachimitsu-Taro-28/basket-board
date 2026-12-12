import './style.css';
import { drawCourt } from './court.js';
import { createMarkers } from './markers.js';
import { setupPlayer } from './player.js';

const $ = (id) => document.getElementById(id);

// ---------- 動画 ----------
setupPlayer({
  video: $('video'),
  fileInput: $('file'),
  playBtn: $('play'),
  seek: $('seek'),
  timeLabel: $('time'),
  emptyMsg: $('video-empty'),
});

// ---------- 作戦盤 ----------
const svg = $('court');
drawCourt(svg);

const deleteBtn = $('delete');
const markers = createMarkers(svg, {
  onSelectChange: (m) => { deleteBtn.disabled = !m; },
});

$('add-a').addEventListener('click', () => markers.addNew('a'));
$('add-b').addEventListener('click', () => markers.addNew('b'));
deleteBtn.addEventListener('click', () => markers.removeSelected());
$('reset').addEventListener('click', () => {
  if (confirm('マーカーを最初の配置に戻しますか？')) markers.reset();
});

// ---------- 表示の切り替え（並べる／動画だけ／作戦盤だけ） ----------
const main = $('main');
const modeButtons = document.querySelectorAll('#view-mode button');
modeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    main.className = `mode-${btn.dataset.mode}`;
    modeButtons.forEach((b) => b.classList.toggle('on', b === btn));
  });
});

// ---------- iPadで2本指の拡大縮小をしてもページが拡大されないように ----------
document.addEventListener('gesturestart', (e) => e.preventDefault());
