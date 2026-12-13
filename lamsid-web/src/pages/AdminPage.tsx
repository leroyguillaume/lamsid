import { useTranslation } from "react-i18next";

/** The admin space: reachable by admins only, from the bottom navigation. */
export function AdminPage() {
	const { t } = useTranslation();
	return (
		<>
			<header className="page-header">
				<h1 className="page-title">{t("admin.title")}</h1>
			</header>
			<main className="page" />
		</>
	);
}
