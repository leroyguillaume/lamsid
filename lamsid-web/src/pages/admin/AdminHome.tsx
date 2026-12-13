import { useTranslation } from "react-i18next";
import { NavLink, Outlet } from "react-router";
import { hasRole } from "@/session/roles";
import { useUser } from "@/session/SessionProvider";

/** The admin space's front: the list of courses and, for the super admin, of users. */
export function AdminHome() {
	const { t } = useTranslation();
	const user = useUser();
	const tabClass = ({ isActive }: { isActive: boolean }) =>
		isActive ? "tabs__link tabs__link--active" : "tabs__link";
	return (
		<>
			<header className="page-header">
				<h1 className="page-title">{t("admin.title")}</h1>
			</header>
			{hasRole(user.role, "super_admin") ? (
				<nav className="tabs" aria-label={t("admin.nav.label")}>
					<NavLink to="/admin" end className={tabClass}>
						{t("admin.nav.courses")}
					</NavLink>
					<NavLink to="/admin/users" className={tabClass}>
						{t("admin.nav.users")}
					</NavLink>
				</nav>
			) : null}
			<main className="page">
				<Outlet />
			</main>
		</>
	);
}
