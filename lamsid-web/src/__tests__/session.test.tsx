import { screen, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { fr } from "@/i18n/fr";
import { writeStoredUser } from "@/session/storedUser";
import { addUser, VERIFICATION_CODE } from "@/test/fakeApi";
import { renderApp, signedIn } from "@/test/render";
import { fakeApi } from "@/test/server";

describe("signing in", () => {
	it("sends a signed-out visitor to the sign-in page, then back where they were going", async () => {
		addUser(fakeApi(), "amine@example.org", "correct horse battery");
		const { user } = renderApp("/profile");

		await user.type(
			await screen.findByLabelText(fr.auth.email),
			"Amine@example.org",
		);
		await user.type(
			screen.getByLabelText(fr.auth.password),
			"correct horse battery",
		);
		await user.click(screen.getByRole("button", { name: fr.auth.signIn }));

		expect(
			await screen.findByRole("heading", { name: "amine@example.org" }),
		).toBeInTheDocument();
	});

	it("says when the email or the password is wrong", async () => {
		addUser(fakeApi(), "amine@example.org", "correct horse battery");
		const { user } = renderApp("/sign-in");

		await user.type(
			await screen.findByLabelText(fr.auth.email),
			"amine@example.org",
		);
		await user.type(screen.getByLabelText(fr.auth.password), "wrong password");
		await user.click(screen.getByRole("button", { name: fr.auth.signIn }));

		expect(await screen.findByRole("alert")).toHaveTextContent(
			fr.auth.invalidCredentials,
		);
	});
});

async function signUp(user: UserEvent): Promise<void> {
	await user.type(
		await screen.findByLabelText(fr.auth.email),
		"yasmine@example.org",
	);
	await user.type(screen.getByLabelText(fr.auth.password), "une phrase longue");
	await user.click(screen.getByRole("button", { name: fr.auth.signUp }));
}

describe("signing up", () => {
	it("asks for the code emailed to the new account, then opens the catalogue", async () => {
		const { user } = renderApp("/sign-up");
		await signUp(user);

		expect(
			await screen.findByRole("heading", { name: fr.verifyEmail.title }),
		).toBeInTheDocument();
		expect(
			screen.getByText(
				fr.verifyEmail.sentTo.replace("{{email}}", "yasmine@example.org"),
			),
		).toBeInTheDocument();
		await user.type(
			screen.getByLabelText(fr.verifyEmail.code),
			VERIFICATION_CODE,
		);
		await user.click(
			screen.getByRole("button", { name: fr.verifyEmail.submit }),
		);

		expect(
			await screen.findByRole("heading", {
				level: 1,
				name: fr.catalogue.title,
			}),
		).toBeInTheDocument();
		expect(fakeApi().session?.email).toBe("yasmine@example.org");
		expect(fakeApi().session?.emailVerifiedAt).toBeTruthy();
	});

	it("says when the code is wrong", async () => {
		const { user } = renderApp("/sign-up");
		await signUp(user);

		await user.type(
			await screen.findByLabelText(fr.verifyEmail.code),
			"000000",
		);
		await user.click(
			screen.getByRole("button", { name: fr.verifyEmail.submit }),
		);

		expect(await screen.findByRole("alert")).toHaveTextContent(
			fr.verifyEmail.invalid,
		);
	});

	it("sends a new code on request, then holds the button for a minute", async () => {
		const { user } = renderApp("/sign-up");
		await signUp(user);

		const resend = await screen.findByRole("button", {
			name: fr.verifyEmail.resend,
		});
		await user.click(resend);

		expect(await screen.findByRole("status")).toHaveTextContent(
			fr.verifyEmail.resent,
		);
		expect(fakeApi().codesSent).toBe(2);
		expect(resend).toBeDisabled();
	});

	it("says when a new code was asked for too soon", async () => {
		const { user } = renderApp("/sign-up");
		await signUp(user);
		fakeApi().nextCodeProblem = "too_many_requests";

		await user.click(
			await screen.findByRole("button", { name: fr.verifyEmail.resend }),
		);

		expect(await screen.findByRole("alert")).toHaveTextContent(
			fr.verifyEmail.tooSoon,
		);
	});

	it("sends a verified account away from the verification page", async () => {
		signedIn(fakeApi());
		renderApp("/verify-email");

		expect(
			await screen.findByRole("heading", {
				level: 1,
				name: fr.catalogue.title,
			}),
		).toBeInTheDocument();
	});

	it("keeps an unverified account on the verification page", async () => {
		addUser(fakeApi(), "amine@example.org", "x", "user", null);
		fakeApi().session = fakeApi().users.get("amine@example.org")?.user;
		renderApp("/profile");

		expect(
			await screen.findByRole("heading", { name: fr.verifyEmail.title }),
		).toBeInTheDocument();
	});

	it("says when the email already has an account", async () => {
		addUser(fakeApi(), "amine@example.org", "correct horse battery");
		const { user } = renderApp("/sign-up");

		await user.type(
			await screen.findByLabelText(fr.auth.email),
			"amine@example.org",
		);
		await user.type(
			screen.getByLabelText(fr.auth.password),
			"une phrase longue",
		);
		await user.click(screen.getByRole("button", { name: fr.auth.signUp }));

		expect(await screen.findByRole("alert")).toHaveTextContent(
			fr.auth.emailTaken,
		);
	});
});

describe("signing out", () => {
	it("ends the session and returns to the sign-in page", async () => {
		signedIn(fakeApi());
		const { user } = renderApp("/profile");

		await user.click(
			await screen.findByRole("button", { name: fr.profile.signOut }),
		);

		expect(
			await screen.findByRole("heading", { name: fr.auth.signInTitle }),
		).toBeInTheDocument();
		expect(fakeApi().session).toBeUndefined();
	});
});

describe("offline start", () => {
	it("opens the app for the user last signed in", async () => {
		const account = signedIn(fakeApi());
		writeStoredUser(account);
		vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
		renderApp("/profile");

		expect(
			await screen.findByRole("heading", { name: account.email }),
		).toBeInTheDocument();
		expect(screen.getAllByRole("status")[0]).toHaveTextContent(
			fr.status.offline,
		);
	});
});

describe("admin space", () => {
	it("shows its link to admins", async () => {
		signedIn(fakeApi(), "admin");
		renderApp("/");

		const nav = await screen.findByRole("navigation", { name: fr.nav.label });
		expect(
			within(nav).getByRole("link", { name: fr.nav.admin }),
		).toHaveAttribute("href", "/admin");
	});

	it("hides its link from users, and sends them back to the catalogue", async () => {
		signedIn(fakeApi());
		renderApp("/admin");

		expect(
			await screen.findByRole("heading", {
				level: 1,
				name: fr.catalogue.title,
			}),
		).toBeInTheDocument();
		const nav = screen.getByRole("navigation", { name: fr.nav.label });
		expect(
			within(nav).queryByRole("link", { name: fr.nav.admin }),
		).not.toBeInTheDocument();
	});

	it("opens for the super admin", async () => {
		signedIn(fakeApi(), "super_admin");
		renderApp("/admin");

		expect(
			await screen.findByRole("heading", { level: 1, name: fr.admin.title }),
		).toBeInTheDocument();
	});
});

describe("signing in with Google", () => {
	it("offers Google when the server does", async () => {
		fakeApi().google = true;
		renderApp("/sign-in");

		expect(
			await screen.findByRole("link", { name: fr.auth.withGoogle }),
		).toHaveAttribute("href", "/api/v1/auth/google");
	});

	it("offers no Google button when the server does not", async () => {
		renderApp("/sign-up");

		await screen.findByLabelText(fr.auth.email);
		await vi.waitFor(() =>
			expect(fakeApi().requests).toContain("GET /v1/auth/methods"),
		);
		expect(
			screen.queryByRole("link", { name: fr.auth.withGoogle }),
		).not.toBeInTheDocument();
	});

	it("says when coming back from Google failed", async () => {
		fakeApi().google = true;
		renderApp("/sign-in?error=google");

		expect(await screen.findByRole("alert")).toHaveTextContent(
			fr.auth.googleFailed,
		);
	});
});
