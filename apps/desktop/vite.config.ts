import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    manifest: ".vite/manifest.json",
    chunkSizeWarningLimit: 3500,
    rolldownOptions: {
      output: {
        manualChunks(id) {
          const modulePath = id.replace(/\\/g, "/");
          if (modulePath.includes("/node_modules/monaco-editor/")) return "monaco-vendor";
          if (modulePath.includes("/node_modules/@aws-sdk/") ||
              modulePath.includes("/node_modules/@smithy/")) return "aws-vendor";
          if (modulePath.includes("/node_modules/react/") || modulePath.includes("/node_modules/react-dom/")) return "react-vendor";
          if (modulePath.includes("/node_modules/@tanstack/react-query/") ||
              modulePath.includes("/node_modules/zustand/") ||
              modulePath.includes("/node_modules/lucide-react/")) return "ui-vendor";
        },
      },
    },
  },
});
