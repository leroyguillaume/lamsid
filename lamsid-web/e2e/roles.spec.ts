import { expect, test } from "@playwright/test";
import { newCredentials } from "./support/api";
import { env } from "./support/env";
import { signIn, signUp } from "./support/learner";

test("the super admin makes a user an admin, who then reaches the admin space", async ({
	page,
	browser,
}) => {
	const account = newCredentials("promoted");
	await signUp(page, account);
	const nav = page.getByRole("navigation", { name: "Navigation" });
	await expect(nav.getByRole("link", { name: "Admin" })).toHaveCount(0);
	await page.goto("/admin");
	await expect(page).toHaveURL(/\/$/);
	await expect(page.getByRole("heading", { name: "Cours" })).toBeVisible();

	const root = await browser.newContext({ baseURL: env.baseUrl });
	const rootPage = await root.newPage();
	await signIn(rootPage, env.superAdmin);
	await rootPage.goto("/admin");
	await rootPage
		.getByRole("navigation", { name: "Administration" })
		.getByRole("link", { name: "Utilisateurs" })
		.click();
	await rootPage.getByLabel("E-mail").fill(account.email);
	await rootPage.getByRole("button", { name: "Rechercher" }).click();
	await expect(rootPage.getByText("1 utilisateur")).toBeVisible();
	await rootPage
		.getByRole("button", { name: `Nommer admin : ${account.email}` })
		.click();
	await expect(
		rootPage.getByRole("button", { name: `Retirer admin : ${account.email}` }),
	).toBeVisible();
	await root.close();

	await page.reload();
	await nav.getByRole("link", { name: "Admin" }).click();
	await expect(page).toHaveURL(/\/admin$/);
	await expect(
		page.getByRole("heading", { name: "Administration" }),
	).toBeVisible();
	await expect(page.getByRole("link", { name: "Nouveau cours" })).toBeVisible();
	await expect(
		page.getByRole("navigation", { name: "Administration" }),
	).toHaveCount(0);
	await page.goto("/admin/users");
	await expect(page).toHaveURL(/\/admin$/);
});
