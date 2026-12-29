import { Route, Routes } from "react-router";
import { AppShell } from "@/components/AppShell";
import { AdminPage } from "@/pages/AdminPage";
import { AuthPage } from "@/pages/AuthPage";
import { CataloguePage } from "@/pages/CataloguePage";
import { CategoryPage } from "@/pages/CategoryPage";
import { CoursePage } from "@/pages/CoursePage";
import { DailyQuizPage } from "@/pages/DailyQuizPage";
import { DownloadsPage } from "@/pages/DownloadsPage";
import { LessonPage } from "@/pages/LessonPage";
import { NotFoundPage } from "@/pages/NotFoundPage";
import { OidcCallbackPage } from "@/pages/OidcCallbackPage";
import { ProfilePage } from "@/pages/ProfilePage";
import { QuizPage } from "@/pages/QuizPage";
import { VerifyEmailPage } from "@/pages/VerifyEmailPage";
import {
	GuestOnly,
	RequireRole,
	RequireSession,
	RequireUnverifiedEmail,
} from "@/session/guards";

/** Every route of the app; the router and the session come from the caller. */
export function App() {
	return (
		<Routes>
			<Route element={<GuestOnly />}>
				<Route path="/sign-in" element={<AuthPage mode="signIn" />} />
				<Route path="/sign-up" element={<AuthPage mode="signUp" />} />
			</Route>
			<Route path="/oidc/callback" element={<OidcCallbackPage />} />
			<Route element={<RequireUnverifiedEmail />}>
				<Route path="/verify-email" element={<VerifyEmailPage />} />
			</Route>
			<Route element={<RequireSession />}>
				<Route element={<AppShell />}>
					<Route index element={<CataloguePage />} />
					<Route path="/categories/:category" element={<CategoryPage />} />
					<Route path="/profile" element={<ProfilePage />} />
					<Route element={<RequireRole minimum="admin" />}>
						<Route path="/admin/*" element={<AdminPage />} />
					</Route>
				</Route>
				<Route path="/courses/:courseId" element={<CoursePage />} />
				<Route path="/lessons/:lessonId" element={<LessonPage />} />
				<Route path="/sections/:sectionId/quiz" element={<QuizPage />} />
				<Route
					path="/categories/:category/daily-quiz"
					element={<DailyQuizPage />}
				/>
				<Route path="/downloads" element={<DownloadsPage />} />
			</Route>
			<Route path="*" element={<NotFoundPage />} />
		</Routes>
	);
}
