import { useTranslation } from "react-i18next";
import { Link } from "react-router";

export function NotFoundPage() {
	const { t } = useTranslation();
	return (
		<main className="status">
			<h1 className="page-title">{t("notFound.title")}</h1>
			<Link to="/" className="button button--secondary">
				{t("notFound.home")}
			</Link>
		</main>
	);
}
