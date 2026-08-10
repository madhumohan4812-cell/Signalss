import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Standard Vite + React setup. No env vars, proxies, or API rewrites are
// configured because this build ships with DEMO data only — see src/App.jsx.
export default defineConfig({
  plugins: [react()],
});
