import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      // Made-up values. Real secrets only ever live in Cloudflare.
      miniflare: {
        bindings: {
          BOT_TOKEN: "test-token",
          JOIN_CODE: "TestJoinCode1",
          ADMIN_KEY: "test-admin-key-123456",
        },
      },
    }),
  ],
});
