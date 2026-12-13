import { defineConfig, devices } from "@playwright/test";
import { env } from "./e2e/support/env.ts";

export default defineConfig({
	testDir: "e2e",
	// The journeys share one stack and its catalogue: one at a time.
	workers: 1,
	fullyParallel: false,
	forbidOnly: !!process.env.CI,
	reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
	timeout: 60_000,
	expect: { timeout: 10_000 },
	use: {
		baseURL: env.baseUrl,
		locale: "fr-FR",
		actionTimeout: 10_000,
		trace: "retain-on-failure",
		permissions: ["microphone"],
	},
	projects: [
		{
			name: "chromium",
			use: {
				...devices["Pixel 7"],
				launchOptions: {
					args: [
						"--use-fake-device-for-media-stream",
						"--use-fake-ui-for-media-stream",
					],
				},
			},
		},
	],
});
