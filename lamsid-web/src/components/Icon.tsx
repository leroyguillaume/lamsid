import type { ReactNode } from "react";

const PATHS = {
	back: <path d="M15 5l-7 7 7 7" />,
	chevron: <path d="M9 5l7 7-7 7" />,
	close: <path d="M6 6l12 12M18 6L6 18" />,
	check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
	lock: (
		<>
			<rect x="5" y="11" width="14" height="9" rx="2" />
			<path d="M8 11V8a4 4 0 0 1 8 0v3" />
		</>
	),
	unlock: (
		<>
			<rect x="5" y="11" width="14" height="9" rx="2" />
			<path d="M8 11V8a4 4 0 0 1 7.5-2" />
		</>
	),
	download: <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />,
	trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />,
	flame: (
		<path d="M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5 .3 1.6 1.2 2.6 2.5 3 0-3-1-5.5 0-8z" />
	),
	star: (
		<polygon points="12,3 14.8,9 21,9.5 16.2,13.6 17.8,20 12,16.6 6.2,20 7.8,13.6 3,9.5 9.2,9" />
	),
	book: (
		<>
			<path d="M4 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4z" />
			<path d="M20 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z" />
		</>
	),
	user: (
		<>
			<circle cx="12" cy="8" r="4" />
			<path d="M4 21a8 8 0 0 1 16 0" />
		</>
	),
	flag: <path d="M5 21V4h11l-2 4 2 4H5" />,
	offline: (
		<>
			<path d="M3 3l18 18" />
			<path d="M9 6.3A6 6 0 0 1 18 11h.5a3.5 3.5 0 0 1 2 6.4M17 18H7a4 4 0 0 1-1.7-7.6" />
		</>
	),
	shield: <path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z" />,
	plus: <path d="M12 5v14M5 12h14" />,
	up: <path d="M12 19V5M6 11l6-6 6 6" />,
	down: <path d="M12 5v14M6 13l6 6 6-6" />,
	edit: <path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" />,
	upload: <path d="M12 20V9M7 14l5-5 5 5M5 4h14" />,
	mic: (
		<>
			<rect x="9" y="3" width="6" height="11" rx="3" />
			<path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
		</>
	),
	stop: (
		<rect
			x="7"
			y="7"
			width="10"
			height="10"
			rx="1.5"
			fill="currentColor"
			stroke="none"
		/>
	),
	redo: <path d="M4 12a8 8 0 1 0 2.3-5.7L4 8.6M4 4v4.6h4.6" />,
	play: <polygon points="8,5 19,12 8,19" fill="currentColor" stroke="none" />,
	pause: (
		<>
			<rect
				x="7"
				y="5"
				width="3.5"
				height="14"
				fill="currentColor"
				stroke="none"
			/>
			<rect
				x="13.5"
				y="5"
				width="3.5"
				height="14"
				fill="currentColor"
				stroke="none"
			/>
		</>
	),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

interface IconProps {
	name: IconName;
	size?: number;
	/** Set for an icon that carries meaning on its own; decorative otherwise. */
	label?: string;
	/** Its colour; the surrounding text's by default. */
	tone?: "muted" | "primary" | "wrong";
}

export function Icon({ name, size = 20, label, tone }: IconProps) {
	const shared = {
		className: tone ? `icon icon--${tone}` : "icon",
		width: size,
		height: size,
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: 2,
		strokeLinecap: "round",
		strokeLinejoin: "round",
	} as const;
	if (label) {
		return (
			<svg {...shared} role="img" aria-label={label}>
				<title>{label}</title>
				{PATHS[name]}
			</svg>
		);
	}
	return (
		<svg {...shared} aria-hidden="true">
			{PATHS[name]}
		</svg>
	);
}
