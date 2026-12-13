import type { ReactNode } from "react";
import { Link } from "react-router";
import { Icon, type IconName } from "@/components/Icon";

interface TopBarProps {
	to: string;
	label: string;
	icon?: IconName;
	title?: string;
	children?: ReactNode;
}

/** The bar of a screen reached from another: a way back, and an optional title. */
export function TopBar({
	to,
	label,
	icon = "back",
	title,
	children,
}: TopBarProps) {
	return (
		<div className="top-bar">
			<Link to={to} className="icon-button" aria-label={label}>
				<Icon name={icon} size={22} />
			</Link>
			{title ? <h1 className="top-bar__title">{title}</h1> : null}
			{children}
		</div>
	);
}
