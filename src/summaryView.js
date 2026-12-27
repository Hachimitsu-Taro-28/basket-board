// 試合のまとめ：印刷する1枚の見本を画面いっぱいに出し、印刷するか、画像にして渡す（絵の中身は summary.js）
import { giveFile } from './giveFile.js';
import { SHEET, summarySheet } from './summary.js';
import { POINTS } from './shots.js';

const DOTS = 8; // 画像にするときの、1mmあたりの細かさ（A4で約200dpi）

export function setupSummary({ analysis, ui }) {
  let image = null; // 画像のファイル（共有メニューは、押してすぐでないと出せないので、開いたときに作っておく）

  ui.open.addEventListener('click', async () => {
    const svg = summarySheet({ plays: [...analysis.shotList, ...analysis.lossList], rule: POINTS[analysis.pointRule], part: analysis.part });
    ui.sheet.innerHTML = svg;
    image = null;
    ui.share.disabled = true;
    ui.dialog.showModal();
    try { image = await toImage(svg); } catch { return; } // 作れなければ、印刷だけにする
    ui.share.disabled = false;
  });
  ui.print.addEventListener('click', () => window.print());
  ui.share.addEventListener('click', () => image && giveFile(image));
  ui.close.addEventListener('click', () => ui.dialog.close());
}

async function toImage(svg) {
  const width = SHEET.w * DOTS, height = SHEET.h * DOTS, url = URL.createObjectURL(new Blob([svg.replace('<svg ', `<svg width="${width}" height="${height}" `)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    canvas.getContext('2d').drawImage(img, 0, 0, width, height);
    const blob = await new Promise((done, fail) => { canvas.toBlob((b) => (b ? done(b) : fail(new Error('no image'))), 'image/png'); });
    return new File([blob], '試合のまとめ.png', { type: 'image/png' });
  } finally {
    URL.revokeObjectURL(url);
  }
}
