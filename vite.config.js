import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => ({
  optimizeDeps: {
    include: [
      "react",
      "react-dom/client",
      "@uiw/react-md-editor",
      "@uiw/react-md-editor/commands-cn",
    ],
  },
  server: {
    proxy: {
      "^/api/(health|notebooks|notes|chat|quiz|sources|settings)(/|\\?|$)": {
        target:
          loadEnv(mode, process.cwd(), "HCC_").HCC_API_URL ||
          "http://127.0.0.1:5180",
        configure(proxy) {
          proxy.on("proxyReq", (req) => {
            req.removeHeader("cookie");
            req.removeHeader("authorization");
          });
        },
      },
    },
  },
}));
