import { defineConfig } from "vite";

export default defineConfig({
  base: "/static/react-agenda/",
  build: {
    outDir: "../../src/timetrace/interfaces/api/static/react-agenda",
    emptyOutDir: true,
    // Build the single responsive preview; no Node process in the running daemon.
    target: ["es2022", "safari16.4", "chrome110"],
  },
});
