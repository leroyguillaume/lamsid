import { z } from "zod";
import { ApiError, OfflineError } from "@/api/client";

/** What the provider answers with when the user signed in. */
export interface OidcAnswer {
	code: string;
	state: string;
}

/** Why there is no session, as the key of its message. */
export type OidcFailure =
	| "auth.oidc.cancelled"
	| "problems.oidc_sign_in_expired"
	| "auth.oidc.emailTaken"
	| "problems.oidc_email_missing"
	| "problems.oidc_provider_failed"
	| "errors.offline";

const DESTINATION_KEY = "lamsid.oidc.destination";

/** A path of this app: `//host` and `/\host` lead a browser to another site. */
const DestinationSchema = z.string().regex(/^\/(?![/\\])/);

/** Keeps where the user was headed while the browser is at the provider. */
export function rememberDestination(from: string | undefined): void {
	if (from === undefined) {
		sessionStorage.removeItem(DESTINATION_KEY);
	} else {
		sessionStorage.setItem(DESTINATION_KEY, from);
	}
}

/** Where the user was headed, once; the catalogue unless it is a path of this app. */
export function takeDestination(): string {
	const parsed = DestinationSchema.safeParse(
		sessionStorage.getItem(DESTINATION_KEY),
	);
	sessionStorage.removeItem(DESTINATION_KEY);
	return parsed.success ? parsed.data : "/";
}

/** The code and the state of the redirect URL, or why the provider gave none. */
export function readAnswer(params: URLSearchParams): OidcAnswer | OidcFailure {
	const error = params.get("error");
	if (error !== null) {
		return error === "access_denied"
			? "auth.oidc.cancelled"
			: "problems.oidc_provider_failed";
	}
	const code = params.get("code");
	const state = params.get("state");
	return code && state ? { code, state } : "problems.oidc_sign_in_expired";
}

export function failureOf(cause: unknown): OidcFailure {
	if (cause instanceof OfflineError) {
		return "errors.offline";
	}
	if (cause instanceof ApiError) {
		if (cause.is("oidc_sign_in_expired")) {
			return "problems.oidc_sign_in_expired";
		}
		if (cause.is("email_taken")) {
			return "auth.oidc.emailTaken";
		}
		if (cause.is("oidc_email_missing")) {
			return "problems.oidc_email_missing";
		}
	}
	return "problems.oidc_provider_failed";
}
