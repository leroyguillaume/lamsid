import { z } from "zod";

const EnvSchema = z.object({
	LAMSID_E2E_PORT: z.coerce.number().int().min(1).max(65535).default(8280),
	LAMSID_E2E_MAILPIT_PORT: z.coerce
		.number()
		.int()
		.min(1)
		.max(65535)
		.default(8281),
	LAMSID_SUPER_ADMIN_EMAIL: z.email(),
	LAMSID_SUPER_ADMIN_PASSWORD: z.string().min(1),
});

const parsed = EnvSchema.parse(process.env);

/** Where the stack under test and its inbox answer, and the super admin it was started with. */
export const env = {
	baseUrl: `http://127.0.0.1:${parsed.LAMSID_E2E_PORT}`,
	mailpitUrl: `http://127.0.0.1:${parsed.LAMSID_E2E_MAILPIT_PORT}`,
	superAdmin: {
		email: parsed.LAMSID_SUPER_ADMIN_EMAIL,
		password: parsed.LAMSID_SUPER_ADMIN_PASSWORD,
	},
};
