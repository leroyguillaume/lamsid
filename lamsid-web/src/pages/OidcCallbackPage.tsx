import { useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Loading } from "@/components/Status";
import type { SignInRedirect } from "@/session/guards";
import {
	failureOf,
	type OidcFailure,
	readAnswer,
	takeDestination,
} from "@/session/oidc";
import { useSession } from "@/session/SessionProvider";

/** Where the provider sends the browser back: turns its answer into a session. */
export function OidcCallbackPage() {
	const { state, signInWithOidc } = useSession();
	const [params] = useSearchParams();
	const navigate = useNavigate();
	const started = useRef(false);

	useEffect(() => {
		// The session check of the app's start must not answer after the sign-in,
		// or its 401 would sign the user out; and a code serves once.
		if (state.status === "loading" || started.current) {
			return;
		}
		started.current = true;
		const from = takeDestination();
		const fail = (failure: OidcFailure) => {
			const redirect: SignInRedirect = { from, failure };
			navigate("/sign-in", { replace: true, state: redirect });
		};
		const answer = readAnswer(params);
		if (typeof answer === "string") {
			fail(answer);
			return;
		}
		signInWithOidc(answer).then(
			() => navigate(from, { replace: true }),
			(cause: unknown) => fail(failureOf(cause)),
		);
	}, [state.status, params, navigate, signInWithOidc]);

	return <Loading />;
}
