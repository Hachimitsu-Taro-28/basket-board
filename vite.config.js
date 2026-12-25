import { defineConfig } from 'vite';

export default defineConfig({
  // GitHub Pages など、どのフォルダに置いても動くようにする
  base: './',
  // ball-test.html はボールの試作の確認用ページ（アプリからはつながっていない）
  build: { rolldownOptions: { input: ['index.html', 'ball-test.html'] } },
});
