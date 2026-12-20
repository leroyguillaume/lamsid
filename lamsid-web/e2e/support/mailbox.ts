import { expect, request } from "@playwright/test";
import { env } from "./env";

interface MailpitSearch {
	messages: { Subject: string }[];
}

/** The latest verification code sent to `email`, from the subject of the email in Mailpit. */
export async function verificationCode(email: string): Promise<string> {
	const mailpit = await request.newContext({ baseURL: env.mailpitUrl });
	let code = "";
	try {
		await expect
			.poll(async () => {
				const answer = await mailpit.get("api/v1/search", {
					params: { query: `to:"${email.toLowerCase()}"`, limit: 1 },
				});
				const search = (await answer.json()) as MailpitSearch;
				code = search.messages[0]?.Subject.split(" ")[0] ?? "";
				return code;
			})
			.toMatch(/^\d{6}$/);
	} finally {
		await mailpit.dispose();
	}
	return code;
}
