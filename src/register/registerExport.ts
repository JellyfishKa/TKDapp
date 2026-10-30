import { Entity, asText } from '../types';
import { athleteCoaches, athletePoint } from '../athletes/athleteStats';
import { RegisterCollections, SEX_LABELS, currentGrade, field, fioOf, sexOf, weightCategory, weightOf } from './profileRules';

// Rows of the draw sheet («лист для жеребьёвки», sheet «список спортсменов», table from row 12) in the template's
// column order B…P. The XLSX writer (0.4.0) puts these cells into the official template so its formulas and
// validation stay intact; nothing here knows about XLSX.

export const DRAW_COLUMNS = [
  '№', '№ паспорта', 'ФИО', 'пол', 'дата рождения', 'спорт квал', 'техн квал', 'весовая категория',
  'масоги', 'туль', 'сила', 'спец техн', 'ведомство', 'клуб', 'тренер',
] as const;
/** Template column letter of each DRAW_COLUMNS entry (first data row is 12). */
export const DRAW_COLUMN_LETTERS = ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P'] as const;
export const DRAW_FIRST_ROW = 12;

export type Discipline = 'sparring' | 'tul' | 'power' | 'special';
export type DrawOptions = {
  /** Weight limits of the tournament (e.g. [42, 45, 48]); without them the category column stays empty. */
  weightLimits?: readonly number[];
  /** Disciplines entered per athlete id; missing → «-» everywhere. */
  disciplines?: Record<string, Partial<Record<Discipline, boolean>>>;
  /** Overrides when the application is sent on behalf of one club / coach. */
  club?: string;
  coach?: string;
};
/**
 * One row. `birthDate` stays ISO 'YYYY-MM-DD' (the writer stores a real Excel date; the template validates ≥ 1955);
 * `passport` is a number when it is all digits, as in the template.
 */
export type DrawRow = {
  no: number; passport: number | string; fio: string; sex: string; birthDate: string; sportRank: string; grade: string;
  weightCategory: string; sparring: '+' | '-'; tul: '+' | '-'; power: '+' | '-'; special: '+' | '-';
  department: string; club: string; coach: string;
};

const mark = (value: boolean | undefined): '+' | '-' => value ? '+' : '-';

export function buildDrawRows(collections: RegisterCollections, athletes: readonly Entity[], options: DrawOptions = {}): DrawRow[] {
  return athletes.map((athlete, index) => {
    const id = asText(athlete.id);
    const passport = field(athlete, 'sportsPassportNo');
    const sex = sexOf(athlete);
    const disciplines = options.disciplines?.[id] || {};
    const place = athletePoint(collections, athlete);
    const coaches = athleteCoaches(collections, athlete.id);
    return {
      no: index + 1,
      passport: /^\d{1,15}$/.test(passport) ? Number(passport) : passport,
      fio: fioOf(athlete),
      sex: sex ? SEX_LABELS[sex] : '',
      birthDate: field(athlete, 'birthDate').slice(0, 10),
      sportRank: field(athlete, 'sportRank'),
      grade: currentGrade(collections, athlete.id),
      weightCategory: weightCategory(weightOf(athlete), options.weightLimits || []),
      sparring: mark(disciplines.sparring), tul: mark(disciplines.tul), power: mark(disciplines.power), special: mark(disciplines.special),
      department: field(athlete, 'department'),
      club: options.club ?? (place.club ? asText(place.club.name ?? place.club.title).trim() : ''),
      coach: options.coach ?? (coaches[0]?.name || ''),
    };
  });
}

/** Cells of a row in DRAW_COLUMNS order (empty text → null, i.e. a blank cell the template formulas see as ISBLANK). */
export function drawCells(row: DrawRow): Array<string | number | null> {
  const cells = [row.no, row.passport, row.fio, row.sex, row.birthDate, row.sportRank, row.grade, row.weightCategory,
    row.sparring, row.tul, row.power, row.special, row.department, row.club, row.coach];
  return cells.map(cell => cell === '' ? null : cell);
}
