import { z } from "zod";
import type { User } from "@/api/types";

const KEY = "lamsid.user";

const StoredUserSchema = z.object({
	id: z.string(),
	email: z.string(),
	role: z.enum(["user", "admin", "super_admin"]),
	createdAt: z.string(),
	emailVerifiedAt: z.string().nullable(),
});

/**
 * The signed-in user, kept so the app opens offline. The session itself is
 * the `HttpOnly` cookie, which the app never sees.
 */
export function readStoredUser(): User | undefined {
	const raw = localStorage.getItem(KEY);
	if (raw === null) {
		return undefined;
	}
	try {
		const parsed = StoredUserSchema.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : undefined;
	} catch {
		return undefined;
	}
}

export function writeStoredUser(user: User | undefined): void {
	if (user) {
		localStorage.setItem(KEY, JSON.stringify(user));
	} else {
		localStorage.removeItem(KEY);
	}
}
