import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    {
      // Как и wrangler (см. rules в wrangler.jsonc), отдаём .md обычной строкой.
      name: "markdown-as-text",
      transform(code, id) {
        if (!id.endsWith(".md")) return null;
        return { code: `export default ${JSON.stringify(code)};`, map: null };
      },
    },
  ],
});
