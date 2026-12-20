import { afterEach, describe, expect, it, vi } from "vitest";
import { newId } from "@/lib/uuid";

const UUID_V4 =
	/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("newId", () => {
	it("produces valid v4 UUIDs without crypto.randomUUID", () => {
		vi.stubGlobal("crypto", {
			getRandomValues: crypto.getRandomValues.bind(crypto),
		});

		const ids = Array.from({ length: 50 }, newId);

		expect(ids.every((id) => UUID_V4.test(id))).toBe(true);
		expect(new Set(ids).size).toBe(50);
	});
});
