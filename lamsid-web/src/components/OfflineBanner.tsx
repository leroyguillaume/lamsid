import { useTranslation } from "react-i18next";
import { Icon } from "@/components/Icon";
import { useOffline } from "@/offline/OfflineProvider";

/** Says the device is offline, and how many results wait to be sent. */
export function OfflineBanner() {
	const { t } = useTranslation();
	const { online, pendingCount } = useOffline();
	if (online && pendingCount === 0) {
		return null;
	}
	return (
		<div className="offline-banner" role="status">
			{online ? null : (
				<>
					<Icon name="offline" size={18} />
					<span>{t("status.offline")}</span>
				</>
			)}
			{pendingCount > 0 ? (
				<span className="offline-banner__pending">
					{t("status.pending", { count: pendingCount })}
				</span>
			) : null}
		</div>
	);
}
