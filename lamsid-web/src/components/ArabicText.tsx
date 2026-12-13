import type { ElementType } from "react";

export type ArabicSize = "sm" | "md" | "lg" | "display";

interface ArabicTextProps {
	children: string;
	size?: ArabicSize;
	/** The Quran's text, set in a typeface drawn for it. */
	quran?: boolean;
	as?: ElementType;
	className?: string;
}

/** Arabic, vowelled as written: right-to-left, in a typeface that draws the harakat legibly. */
export function ArabicText({
	children,
	size = "md",
	quran = false,
	as: Tag = "span",
	className,
}: ArabicTextProps) {
	const classes = [
		"arabic",
		`arabic--${size}`,
		quran ? "arabic--quran" : "",
		className ?? "",
	]
		.filter(Boolean)
		.join(" ");
	return (
		<Tag lang="ar" dir="rtl" className={classes}>
			{children}
		</Tag>
	);
}
