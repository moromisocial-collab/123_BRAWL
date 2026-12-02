import { defineConfig } from "vite";

export default defineConfig({
  build: {
    // Three.js を含むため、警告の目安を上げておく（分割は公開の段階で検討する）
    chunkSizeWarningLimit: 800,
  },
  server: {
    // 開発中は、部屋への接続を手元の部屋サーバー（wrangler dev）へ回す
    proxy: {
      "/parties": { target: "http://localhost:8787", ws: true },
    },
  },
});
