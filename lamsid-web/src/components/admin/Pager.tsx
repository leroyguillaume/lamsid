import { useTranslation } from "react-i18next";
import { Icon } from "@/components/Icon";

interface PagerProps {
	page: number;
	perPage: number;
	total: number;
	onPage: (page: number) => void;
}

export function Pager({ page, perPage, total, onPage }: PagerProps) {
	const { t } = useTranslation();
	const pages = Math.max(1, Math.ceil(total / perPage));
	if (pages === 1) {
		return null;
	}
	return (
		<nav className="pager" aria-label={t("admin.pager.label")}>
			<button
				type="button"
				className="icon-button"
				aria-label={t("admin.pager.previous")}
				disabled={page <= 1}
				onClick={() => onPage(page - 1)}
			>
				<Icon name="back" />
			</button>
			<span className="pager__position">
				{t("admin.pager.position", { page, pages })}
			</span>
			<button
				type="button"
				className="icon-button"
				aria-label={t("admin.pager.next")}
				disabled={page >= pages}
				onClick={() => onPage(page + 1)}
			>
				<Icon name="chevron" />
			</button>
		</nav>
	);
}
