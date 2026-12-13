import { act, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { vi } from "vitest";
import { App } from "@/App";
import type { CoursePackage, User } from "@/api/types";
import { SessionProvider } from "@/session/SessionProvider";
import { addUser, type FakeApi } from "@/test/fakeApi";

/** Renders the whole app at `path`, as a browser would open it. */
export function renderApp(path = "/") {
	const user = userEvent.setup();
	const view = render(
		<MemoryRouter initialEntries={[path]}>
			<SessionProvider>
				<App />
			</SessionProvider>
		</MemoryRouter>,
	);
	return { user, ...view };
}

/** A signed-in learner: the browser holds their session cookie. */
export function signedIn(fake: FakeApi, role: User["role"] = "user"): User {
	const user = addUser(
		fake,
		"amine@example.org",
		"correct horse battery",
		role,
	);
	fake.session = user;
	return user;
}

export function publish(fake: FakeApi, ...courses: CoursePackage[]): void {
	fake.courses.push(...courses);
}

/** Switches the device's network on or off, as the browser reports it. */
export function setOnline(online: boolean): void {
	vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
	act(() => {
		window.dispatchEvent(new Event(online ? "online" : "offline"));
	});
}
