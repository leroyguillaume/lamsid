import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "@/api/client";
import { leaveTo } from "@/lib/leave";
import { useResource } from "@/lib/useResource";
import { failureOf, rememberDestination } from "@/session/oidc";

interface OidcButtonProps {
	/** Where the user goes once signed in. */
	from: string | undefined;
	onFailure: (message: string | undefined) => void;
}

/** Signs in with the server's OpenID Connect provider; nothing when it has none. */
export function OidcButton({ from, onFailure }: OidcButtonProps) {
	const { t } = useTranslation();
	const options = useResource(
		useCallback(() => call(api.GET("/v1/sign-in-options")), []),
	);
	const [busy, setBusy] = useState(false);

	if (options.status !== "ready" || !options.data.oidc) {
		return null;
	}

	const start = async () => {
		setBusy(true);
		onFailure(undefined);
		try {
			const { authorizationUrl } = await call(api.POST("/v1/oidc-sign-ins"));
			rememberDestination(from);
			leaveTo(authorizationUrl);
		} catch (cause) {
			onFailure(t(failureOf(cause)));
		} finally {
			// The browser's back button may bring this very page back.
			setBusy(false);
		}
	};

	return (
		<button
			type="button"
			className="button button--secondary"
			disabled={busy}
			onClick={() => void start()}
		>
			{t("auth.oidc.continue", { provider: options.data.oidc.providerName })}
		</button>
	);
}
