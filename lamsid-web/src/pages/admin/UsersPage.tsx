import { type FormEvent, useCallback, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import { listUsers, setUserRole, USERS_PER_PAGE } from "@/admin/api";
import { useAction } from "@/admin/useAction";
import type { Role, User } from "@/api/types";
import { FormError } from "@/components/admin/Fields";
import { Pager } from "@/components/admin/Pager";
import { ErrorState, Loading } from "@/components/Status";
import { useResource } from "@/lib/useResource";

const ROLES: readonly Role[] = ["user", "admin", "super_admin"];

function readRole(value: string | null): Role | undefined {
	return ROLES.find((role) => role === value);
}

function UserRow({ user, onChanged }: { user: User; onChanged: () => void }) {
	const { t } = useTranslation();
	const { busy, message, run } = useAction();
	const next = user.role === "user" ? "admin" : "user";
	return (
		<li className="card user-row">
			<div className="user-row__body">
				<p className="user-row__email">{user.email}</p>
				<p className="muted">
					{t("admin.users.since", { date: new Date(user.createdAt) })}
				</p>
			</div>
			<span
				className={
					user.role === "user" ? "chip chip--muted" : "chip chip--green"
				}
			>
				{t(`admin.users.roles.${user.role}`)}
			</span>
			{user.role === "super_admin" ? null : (
				<button
					type="button"
					className="button button--secondary button--small"
					aria-label={`${t(next === "admin" ? "admin.users.promote" : "admin.users.demote")} : ${user.email}`}
					disabled={busy}
					onClick={() =>
						void run(async () => {
							await setUserRole(user.id, next);
							onChanged();
						})
					}
				>
					{t(next === "admin" ? "admin.users.promote" : "admin.users.demote")}
				</button>
			)}
			<FormError message={message} />
		</li>
	);
}

/** Every account, for the super admin to hand out or take back the admin role. */
export function UsersPage() {
	const { t } = useTranslation();
	const ids = { search: useId(), role: useId() };
	const [params, setParams] = useSearchParams();
	const q = params.get("q") ?? "";
	const role = readRole(params.get("role"));
	const page = Math.max(1, Number(params.get("page")) || 1);
	const [search, setSearch] = useState(q);
	const load = useCallback(() => listUsers({ page, q, role }), [page, q, role]);
	const users = useResource(load);

	const show = (next: {
		q?: string;
		role?: Role | undefined;
		page?: number;
	}) => {
		const query = new URLSearchParams();
		const nextQ = (next.q ?? q).trim();
		const nextRole = "role" in next ? next.role : role;
		if (nextQ) {
			query.set("q", nextQ);
		}
		if (nextRole) {
			query.set("role", nextRole);
		}
		if ((next.page ?? 1) > 1) {
			query.set("page", String(next.page));
		}
		setParams(query);
	};

	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		show({ q: search });
	};

	return (
		<>
			<search>
				<form className="toolbar" onSubmit={submit}>
					<div className="field toolbar__grow">
						<label htmlFor={ids.search}>{t("admin.users.search")}</label>
						<input
							id={ids.search}
							type="search"
							maxLength={254}
							value={search}
							onChange={(event) => setSearch(event.target.value)}
						/>
					</div>
					<div className="field">
						<label htmlFor={ids.role}>{t("admin.users.role")}</label>
						<select
							id={ids.role}
							value={role ?? ""}
							onChange={(event) =>
								show({ q: search, role: readRole(event.target.value) })
							}
						>
							<option value="">{t("admin.users.allRoles")}</option>
							{ROLES.map((value) => (
								<option key={value} value={value}>
									{t(`admin.users.roles.${value}`)}
								</option>
							))}
						</select>
					</div>
					<button type="submit" className="button button--secondary">
						{t("admin.users.searchAction")}
					</button>
				</form>
			</search>
			{users.status === "loading" ? <Loading /> : null}
			{users.status === "error" ? (
				<ErrorState error={users.error} onRetry={users.reload} />
			) : null}
			{users.status === "ready" ? (
				<>
					<p className="muted">
						{t("admin.users.total", { count: users.data.total })}
					</p>
					{users.data.items.length === 0 ? (
						<p className="empty">{t("admin.users.empty")}</p>
					) : (
						<ul className="card-list">
							{users.data.items.map((user) => (
								<UserRow key={user.id} user={user} onChanged={users.reload} />
							))}
						</ul>
					)}
					<Pager
						page={users.data.page}
						perPage={USERS_PER_PAGE}
						total={users.data.total}
						onPage={(next) => show({ page: next })}
					/>
				</>
			) : null}
		</>
	);
}
