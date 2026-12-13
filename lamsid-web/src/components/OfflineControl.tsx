import { useTranslation } from "react-i18next";
import type { Course } from "@/api/types";
import { Icon } from "@/components/Icon";
import { ProgressBar } from "@/components/ProgressBar";
import { formatBytes } from "@/lib/format";
import { useOffline } from "@/offline/OfflineProvider";
import { isOutdated } from "@/offline/packages";

interface OfflineControlProps {
	course: Pick<Course, "id" | "packageVersion">;
	/** `wide` fills the row with a labelled button; `compact` fits beside a title. */
	layout?: "wide" | "compact";
}

/** Downloads a course for offline use, shows the download, and offers the update or the removal. */
export function OfflineControl({
	course,
	layout = "wide",
}: OfflineControlProps) {
	const { t, i18n } = useTranslation();
	const {
		online,
		packages,
		downloads,
		failedDownloads,
		download,
		cancelDownload,
		remove,
	} = useOffline();
	const stored = packages.get(course.id);
	const progress = downloads.get(course.id);
	const failed = failedDownloads.has(course.id);

	if (progress) {
		const percent =
			progress.total > 0
				? Math.floor((progress.done * 100) / progress.total)
				: 0;
		return (
			<div className="offline-control">
				<div className="offline-control__body">
					<span className="muted">{t("offline.downloading", { percent })}</span>
					<ProgressBar value={progress.done} max={progress.total} />
				</div>
				<button
					type="button"
					className="icon-button"
					aria-label={t("offline.cancel")}
					onClick={() => cancelDownload(course.id)}
				>
					<Icon name="close" />
				</button>
			</div>
		);
	}

	if (stored) {
		const outdated = isOutdated(stored, course.packageVersion);
		return (
			<div className="offline-control">
				<div className="offline-control__body">
					{outdated ? (
						<span className="offline-control__update">
							{t("course.updateAvailable")}
						</span>
					) : (
						<span className="offline-control__ready">
							<Icon name="check" size={16} />
							{t("offline.downloaded", {
								size: formatBytes(stored.byteSize, i18n.language),
							})}
						</span>
					)}
					{failed ? (
						<span className="form__error" role="alert">
							{t("offline.failed")}
						</span>
					) : null}
				</div>
				{outdated ? (
					<button
						type="button"
						className="button button--secondary button--small"
						disabled={!online}
						onClick={() => void download(course.id)}
					>
						<Icon name="download" />
						{t("offline.update")}
					</button>
				) : null}
				<button
					type="button"
					className="icon-button"
					aria-label={t("offline.remove")}
					onClick={() => void remove(course.id)}
				>
					<Icon name="trash" />
				</button>
			</div>
		);
	}

	return (
		<div className="offline-control">
			<button
				type="button"
				className={`button button--secondary${layout === "compact" ? " button--small" : " button--block"}`}
				disabled={!online}
				onClick={() => void download(course.id)}
			>
				<Icon name="download" />
				{t(layout === "compact" ? "offline.downloadShort" : "offline.download")}
			</button>
			{failed ? (
				<span className="form__error" role="alert">
					{t("offline.failed")}
				</span>
			) : null}
		</div>
	);
}
