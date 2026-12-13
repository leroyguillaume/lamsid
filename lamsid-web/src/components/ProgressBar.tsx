interface ProgressBarProps {
	value: number;
	max: number;
	size?: "sm" | "md";
}

/** A decorative bar: the figure it shows is always written next to it. */
export function ProgressBar({ value, max, size = "sm" }: ProgressBarProps) {
	const ratio = max > 0 ? Math.min(1, value / max) : 0;
	return (
		<div className={`progress progress--${size}`} aria-hidden="true">
			<div className="progress__fill" style={{ width: `${ratio * 100}%` }} />
		</div>
	);
}
