import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProblemCode } from "@/api/types";
import { fr } from "@/i18n/fr";
import { leaveTo } from "@/lib/leave";
import { rememberDestination } from "@/session/oidc";
import { AUTHORIZATION_URL } from "@/test/fakeApi";
import { renderApp } from "@/test/render";
import { fakeApi } from "@/test/server";

vi.mock("@/lib/leave", () => ({ leaveTo: vi.fn() }));

const CONTINUE = fr.auth.oidc.continue.replace("{{provider}}", "Example ID");
const CALLBACK = "/oidc/callback?code=c1&state=s1";

beforeEach(() => {
	sessionStorage.clear();
	vi.mocked(leaveTo).mockClear();
	fakeApi().oidcProvider = "Example ID";
});

function findCatalogue(): Promise<HTMLElement> {
	return screen.findByRole("heading", { level: 1, name: fr.catalogue.title });
}

describe("the provider's button", () => {
	it("is absent when the server has no provider", async () => {
		fakeApi().oidcProvider = undefined;

		renderApp("/sign-in");

		await vi.waitFor(() =>
			expect(fakeApi().requests).toContain("GET /v1/sign-in-options"),
		);
		expect(await screen.findAllByRole("button")).toHaveLength(1);
	});

	it.each(["/sign-in", "/sign-up"])(
		"leaves for the provider from %s",
		async (path) => {
			const { user } = renderApp(path);

			await user.click(await screen.findByRole("button", { name: CONTINUE }));

			await vi.waitFor(() =>
				expect(leaveTo).toHaveBeenCalledWith(AUTHORIZATION_URL),
			);
		},
	);

	it("says when the provider does not answer", async () => {
		fakeApi().nextOidcProblem = "oidc_provider_failed";
		const { user } = renderApp("/sign-in");

		await user.click(await screen.findByRole("button", { name: CONTINUE }));

		expect(await screen.findByRole("alert")).toHaveTextContent(
			fr.problems.oidc_provider_failed,
		);
	});
});

describe("coming back from the provider", () => {
	it("opens the catalogue", async () => {
		renderApp(CALLBACK);

		expect(await findCatalogue()).toBeInTheDocument();
	});

	it("opens the page the user was headed to", async () => {
		const { user, unmount } = renderApp("/profile");
		await user.click(await screen.findByRole("button", { name: CONTINUE }));
		await vi.waitFor(() => expect(leaveTo).toHaveBeenCalled());
		unmount();

		renderApp(CALLBACK);

		expect(
			await screen.findByRole("heading", { name: "amine@example.org" }),
		).toBeInTheDocument();
	});

	it.each([
		"//evil.example.org",
		"/\\evil.example.org",
		"https://evil.example.org",
	])("never leaves the app for %s", async (destination) => {
		rememberDestination(destination);

		renderApp(CALLBACK);

		expect(await findCatalogue()).toBeInTheDocument();
	});

	it.each<[string, string]>([
		["error=access_denied&state=s1", fr.auth.oidc.cancelled],
		["error=server_error&state=s1", fr.problems.oidc_provider_failed],
		["", fr.problems.oidc_sign_in_expired],
		["code=c1&state=other", fr.problems.oidc_sign_in_expired],
	])("says why there is no session for ?%s", async (query, message) => {
		renderApp(`/oidc/callback?${query}`);

		expect(await screen.findByRole("alert")).toHaveTextContent(message);
	});

	it.each<[ProblemCode, string]>([
		["email_taken", fr.auth.oidc.emailTaken],
		["oidc_email_missing", fr.problems.oidc_email_missing],
		["oidc_provider_failed", fr.problems.oidc_provider_failed],
	])("says why the API answered %s", async (code, message) => {
		fakeApi().nextOidcProblem = code;

		renderApp(CALLBACK);

		expect(await screen.findByRole("alert")).toHaveTextContent(message);
	});
});
