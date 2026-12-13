import type { VitePWAOptions } from "vite-plugin-pwa";
import { fr } from "./src/i18n/fr.ts";

export const THEME_COLOR = "#0b5d46";
export const BACKGROUND_COLOR = "#f4f6f2";

export const pwaOptions: Partial<VitePWAOptions> = {
	registerType: "autoUpdate",
	injectRegister: "script-defer",
	pwaAssets: { config: true },
	manifest: {
		name: fr.app.name,
		short_name: fr.app.name,
		description: fr.app.description,
		lang: "fr",
		start_url: "/",
		scope: "/",
		display: "standalone",
		theme_color: THEME_COLOR,
		background_color: BACKGROUND_COLOR,
	},
	workbox: {
		globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2}"],
		navigateFallback: "/index.html",
		navigateFallbackDenylist: [/^\/api(\/|$)/, /^\/healthz$/],
	},
};
