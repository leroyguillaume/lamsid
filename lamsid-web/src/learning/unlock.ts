export interface SectionState {
	sectionId: string;
	unlocked: boolean;
	passed: boolean;
}

/**
 * Applies the unlocking rule to a course's sections, in order: a section is
 * unlocked when it is the first, when the previous one is passed, or when any
 * later one is passed. `alreadyUnlocked` keeps what the server reported
 * unlocked, since a section never locks again.
 */
export function sectionStates(
	sectionIds: readonly string[],
	passed: ReadonlySet<string>,
	alreadyUnlocked: ReadonlySet<string> = new Set(),
): SectionState[] {
	const lastPassed = sectionIds.findLastIndex((id) => passed.has(id));
	return sectionIds.map((sectionId, index) => {
		const previous = sectionIds[index - 1];
		const isPassed = passed.has(sectionId);
		return {
			sectionId,
			passed: isPassed,
			unlocked:
				index === 0 ||
				isPassed ||
				(previous !== undefined && passed.has(previous)) ||
				index < lastPassed ||
				alreadyUnlocked.has(sectionId),
		};
	});
}
