import { useTranslation } from "react-i18next";
import { ApiError, OfflineError } from "@/api/client";

export function Loading() {
	const { t } = useTranslation();
	return (
		<div className="status" role="status">
			<span className="spinner" aria-hidden="true" />
			<span className="visually-hidden">{t("common.loading")}</span>
		</div>
	);
}

interface ErrorStateProps {
	error: unknown;
	onRetry?: () => void;
	/** The message for an offline device, when the screen has a better one. */
	offlineMessage?: string;
}

export function ErrorState({
	error,
	onRetry,
	offlineMessage,
}: ErrorStateProps) {
	const { t } = useTranslation();
	const message =
		error instanceof OfflineError
			? (offlineMessage ?? t("errors.offline"))
			: error instanceof ApiError && error.status === 404
				? t("errors.notFound")
				: t("errors.server");
	return (
		<div className="status" role="alert">
			<p className="status__message">{message}</p>
			{onRetry ? (
				<button
					type="button"
					className="button button--secondary"
					onClick={onRetry}
				>
					{t("common.retry")}
				</button>
			) : null}
		</div>
	);
}
