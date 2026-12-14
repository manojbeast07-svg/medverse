import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the data comes from the MedVerse XR backend's newest presentation;
// the built page reads it from data/ next to itself.
export default defineConfig({
  plugins: [react()],
  base: "./",
  // One self-contained page (scripts/inline.mjs).
  build: { cssCodeSplit: false, chunkSizeWarningLimit: 4000 },
  server: {
    proxy: {
      "/data": { target: "http://127.0.0.1:8000", rewrite: (path) => `/present/latest${path}` },
      "/api": { target: "http://127.0.0.1:8000" }, // the Omniverse live link
    },
  },
});
