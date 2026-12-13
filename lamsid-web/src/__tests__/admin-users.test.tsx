import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fr } from "@/i18n/fr";
import { addUser } from "@/test/fakeApi";
import { renderApp, signedIn } from "@/test/render";
import { fakeApi } from "@/test/server";

describe("users", () => {
	it("are the super admin's alone", async () => {
		signedIn(fakeApi(), "admin");
		renderApp("/admin/users");

		expect(
			await screen.findByRole("link", { name: fr.admin.courses.new }),
		).toBeInTheDocument();
		expect(
			screen.queryByRole("link", { name: fr.admin.nav.users }),
		).not.toBeInTheDocument();
		expect(fakeApi().requests).not.toContain("GET /v1/users");
	});

	it("are searched by email and filtered by role", async () => {
		const fake = fakeApi();
		signedIn(fake, "super_admin");
		addUser(fake, "yasmine@example.org", "secret phrase", "admin");
		addUser(fake, "karim@example.org", "secret phrase");
		addUser(fake, "kenza@example.org", "secret phrase");
		const { user } = renderApp("/admin");

		await user.click(
			await screen.findByRole("link", { name: fr.admin.nav.users }),
		);
		expect(await screen.findByText("4 utilisateurs")).toBeInTheDocument();

		await user.type(screen.getByLabelText(fr.admin.users.search), "K");
		await user.click(
			screen.getByRole("button", { name: fr.admin.users.searchAction }),
		);
		expect(await screen.findByText("2 utilisateurs")).toBeInTheDocument();
		expect(screen.getByText("karim@example.org")).toBeInTheDocument();

		await user.clear(screen.getByLabelText(fr.admin.users.search));
		await user.selectOptions(
			screen.getByLabelText(fr.admin.users.role),
			fr.admin.users.roles.admin,
		);
		expect(await screen.findByText("1 utilisateur")).toBeInTheDocument();
		expect(screen.getByText("yasmine@example.org")).toBeInTheDocument();
	});

	it("gain and lose the admin role, never the super admin", async () => {
		const fake = fakeApi();
		const me = signedIn(fake, "super_admin");
		addUser(fake, "karim@example.org", "secret phrase");
		const { user } = renderApp("/admin/users");

		const row = (await screen.findByText(me.email)).closest("li");
		expect(
			within(row as HTMLElement).queryByRole("button"),
		).not.toBeInTheDocument();

		await user.click(
			screen.getByRole("button", {
				name: `${fr.admin.users.promote} : karim@example.org`,
			}),
		);
		await user.click(
			await screen.findByRole("button", {
				name: `${fr.admin.users.demote} : karim@example.org`,
			}),
		);
		await screen.findByRole("button", {
			name: `${fr.admin.users.promote} : karim@example.org`,
		});
		expect(fake.users.get("karim@example.org")?.user.role).toBe("user");
		expect(fake.requests.filter((r) => r.endsWith("/role"))).toHaveLength(2);
	});

	it("come a page at a time", async () => {
		const fake = fakeApi();
		signedIn(fake, "super_admin");
		for (let i = 10; i < 35; i += 1) {
			addUser(fake, `user${i}@example.org`, "secret phrase");
		}
		const { user } = renderApp("/admin/users");

		expect(await screen.findByText("Page 1 sur 2")).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: fr.admin.pager.previous }),
		).toBeDisabled();
		await user.click(screen.getByRole("button", { name: fr.admin.pager.next }));
		expect(await screen.findByText("Page 2 sur 2")).toBeInTheDocument();
		await waitFor(() =>
			expect(screen.getByText("user34@example.org")).toBeInTheDocument(),
		);
		expect(screen.queryByText("user10@example.org")).not.toBeInTheDocument();
	});
});
