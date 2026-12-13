import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { OfflineError } from "@/api/client";
import type { Badge } from "@/api/types";
import { Icon, type IconName } from "@/components/Icon";
import { ErrorState, Loading } from "@/components/Status";
import { useLearnerState } from "@/data/hooks";
import { localDate } from "@/learning/dates";
import { currentStreak, localGamification } from "@/learning/progress";
import { formatBytes } from "@/lib/format";
import { useOffline } from "@/offline/OfflineProvider";
import { useSession, useUser } from "@/session/SessionProvider";

const BADGE_ICONS: Record<Badge, IconName> = {
	first_section_passed: "flag",
	first_course_completed: "book",
	ten_sections_passed: "star",
	seven_day_streak: "flame",
	thirty_day_streak: "flame",
};

function SignOut() {
	const { t } = useTranslation();
	const { signOut } = useSession();
	const { pendingCount } = useOffline();
	const [confirming, setConfirming] = useState(false);
	const [error, setError] = useState<string>();

	const run = async () => {
		setError(undefined);
		try {
			await signOut();
		} catch (cause) {
			setError(
				t(cause instanceof OfflineError ? "errors.offline" : "errors.server"),
			);
		}
	};

	if (confirming) {
		return (
			<div
				className="card confirm"
				role="alertdialog"
				aria-labelledby="sign-out-question"
			>
				<p id="sign-out-question">
					{t("profile.signOutPending", { count: pendingCount })}
				</p>
				<div className="confirm__actions">
					<button
						type="button"
						className="button button--ghost"
						onClick={() => setConfirming(false)}
					>
						{t("profile.cancel")}
					</button>
					<button
						type="button"
						className="button button--danger"
						onClick={() => void run()}
					>
						{t("profile.signOut")}
					</button>
				</div>
				{error ? (
					<p className="form__error" role="alert">
						{error}
					</p>
				) : null}
			</div>
		);
	}
	return (
		<div className="sign-out">
			<button
				type="button"
				className="button button--ghost button--block"
				onClick={() => (pendingCount > 0 ? setConfirming(true) : void run())}
			>
				{t("profile.signOut")}
			</button>
			{error ? (
				<p className="form__error" role="alert">
					{error}
				</p>
			) : null}
		</div>
	);
}

export function ProfilePage() {
	const { t, i18n } = useTranslation();
	const user = useUser();
	const learner = useLearnerState();
	const { packages } = useOffline();

	if (learner.status === "loading") {
		return <Loading />;
	}
	if (learner.status === "error") {
		return <ErrorState error={learner.error} onRetry={learner.reload} />;
	}

	const gamification = localGamification(learner.data);
	const streak = currentStreak(gamification.streak, localDate(new Date()));
	const awarded = gamification.badges.filter((b) => b.awardedAt).length;
	const stored = [...packages.values()];
	const storedBytes = stored.reduce((sum, p) => sum + p.byteSize, 0);

	return (
		<>
			<header className="profile-header">
				<span className="avatar" aria-hidden="true">
					{user.email.charAt(0).toUpperCase()}
				</span>
				<h1 className="profile-header__email">{user.email}</h1>
			</header>
			<main className="page">
				<div className="stat-row">
					<div className="card stat">
						<p className="stat__value">
							<Icon name="flame" />
							{streak}
						</p>
						<p className="stat__caption">{t("profile.streakCaption")}</p>
					</div>
					<div className="card stat">
						<p className="stat__value">
							{new Intl.NumberFormat(i18n.language).format(gamification.xp)}
						</p>
						<p className="stat__caption">{t("profile.xp")}</p>
					</div>
					<div className="card stat">
						<p className="stat__value">{gamification.completedCourses}</p>
						<p className="stat__caption">
							{t("profile.coursesCompleted", {
								count: gamification.completedCourses,
							})}
						</p>
					</div>
				</div>
				<section className="group">
					<h2 className="group__title">
						{t("profile.badges", {
							awarded,
							total: gamification.badges.length,
						})}
					</h2>
					<ul className="badge-grid">
						{gamification.badges.map(({ badge, awardedAt }) => (
							<li key={badge} className="badge-grid__item">
								<span
									className={
										awardedAt ? "badge-icon" : "badge-icon badge-icon--locked"
									}
									aria-hidden="true"
								>
									<Icon
										name={awardedAt ? BADGE_ICONS[badge] : "lock"}
										size={24}
									/>
								</span>
								<span
									className={
										awardedAt ? "badge-grid__name" : "badge-grid__name muted"
									}
								>
									{t(`badges.${badge}`)}
									{awardedAt ? null : (
										<span className="visually-hidden">
											{t("profile.badgeLocked")}
										</span>
									)}
								</span>
							</li>
						))}
					</ul>
				</section>
				<Link to="/downloads" className="card row-link row-link--card">
					<Icon name="download" />
					<span className="row-link__label">{t("downloads.title")}</span>
					{stored.length > 0 ? (
						<span className="muted">
							{t("downloads.summary", {
								count: stored.length,
								size: formatBytes(storedBytes, i18n.language),
							})}
						</span>
					) : null}
					<Icon name="chevron" />
				</Link>
				<SignOut />
			</main>
		</>
	);
}
