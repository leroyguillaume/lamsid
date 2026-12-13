import { Navigate, Outlet, useLocation } from "react-router";
import type { Role } from "@/api/types";
import { OfflineBanner } from "@/components/OfflineBanner";
import { Loading } from "@/components/Status";
import { OfflineProvider } from "@/offline/OfflineProvider";
import { hasRole } from "@/session/roles";
import { useSession, useUser } from "@/session/SessionProvider";

export interface SignInRedirect {
	from?: string;
}

/** The signed-in part of the app; anyone else goes to the sign-in page. */
export function RequireSession() {
	const { state } = useSession();
	const location = useLocation();
	if (state.status === "loading") {
		return <Loading />;
	}
	if (state.status === "signedOut") {
		const redirect: SignInRedirect = {
			from: `${location.pathname}${location.search}`,
		};
		return <Navigate to="/sign-in" replace state={redirect} />;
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
