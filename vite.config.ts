import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// The window's code. Loaded by Electron from app://lahlah/ (see electron/main.ts), so paths are relative.
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: { outDir: "dist", emptyOutDir: true, target: "chrome140" },
  test: { environment: "node", include: ["tests/**/*.test.ts"] },
});
