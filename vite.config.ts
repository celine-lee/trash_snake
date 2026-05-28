import { defineConfig } from "vite";

// User site (celine-lee.github.io repo): base: "/"
// Project site (…/trash-snake/): base: "/trash-snake/"
export default defineConfig({
  base: "/",
  root: ".",
  publicDir: "public",
});
