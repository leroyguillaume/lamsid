import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";
import { ApiError, api, call, onUnauthorized } from "@/api/client";
import type { User } from "@/api/types";
import { logger } from "@/lib/logger";
import { clearLocalData } from "@/offline/db";
import type { OidcAnswer } from "@/session/oidc";
import { readStoredUser, writeStoredUser } from "@/session/storedUser";

export type SessionState =
	| { status: "loading" }
	| { status: "signedOut" }
	| { status: "signedIn"; user: User };

export interface Credentials {
	email: string;
	password: string;
}

interface SessionContextValue {
	state: SessionState;
	signIn: (credentials: Credentials) => Promise<void>;
	signUp: (credentials: Credentials) => Promise<void>;
	signInWithOidc: (answer: OidcAnswer) => Promise<void>;
	verifyEmail: (code: string) => Promise<void>;
	sendVerificationCode: () => Promise<void>;
	signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | undefined>(
	undefined,
);

export function SessionProvider({ children }: { children: ReactNode }) {
	const [state, setState] = useState<SessionState>({ status: "loading" });

	const signedIn = useCallback((user: User) => {
		writeStoredUser(user);
		setState({ status: "signedIn", user });
	}, []);

	const signedOut = useCallback(() => {
		writeStoredUser(undefined);
		setState({ status: "signedOut" });
	}, []);

	useEffect(() => {
		let cancelled = false;
		call(api.GET("/v1/users/me"))
			.then((user) => {
				if (!cancelled) {
					signedIn(user);
				}
			})
			.catch((error: unknown) => {
				if (cancelled) {
					return;
				}
				const stored = readStoredUser();
				if (!(error instanceof ApiError && error.status === 401) && stored) {
					logger.info("session.offline", { reason: String(error) });
					setState({ status: "signedIn", user: stored });
				} else {
					signedOut();
				}
			});
		return () => {
			cancelled = true;
		};
	}, [signedIn, signedOut]);

	useEffect(() => onUnauthorized(signedOut), [signedOut]);

	const signIn = useCallback(
		async (credentials: Credentials) => {
			const session = await call(
				api.POST("/v1/sessions", { body: credentials }),
			);
			signedIn(session.user);
		},
		[signedIn],
	);

	const signUp = useCallback(
		async (credentials: Credentials) => {
			signedIn(await call(api.POST("/v1/users", { body: credentials })));
		},
		[signedIn],
	);

	const signInWithOidc = useCallback(
		async (answer: OidcAnswer) => {
			const session = await call(
				api.POST("/v1/oidc-sessions", { body: answer }),
			);
			signedIn(session.user);
		},
		[signedIn],
	);

	const verifyEmail = useCallback(
		async (code: string) => {
			signedIn(
				await call(
					api.PUT("/v1/users/me/email-verification", { body: { code } }),
				),
			);
		},
		[signedIn],
	);

	const sendVerificationCode = useCallback(async () => {
		await call(api.POST("/v1/users/me/email-verification-codes"));
	}, []);

	// Offline, the cookie would outlive the local sign-out and sign the user
	// back in on the next start: the call must reach the API first.
	const signOut = useCallback(async () => {
		await call(api.DELETE("/v1/sessions/current"));
		await clearLocalData();
		signedOut();
	}, [signedOut]);

	const value = useMemo(
		() => ({
			state,
			signIn,
			signUp,
			signInWithOidc,
			verifyEmail,
			sendVerificationCode,
			signOut,
		}),
		[
			state,
			signIn,
			signUp,
			signInWithOidc,
			verifyEmail,
			sendVerificationCode,
			signOut,
		],
	);
	return (
		<SessionContext.Provider value={value}>{children}</SessionContext.Provider>
	);
}

export function useSession(): SessionContextValue {
	const value = useContext(SessionContext);
	if (!value) {
		throw new Error("useSession outside SessionProvider");
	}
	return value;
}

/** The signed-in user, inside a route that requires one. */
export function useUser(): User {
	const { state } = useSession();
	if (state.status !== "signedIn") {
		throw new Error("useUser outside a signed-in route");
	}
	return state.user;
}
