import { Navigate, Outlet, useLocation } from "react-router";
import type { Role } from "@/api/types";
import { OfflineBanner } from "@/components/OfflineBanner";
import { Loading } from "@/components/Status";
import { OfflineProvider } from "@/offline/OfflineProvider";
import type { OidcFailure } from "@/session/oidc";
import { hasRole } from "@/session/roles";
import { useSession, useUser } from "@/session/SessionProvider";

export interface SignInRedirect {
	from?: string;
	/** Why a sign-in with the provider came back without a session. */
	failure?: OidcFailure;
}

/**
 * The signed-in part of the app; anyone else goes to the sign-in page, and an
 * account whose email is not verified to the verification page.
 */
export function RequireSession() {
	const { state } = useSession();
	const location = useLocation();
	if (state.status === "loading") {
		return <Loading />;
	}
	if (state.status === "signedOut" || !state.user.emailVerifiedAt) {
		const redirect: SignInRedirect = {
			from: `${location.pathname}${location.search}`,
		};
		const to = state.status === "signedOut" ? "/sign-in" : "/verify-email";
		return <Navigate to={to} replace state={redirect} />;
	}
	return (
		<OfflineProvider>
			<OfflineBanner />
			<Outlet />
		</OfflineProvider>
	);
}

/** The sign-in and sign-up pages: once signed in, the user goes where they were headed. */
export function GuestOnly() {
	const { state } = useSession();
	const location = useLocation();
	if (state.status === "loading") {
		return <Loading />;
	}
	if (state.status === "signedIn") {
		const from = (location.state as SignInRedirect | null)?.from;
		return <Navigate to={from ?? "/"} replace />;
	}
	return <Outlet />;
}

/** The email verification page: for a signed-in account whose email is not verified yet. */
export function RequireUnverifiedEmail() {
	const { state } = useSession();
	const location = useLocation();
	if (state.status === "loading") {
		return <Loading />;
	}
	if (state.status === "signedOut") {
		return <Navigate to="/sign-in" replace />;
	}
	if (state.user.emailVerifiedAt) {
		const from = (location.state as SignInRedirect | null)?.from;
		return <Navigate to={from ?? "/"} replace />;
	}
	return <Outlet />;
}

interface RequireRoleProps {
	minimum: Role;
	/** Where anyone below goes: the catalogue unless set. */
	fallback?: string;
}

/** Routes for the `minimum` role and above. */
export function RequireRole({ minimum, fallback = "/" }: RequireRoleProps) {
	const user = useUser();
	return hasRole(user.role, minimum) ? (
		<Outlet />
	) : (
		<Navigate to={fallback} replace />
	);
}
