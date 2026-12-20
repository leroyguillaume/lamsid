import { Navigate, Route, Routes } from "react-router";
import { AdminHome } from "@/pages/admin/AdminHome";
import { CourseEditorPage } from "@/pages/admin/CourseEditorPage";
import { CourseListPage } from "@/pages/admin/CourseListPage";
import { CourseOverview } from "@/pages/admin/CourseOverview";
import { LessonEditor } from "@/pages/admin/LessonEditor";
import { NewCoursePage } from "@/pages/admin/NewCoursePage";
import { QuizEditor } from "@/pages/admin/QuizEditor";
import { SectionEditor } from "@/pages/admin/SectionEditor";
import { UsersPage } from "@/pages/admin/UsersPage";
import { RequireRole } from "@/session/guards";

/** The admin space, online only: courses for every admin, users for the super admin. */
export function AdminPage() {
	return (
		<div className="admin">
			<Routes>
				<Route element={<AdminHome />}>
					<Route index element={<CourseListPage />} />
					<Route path="courses/new" element={<NewCoursePage />} />
					<Route
						element={<RequireRole minimum="super_admin" fallback="/admin" />}
					>
						<Route path="users" element={<UsersPage />} />
					</Route>
				</Route>
				<Route path="courses/:courseId" element={<CourseEditorPage />}>
					<Route index element={<CourseOverview />} />
					<Route path="sections/:sectionId" element={<SectionEditor />} />
					<Route path="sections/:sectionId/quiz" element={<QuizEditor />} />
					<Route path="lessons/:lessonId" element={<LessonEditor />} />
				</Route>
				<Route path="*" element={<Navigate to="/admin" replace />} />
			</Routes>
		</div>
	);
}
