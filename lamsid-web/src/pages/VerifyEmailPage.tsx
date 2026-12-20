import { type FormEvent, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, OfflineError } from "@/api/client";
import { useSession, useUser } from "@/session/SessionProvider";

/** How long the resend button stays off after a code is sent, as the API allows one a minute. */
const RESEND_DELAY_MS = 60_000;

export function VerifyEmailPage() {
	const { t } = useTranslation();
	const { verifyEmail, sendVerificationCode, signOut } = useSession();
	const user = useUser();
	const ids = { code: useId(), error: useId() };
	const [code, setCode] = useState("");
	const [error, setError] = useState<string>();
	const [resent, setResent] = useState(false);
	const [busy, setBusy] = useState(false);
	const [resendLocked, setResendLocked] = useState(false);

	useEffect(() => {
		if (!resendLocked) {
			return;
		}
		const timer = setTimeout(() => setResendLocked(false), RESEND_DELAY_MS);
		return () => clearTimeout(timer);
	}, [resendLocked]);

	const errorMessage = (cause: unknown): string => {
		if (cause instanceof OfflineError) {
			return t("errors.offline");
		}
		if (cause instanceof ApiError) {
			if (
				cause.is("verification_code_invalid") ||
				cause.is("validation_failed")
			) {
				return t("verifyEmail.invalid");
			}
			if (cause.is("verification_code_expired")) {
				return t("verifyEmail.expired");
			}
			if (cause.is("too_many_requests")) {
				return t("verifyEmail.tooSoon");
			}
			if (cause.is("email_delivery_failed")) {
				return t("verifyEmail.notSent");
			}
		}
		return t("errors.server");
	};

	const run = async (action: () => Promise<void>) => {
		setBusy(true);
		setError(undefined);
		setResent(false);
		try {
			await action();
		} catch (cause) {
			setError(errorMessage(cause));
		} finally {
			setBusy(false);
		}
	};

	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		void run(() => verifyEmail(code.replace(/\s/g, "")));
	};

	const resend = () =>
		run(async () => {
			await sendVerificationCode();
			setResent(true);
			setResendLocked(true);
		});

	return (
		<main className="auth">
			<img className="auth__logo" src="/logo.svg" alt="" />
			<h1 className="auth__title">{t("verifyEmail.title")}</h1>
			<p>{t("verifyEmail.sentTo", { email: user.email })}</p>
			<form className="form" onSubmit={submit}>
				<div className="field">
					<label htmlFor={ids.code}>{t("verifyEmail.code")}</label>
					<input
						id={ids.code}
						type="text"
						inputMode="numeric"
						autoComplete="one-time-code"
						required
						pattern="\s*(\d\s*){6}"
						maxLength={12}
						value={code}
						onChange={(event) => setCode(event.target.value)}
						{...(error ? { "aria-describedby": ids.error } : {})}
					/>
				</div>
				{error ? (
					<p id={ids.error} className="form__error" role="alert">
						{error}
					</p>
				) : null}
				{resent ? <p role="status">{t("verifyEmail.resent")}</p> : null}
				<button
					type="submit"
					className="button button--primary"
					disabled={busy}
				>
					{t("verifyEmail.submit")}
				</button>
				<button
					type="button"
					className="button button--secondary"
					disabled={busy || resendLocked}
					onClick={resend}
				>
					{t("verifyEmail.resend")}
				</button>
			</form>
			<button
				type="button"
				className="button button--ghost"
				onClick={() => void run(signOut)}
			>
				{t("profile.signOut")}
			</button>
		</main>
	);
}
