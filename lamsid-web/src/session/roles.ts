import type { Role } from "@/api/types";

const RANK: Record<Role, number> = { user: 0, admin: 1, super_admin: 2 };

/** Roles are ordered: `admin` can do what `user` can, `super_admin` what `admin` can. */
export function hasRole(role: Role, required: Role): boolean {
	return RANK[role] >= RANK[required];
}
