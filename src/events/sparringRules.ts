// 0.8.x admission to масоги (ITF rule, owner decision): the ACTUAL age on the tournament's first day (full years) and
// the athlete's current grade (гуп / дан from the attestation).
//   - 14 years and older → at least 8 гуп (жёлтый пояс): gup ≤ 8 or any dan;
//   - 10–13 years        → at least 6 гуп (зелёный пояс): gup ≤ 6 or any dan;
//   - under 10           → not admitted.
// No grade recorded → not admitted. The server has the same rule and wording (TKDsite services/sparringAdmission.js).
// The thresholds live here only, so they can become per-federation settings later.
// (Tournament CATEGORIES use the age by birth year instead — categoryRules.ageByBirthYear.)

export type SparringRules = { minAge: number; grades: ReadonlyArray<{ fromAge: number; maxGup: number; belt: string }> };
export const SPARRING_RULES: SparringRules = Object.freeze({
  minAge: 10,
  // From the oldest age down: the first rule whose fromAge the athlete has reached applies.
  grades: Object.freeze([
    Object.freeze({ fromAge: 14, maxGup: 8, belt: 'жёлтый пояс' }),
    Object.freeze({ fromAge: 10, maxGup: 6, belt: 'зелёный пояс' }),
  ]),
});

const dayOf = (value: unknown) => /^\d{4}-\d{2}-\d{2}/.exec(String(value ?? ''))?.[0] || '';

/** Full years on `day` of a birth date ('YYYY-MM-DD'); null when either is unknown. */
export function fullYearsOn(birthDate: unknown, day: unknown): number | null {
  const birth = dayOf(birthDate), at = dayOf(day);
  if (!birth || !at) return null;
  const years = Number(at.slice(0, 4)) - Number(birth.slice(0, 4));
  return at.slice(5) < birth.slice(5) ? years - 1 : years;
}

/** '8 гуп' → 8; any dan → 0; anything else (no grade) → null. */
export function gupNumber(grade: unknown): number | null {
  const text = String(grade ?? '').trim();
  if (/^\d+\s*дан$/.test(text)) return 0;
  const match = /^(\d+)\s*гуп$/.exec(text);
  return match ? Number(match[1]) : null;
}

/** Disciplines the ITF admission applies to: масоги and командные масоги. */
export const SPARRING_DISCIPLINES = ['sparring', 'team_sparring'] as const;

/**
 * The admission refusal for the sparring disciplines among `selected` that the entry does not have yet (`current`);
 * null when there is none. An entry that already has the discipline keeps it. «Командные масоги» get the same check
 * as «Масоги» with their own name in the message.
 */
export function sparringAdmission(selected: readonly string[], current: readonly string[], birthDate: unknown, grade: unknown, firstDay: unknown, rules: SparringRules = SPARRING_RULES): string | null {
  for (const code of SPARRING_DISCIPLINES) {
    if (!selected.includes(code) || current.includes(code)) continue;
    const refusal = sparringRefusal(birthDate, grade, firstDay, rules);
    if (refusal) return code === 'team_sparring' ? refusal.replace(/^Масоги:/, 'Командные масоги:') : refusal;
  }
  return null;
}

/**
 * Why the athlete may not compete in масоги at a tournament starting on `firstDay`; null when he may. An unknown birth
 * date or first day is left to the other checks («Нет даты рождения»).
 */
export function sparringRefusal(birthDate: unknown, grade: unknown, firstDay: unknown, rules: SparringRules = SPARRING_RULES): string | null {
  const age = fullYearsOn(birthDate, firstDay);
  if (age === null) return null;
  if (age < rules.minAge) return `Масоги: допуск с ${rules.minAge} лет`;
  const gup = gupNumber(grade);
  if (gup === null) return 'Масоги: нет аттестации (гуп/дан) — запишите аттестацию спортсмена';
  const rule = rules.grades.find(item => age >= item.fromAge);
  if (rule && gup > rule.maxGup) return `Масоги: с ${rule.fromAge} лет нужен минимум ${rule.maxGup} гуп (${rule.belt}), сейчас ${gup} гуп`;
  return null;
}
