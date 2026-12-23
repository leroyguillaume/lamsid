import type { Course } from "@/api/types";

/** The categories the catalogue sorts courses into, in the order it shows them. */
export const CATEGORIES = ["literary", "darija", "islam"] as const;

export type Category = (typeof CATEGORIES)[number];

export function isCategory(value: string | undefined): value is Category {
	return CATEGORIES.some((category) => category === value);
}

export function courseCategory(
	course: Pick<Course, "kind" | "variant">,
): Category {
	return course.kind === "islam" ? "islam" : (course.variant ?? "literary");
}
