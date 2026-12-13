import createClient from "openapi-fetch";
import { z } from "zod";
import type { paths } from "@/api/schema";
import type { ProblemCode } from "@/api/types";
import { logger } from "@/lib/logger";

export const API_PREFIX = "/api";

/** The API answered with an error status. */
export class ApiError extends Error {
	readonly status: number;
	readonly code: string | undefined;
	/** The request fields a `validation_failed` names, by their path: `title`, `choices[1].text`. */
	readonly fields: readonly string[];

	constructor(
		status: number,
		code: string | undefined,
		fields: readonly string[] = [],
	) {
		super(`API error ${status}${code ? ` (${code})` : ""}`);
		this.name = "ApiError";
		this.status = status;
		this.code = code;
		this.fields = fields;
	}

	is(code: ProblemCode): boolean {
		return this.code === code;
	}
}

/** The request never reached the API: the device is offline. */
export class OfflineError extends Error {
	constructor() {
		super("offline");
		this.name = "OfflineError";
	}
}

const ProblemSchema = z.object({
	code: z.string(),
	errors: z.array(z.object({ field: z.string() })).optional(),
});

type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

/** Called whenever the API answers `401`: the session is gone. */
export function onUnauthorized(listener: UnauthorizedListener): () => void {
	unauthorizedListeners.add(listener);
	return () => unauthorizedListeners.delete(listener);
}

export function apiUrl(path: string): string {
	return `${API_PREFIX}${path}`;
}

export const api = createClient<paths>({
	baseUrl: new URL(API_PREFIX, globalThis.location.origin).href,
	credentials: "same-origin",
	// Resolved at call time, so that a fetch replaced after start-up (by a
	// test's request interceptor) is the one used.
	fetch: (request) =>
		navigator.onLine
			? globalThis.fetch(request)
			: Promise.reject(new OfflineError()),
});

interface ClientResult<D> {
	data?: D;
	error?: unknown;
	response: Response;
}

/**
 * Resolves to the response body of a successful call, and rejects with an
 * `OfflineError` or an `ApiError` otherwise.
 */
export async function call<D>(request: Promise<ClientResult<D>>): Promise<D> {
	let result: ClientResult<D>;
	try {
		result = await request;
	} catch (error) {
		if (error instanceof TypeError) {
			logger.info("api.unreachable", { error: error.message });
			throw new OfflineError();
		}
		throw error;
	}
	const { response } = result;
	if (response.ok) {
		// openapi-fetch leaves `data` undefined only for an empty body, which
		// the contract declares for `204` responses alone.
		return result.data as D;
	}
	const problem = ProblemSchema.safeParse(result.error);
	const code = problem.success ? problem.data.code : undefined;
	const fields = problem.success
		? (problem.data.errors ?? []).map((error) => error.field)
		: [];
	logger.debug("api.error", {
		url: response.url,
		status: response.status,
		code,
	});
	if (response.status === 401) {
		for (const listener of unauthorizedListeners) {
			listener();
		}
	}
	throw new ApiError(response.status, code, fields);
}

export function isNotFound(error: unknown): boolean {
	return error instanceof ApiError && error.status === 404;
}
