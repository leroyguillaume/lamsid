import { useTranslation } from "react-i18next";
import { NavLink, Outlet } from "react-router";
import { Icon } from "@/components/Icon";
import { hasRole } from "@/session/roles";
import { useUser } from "@/session/SessionProvider";

/** The screens of the bottom navigation: the catalogue, the profile and, for admins, the admin space. */
export function AppShell() {
	const { t } = useTranslation();
	const user = useUser();
	const linkClass = ({ isActive }: { isActive: boolean }) =>
		isActive ? "bottom-nav__link bottom-nav__link--active" : "bottom-nav__link";
	return (
		<div className="shell">
			<Outlet />
			<nav className="bottom-nav" aria-label={t("nav.label")}>
				<NavLink to="/" end className={linkClass}>
					<Icon name="book" />
					{t("nav.courses")}
				</NavLink>
				<NavLink to="/profile" className={linkClass}>
					<Icon name="user" />
					{t("nav.profile")}
				</NavLink>
				{hasRole(user.role, "admin") ? (
					<NavLink to="/admin" className={linkClass}>
						<Icon name="shield" />
						{t("nav.admin")}
					</NavLink>
				) : null}
			</nav>
		</div>
	);
}
