import { type FormEvent, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useSearchParams } from "react-router";
import { ApiError, api, apiUrl, call, OfflineError } from "@/api/client";
import { logger } from "@/lib/logger";
import { useSession } from "@/session/SessionProvider";

interface AuthPageProps {
	mode: "signIn" | "signUp";
}

export function AuthPage({ mode }: AuthPageProps) {
	const { t } = useTranslation();
	const { signIn, signUp } = useSession();
	const location = useLocation();
	const [searchParams] = useSearchParams();
	const ids = {
		email: useId(),
		password: useId(),
		hint: useId(),
		error: useId(),
	};
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState<string | undefined>(() =>
		searchParams.get("error") === "google" ? t("auth.googleFailed") : undefined,
	);
	const [busy, setBusy] = useState(false);
	const [google, setGoogle] = useState(false);
	const isSignUp = mode === "signUp";

	useEffect(() => {
		let cancelled = false;
		call(api.GET("/v1/auth/methods"))
			.then((methods) => {
				if (!cancelled) {
					setGoogle(methods.google);
				}
			})
			.catch((cause: unknown) => {
				logger.info("auth.methods.unavailable", { reason: String(cause) });
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const errorMessage = (cause: unknown): string => {
		if (cause instanceof OfflineError) {
			return t("errors.offline");
		}
		if (cause instanceof ApiError) {
			if (cause.is("invalid_credentials")) {
				return t("auth.invalidCredentials");
			}
			if (cause.is("email_taken")) {
				return t("auth.emailTaken");
			}
			if (cause.is("validation_failed")) {
				return t("auth.invalid");
			}
			if (cause.is("email_delivery_failed")) {
				return t("verifyEmail.notSent");
			}
		}
		return t("errors.server");
	};

	const submit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setBusy(true);
		setError(undefined);
		try {
			await (isSignUp ? signUp : signIn)({ email: email.trim(), password });
		} catch (cause) {
			setError(errorMessage(cause));
			setBusy(false);
		}
	};

	return (
		<main className="auth">
			<img className="auth__logo" src="/logo.svg" alt="" />
			<h1 className="auth__title">
				{t(isSignUp ? "auth.signUpTitle" : "auth.signInTitle")}
			</h1>
			<form className="form" onSubmit={submit}>
				<div className="field">
					<label htmlFor={ids.email}>{t("auth.email")}</label>
					<input
						id={ids.email}
						type="email"
						autoComplete="email"
						required
						maxLength={254}
						value={email}
						onChange={(event) => setEmail(event.target.value)}
						{...(error ? { "aria-describedby": ids.error } : {})}
					/>
				</div>
				<div className="field">
					<label htmlFor={ids.password}>{t("auth.password")}</label>
					<input
						id={ids.password}
						type="password"
						autoComplete={isSignUp ? "new-password" : "current-password"}
						required
						minLength={isSignUp ? 8 : 1}
						maxLength={128}
						value={password}
						onChange={(event) => setPassword(event.target.value)}
						{...(isSignUp ? { "aria-describedby": ids.hint } : {})}
					/>
					{isSignUp ? (
						<span id={ids.hint} className="field__hint">
							{t("auth.passwordHint")}
						</span>
					) : null}
				</div>
				{error ? (
					<p id={ids.error} className="form__error" role="alert">
						{error}
					</p>
				) : null}
				<button
					type="submit"
					className="button button--primary"
					disabled={busy}
				>
					{t(isSignUp ? "auth.signUp" : "auth.signIn")}
				</button>
			</form>
			{google ? (
				<a
					className="button button--secondary"
					href={apiUrl("/v1/auth/google")}
				>
					{t("auth.withGoogle")}
				</a>
			) : null}
			<Link
				className="auth__switch"
				to={isSignUp ? "/sign-in" : "/sign-up"}
				state={location.state}
			>
				{t(isSignUp ? "auth.toSignIn" : "auth.toSignUp")}
			</Link>
		</main>
	);
}
