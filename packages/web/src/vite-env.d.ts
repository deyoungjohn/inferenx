/// <reference types="vite/client" />

declare module "virtual:docs-index" {
  const pages: import("../docs-plugin").DocsPageInfo[];
  export default pages;
}
