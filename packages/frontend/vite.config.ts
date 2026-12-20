import path from "path"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import tailwindcss from "@tailwindcss/vite"

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    // Local dev: /api/* goes to the local API, so the browser sees one origin.
    proxy: {
      "/api": {
        // 127.0.0.1, not localhost: the dev-sign-in API listens on IPv4 only.
        target: "http://127.0.0.1:3000",
        rewrite: (p) => p.replace(/^\/api/, ""),
      },
    },
  },
})
