import { resolve } from "node:path";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
	resolve: {
		alias: {
			"@": resolve(import.meta.dirname, "src"),
		},
	},
	test: {
		globals: true,
		environment: "jsdom",
		exclude: [...configDefaults.exclude, "e2e/**"],
		setupFiles: ["./vitest.node-globals.ts", "./src/test-setup.ts"],
		env: { VITE_LOG_LEVEL: "silent" },
		coverage: {
			provider: "v8",
			include: ["src/**"],
			reporter: ["text", ["text", { file: "summary.txt" }], "html"],
		},
	},
});
