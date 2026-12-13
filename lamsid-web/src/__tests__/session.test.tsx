import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fr } from "@/i18n/fr";
import { writeStoredUser } from "@/session/storedUser";
import { addUser } from "@/test/fakeApi";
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

describe("signing up", () => {
	it("opens the catalogue with the new account", async () => {
		const { user } = renderApp("/sign-up");

		await user.type(
			await screen.findByLabelText(fr.auth.email),
			"yasmine@example.org",
		);
		await user.type(
			screen.getByLabelText(fr.auth.password),
			"une phrase longue",
		);
		await user.click(screen.getByRole("button", { name: fr.auth.signUp }));

		expect(
			await screen.findByRole("heading", {
				level: 1,
				name: fr.catalogue.title,
			}),
		).toBeInTheDocument();
		expect(fakeApi().session?.email).toBe("yasmine@example.org");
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
