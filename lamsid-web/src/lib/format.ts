/** A size in bytes, in the unit that keeps it readable: `17 Mo`, `850 ko`. */
export function formatBytes(bytes: number, language: string): string {
	const [unit, value] =
		bytes >= 1_000_000
			? (["megabyte", bytes / 1_000_000] as const)
			: (["kilobyte", bytes / 1_000] as const);
	return new Intl.NumberFormat(language, {
		style: "unit",
		unit,
		maximumFractionDigits: value < 10 ? 1 : 0,
	}).format(value);
}

const ARABIC = /\p{Script=Arabic}/u;

/** Whether a text is written in Arabic script, and so needs the Arabic font and right-to-left. */
export function isArabic(text: string): boolean {
	return ARABIC.test(text);
}
