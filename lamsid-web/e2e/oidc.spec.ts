import { expect, type Page, test } from "@playwright/test";
import { Api } from "./support/api";
import { verificationCode } from "./support/mailbox";

/** The users of keycloak/lamsid-realm.json, all with this password. */
const KEYCLOAK_PASSWORD = "lamsid";

const catalogue = (page: Page) => page.getByRole("heading", { name: "Cours" });

async function goToKeycloak(page: Page): Promise<void> {
	await page.goto("/sign-in");
	await page.getByRole("button", { name: "Continuer avec Keycloak" }).click();
	await expect(page).toHaveURL(/^http:\/\/keycloak\.localhost:/);
}

async function identify(page: Page, username: string): Promise<void> {
	await page.locator("#username").fill(username);
	await page.locator("#password").fill(KEYCLOAK_PASSWORD);
	await page.locator("#kc-login").click();
}

/** Signs in for the first time: Keycloak asks for the user's consent. */
async function firstSignIn(page: Page, username: string): Promise<void> {
	await goToKeycloak(page);
	await identify(page, username);
	await page.locator("#kc-login[name=accept]").click();
}

test("a first sign-in creates an account, which the next one finds again", async ({
	page,
	browser,
}) => {
	await firstSignIn(page, "yasmine");
	await expect(catalogue(page)).toBeVisible();
	const first = await (await page.request.get("/api/v1/users/me")).json();
	expect(first).toMatchObject({ email: "yasmine@lamsid.local", role: "user" });

	const elsewhere = await browser.newPage();
	await goToKeycloak(elsewhere);
	await identify(elsewhere, "yasmine");

	await expect(catalogue(elsewhere)).toBeVisible();
	const second = await (await elsewhere.request.get("/api/v1/users/me")).json();
	expect(second).toEqual(first);
	await elsewhere.close();
});

test("the user lands on the page they were headed to", async ({ page }) => {
	await page.goto("/profile");
	await page.getByRole("button", { name: "Continuer avec Keycloak" }).click();
	await identify(page, "nour");
	await page.locator("#kc-login[name=accept]").click();

	await expect(page).toHaveURL(/\/profile$/);
	await expect(
		page.getByRole("heading", { name: "nour@lamsid.local" }),
	).toBeVisible();
});

test("no request repeats the authorization code in its Referer", async ({
	page,
}) => {
	const referers: Promise<string | null>[] = [];
	page.on("request", (request) => {
		if (request.url().includes("/api/v1/")) {
			referers.push(request.headerValue("referer"));
		}
	});

	await firstSignIn(page, "salma");

	await expect(catalogue(page)).toBeVisible();
	expect(new Set(await Promise.all(referers))).toEqual(new Set([null]));
});

test("a verified account is joined, and keeps its password", async ({
	page,
}) => {
	const account = { email: "karim@lamsid.local", password: "karim-password" };
	const existing = await Api.signUp(account);

	await firstSignIn(page, "karim");

	await expect(catalogue(page)).toBeVisible();
	const joined = await (await page.request.get("/api/v1/users/me")).json();
	expect(joined).toEqual(existing.user);
	const withPassword = await Api.signIn(account);
	expect(withPassword.user).toEqual(existing.user);
	await Promise.all([existing.dispose(), withPassword.dispose()]);
});

test("an account whose email is not verified is never joined", async ({
	page,
	request,
}) => {
	await request.post("/api/v1/users", {
		data: { email: "idris@lamsid.local", password: "someone-else" },
	});

	await firstSignIn(page, "idris");

	await expect(page).toHaveURL(/\/sign-in$/);
	await expect(page.getByRole("alert")).toHaveText(
		"Un compte utilise déjà cet e-mail. Connecte-toi avec ton mot de passe.",
	);
});

test("an email Keycloak did not verify is verified here", async ({ page }) => {
	await firstSignIn(page, "lina");

	await expect(
		page.getByRole("heading", { name: "Vérifie ton e-mail" }),
	).toBeVisible();
	await page
		.getByLabel("Code reçu par e-mail")
		.fill(await verificationCode("lina@lamsid.local"));
	await page.getByRole("button", { name: "Valider" }).click();
	await expect(catalogue(page)).toBeVisible();
});

test("a refused consent comes back to the sign-in page", async ({ page }) => {
	await goToKeycloak(page);
	await identify(page, "amir");

	await page.locator("#kc-cancel").click();

	await expect(page).toHaveURL(/\/sign-in$/);
	await expect(page.getByRole("alert")).toHaveText("Connexion annulée.");
	expect((await page.request.get("/api/v1/users/me")).status()).toBe(401);
});

test("the browser's back button leaves the sign-in page usable", async ({
	page,
}) => {
	await goToKeycloak(page);

	await page.goBack();

	await expect(
		page.getByRole("button", { name: "Continuer avec Keycloak" }),
	).toBeEnabled();
});
