import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { BackHandler } from '../backHandler';
import { Entity, Role, asText, entityName, sameId } from '../types';
import { live } from '../archive';
import { Chips, CounterTile, Empty, Field, makeStyles, ScreenHeader, radius, space, type } from '../ui';
import { OnCommand } from '../athletes/athleteUi';
import { GRADES, REQUIRED, REQUIRED_LABELS, RegisterCollections, SEX_LABELS, SPORT_RANKS, field, missingText, sexOf } from './profileRules';
import { MissingFilter, RegisterFilters, filterRegister, lacksConsent, registerCounts, registerEntries } from './registerFilters';
import { AthleteProfileForm } from './AthleteProfileForm';

export type RegisterScreenProps = {
  collections: RegisterCollections; role: Role; accent: string; onCommand: OnCommand;
  onBack?: () => void;
  /** Signed-in staff id (lets a coach cancel grade records they made). */
  staffId?: string | number;
};

const ALL = 'all';
const missingItems: Array<{ value: MissingFilter; label: string }> = [
  { value: 'all', label: 'Все' }, { value: 'incomplete', label: 'Не всё заполнено' }, { value: 'complete', label: 'Всё заполнено' },
  ...REQUIRED.map(key => ({ value: key, label: `Нет: ${REQUIRED_LABELS[key]}` })),
];
const gradeItems = [{ value: ALL, label: 'Любая' }, { value: 'none', label: 'Нет аттестации' }, { value: 'gup', label: 'Гупы' }, { value: 'dan', label: 'Даны' },
  ...GRADES.map(grade => ({ value: grade, label: grade }))];
const rankItems = [{ value: ALL, label: 'Любой' }, { value: 'none', label: 'Не указан' }, ...SPORT_RANKS.map(rank => ({ value: rank, label: rank }))];
const sexItems: Array<{ value: NonNullable<RegisterFilters['sex']>; label: string }> = [
  { value: 'all', label: 'Все' }, { value: 'm', label: 'м' }, { value: 'f', label: 'ж' }, { value: 'none', label: 'Не указан' },
];
const parseAge = (text: string) => { const value = Number(text.trim()); return text.trim() && Number.isInteger(value) && value >= 0 && value < 130 ? value : null; };

/** «Ведомость»: every athlete with the data the draw sheet needs; gaps highlighted; tap opens the profile. */
export function RegisterScreen({ collections, role, accent, onCommand, onBack, staffId }: RegisterScreenProps) {
  const s = useStyles();
  const [openId, setOpenId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [clubPick, setClubId] = useState(ALL); const [pointPick, setPointId] = useState(ALL); const [groupPick, setGroupId] = useState(ALL);
  const [missing, setMissing] = useState<MissingFilter>('all');
  const [grade, setGrade] = useState(ALL); const [rank, setRank] = useState(ALL);
  const [sex, setSex] = useState<NonNullable<RegisterFilters['sex']>>('all');
  const [ageFrom, setAgeFrom] = useState(''); const [ageTo, setAgeTo] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [noConsent, setNoConsent] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  // 0.8.5: Android «Назад» closes the open profile first and keeps the filters (the newest listener runs before the
  // navigation stack's one, which would close «Ведомость» as a whole).
  useEffect(() => {
    if (!openId) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { setOpenId(null); return true; });
    return () => subscription.remove();
  }, [openId]);

  const entries = useMemo(() => registerEntries(collections, new Date(), role), [collections, role]);
  // 0.8.1: a choice whose chips are no longer shown (archived after a sync, one item left) counts as «Все»:
  // before, the hidden filter kept narrowing the list and could not be switched off.
  const shownChoice = (items: Entity[], value: string) => items.length > 1 && items.some(item => sameId(item.id, value)) ? value : ALL;
  const clubs = live(collections.clubs);
  const clubId = shownChoice(clubs, clubPick);
  const points = live(collections.points).filter(point => clubId === ALL || sameId(point.clubId, clubId));
  const pointId = shownChoice(points, pointPick);
  const groups = live(collections.groups).filter(group => pointId === ALL ? points.some(point => sameId(point.id, group.pointId)) : sameId(group.pointId, pointId));
  const groupId = shownChoice(groups, groupPick);
  const filters: RegisterFilters = {
    search, missing, grade, rank, sex, includeInactive, noConsent, ageFrom: parseAge(ageFrom), ageTo: parseAge(ageTo),
    clubId: clubId === ALL ? undefined : clubId, pointId: pointId === ALL ? undefined : pointId, groupId: groupId === ALL ? undefined : groupId,
  };
  const shown = filterRegister(entries, filters);
  const counts = registerCounts(shown);
  // «Нет согласия» counts within the other filters, whether or not it is switched on itself.
  const withoutConsent = noConsent ? counts.noConsent : registerCounts(filterRegister(entries, { ...filters, noConsent: true })).noConsent;

  const open = openId ? (collections.athletes || []).find(athlete => sameId(athlete.id, openId)) : undefined;
  if (open) return <AthleteProfileForm athlete={open} collections={collections} role={role} accent={accent} onCommand={onCommand} staffId={staffId} onBack={() => setOpenId(null)} />;

  const placeChips = (items: Entity[], value: string, onChange: (value: string) => void, label: string, prefix: string) =>
    items.length > 1 ? <Chips label={label} value={value} onChange={onChange}
      items={[{ value: ALL, label: 'Все', testID: `${prefix}-all` }, ...items.map(item => ({ value: asText(item.id), label: entityName(item), testID: `${prefix}-${asText(item.id)}` }))]} /> : null;

  return <ScrollView style={s.screen} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
    <ScreenHeader title="Ведомость" purpose="Данные спортсменов для листа жеребьёвки: что заполнено и чего не хватает." onBack={onBack} />
    <View style={s.tiles}>
      <CounterTile testID="register-count-total" label="Показано" value={counts.total} hint="спортсменов" onPress={() => setMissing('all')} />
      <CounterTile testID="register-count-incomplete" label="Не всё заполнено" value={counts.incomplete} hint="нажмите, чтобы показать" tone={counts.incomplete ? 'warning' : 'neutral'} onPress={() => setMissing('incomplete')} />
      <CounterTile testID="register-filter-no-consent" label="Нет согласия" value={withoutConsent} hint={noConsent ? 'показаны только они' : 'на обработку данных'}
        tone={withoutConsent ? 'warning' : 'neutral'} onPress={() => setNoConsent(!noConsent)} />
    </View>
    <Field testID="register-search" label="Поиск" value={search} onChangeText={setSearch} placeholder="Фамилия, имя или № паспорта" />
    {placeChips(clubs, clubId, value => { setClubId(value); setPointId(ALL); setGroupId(ALL); }, 'Клуб', 'register-club')}
    {placeChips(points, pointId, value => { setPointId(value); setGroupId(ALL); }, 'Зал', 'register-point')}
    {placeChips(groups, groupId, setGroupId, 'Группа', 'register-group')}
    <Chips label="Заполнение" value={missing} onChange={setMissing} items={missingItems.map(item => ({ ...item, testID: `register-missing-${item.value}` }))} />
    <Pressable testID="register-more-filters" accessibilityRole="button" onPress={() => setShowFilters(!showFilters)} style={s.toggle}>
      <Text style={[s.toggleText, { color: accent }]}>{showFilters ? 'Скрыть фильтры' : 'Ещё фильтры: аттестация, разряд, пол, возраст'}</Text>
    </Pressable>
    {showFilters ? <View style={{ gap: space.s }}>
      <Chips label="Техн. квалификация" value={grade} onChange={setGrade} items={gradeItems} />
      <Chips label="Спорт. квалификация" value={rank} onChange={setRank} items={rankItems} />
      <Chips label="Пол" value={sex} onChange={setSex} items={sexItems} />
      <View style={s.ageRow}>
        <View style={{ flex: 1 }}><Field testID="register-age-from" label="Возраст от" value={ageFrom} onChangeText={setAgeFrom} keyboardType="number-pad" maxLength={3} /></View>
        <View style={{ flex: 1 }}><Field testID="register-age-to" label="до" value={ageTo} onChangeText={setAgeTo} keyboardType="number-pad" maxLength={3} /></View>
      </View>
      <Chips label="Кто" value={includeInactive ? 'all' : 'active'} onChange={value => setIncludeInactive(value === 'all')}
        items={[{ value: 'active', label: 'Занимаются' }, { value: 'all', label: 'Все, включая ушедших' }]} />
    </View> : null}

    {shown.map(entry => {
      const a = entry.athlete; const sexValue = sexOf(a);
      const facts = [entry.age !== null ? `${entry.age} л.` : 'нет даты рождения', sexValue ? SEX_LABELS[sexValue] : '', entry.grade, field(a, 'sportRank'),
        field(a, 'sportsPassportNo') ? `№ ${field(a, 'sportsPassportNo')}` : '', entry.place].filter(Boolean).join(' · ');
      return <Pressable key={entry.id} testID={`register-row-${entry.id}`} accessibilityRole="button"
        accessibilityLabel={`${entry.fio}. ${entry.check.complete ? 'Всё заполнено' : missingText(entry.check.missing)}`}
        onPress={() => setOpenId(entry.id)} style={({ pressed }) => [s.row, !entry.check.complete && s.rowGap, pressed && { opacity: .85 }]}>
        <Text style={s.name}>{entry.fio}{a.status === 'inactive' ? ' (не занимается)' : ''}{a.pendingSync === true ? ' · ждёт отправки' : ''}</Text>
        <Text style={s.facts}>{facts}</Text>
        {!entry.check.complete ? <Text style={s.gap}>{missingText(entry.check.missing)}</Text> : null}
        {entry.check.warnings.length ? <Text style={s.warn}>{entry.check.warnings.join('; ')}</Text> : null}
        {lacksConsent(entry) ? <Text style={s.warn}>{entry.consent === 'revoked' ? 'Согласие на обработку данных отозвано' : 'Нет согласия на обработку данных'}</Text> : null}
      </Pressable>;
    })}
    {!shown.length ? <Empty title={entries.length ? 'Никого не нашли' : 'Спортсменов пока нет'}
      detail={entries.length ? 'Измените поиск или фильтры.' : 'Спортсмены появятся после синхронизации.'} /> : null}
  </ScrollView>;
}

const useStyles = makeStyles(({ colors }) => ({
  screen: { flex: 1, backgroundColor: colors.page },
  content: { paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: 40, gap: space.s },
  tiles: { flexDirection: 'row', gap: space.s },
  toggle: { minHeight: 48, justifyContent: 'center' },
  toggleText: { fontSize: type.body, fontWeight: '700' },
  ageRow: { flexDirection: 'row', gap: space.s },
  row: { backgroundColor: colors.card, borderRadius: radius.m, borderWidth: 1, borderColor: colors.line, padding: space.m, minHeight: 56 },
  rowGap: { borderLeftWidth: 4, borderLeftColor: colors.warning },
  name: { fontSize: type.body, fontWeight: '700', color: colors.ink },
  facts: { fontSize: type.small, color: colors.muted, marginTop: 2 },
  gap: { fontSize: type.small, color: colors.danger, fontWeight: '700', marginTop: 4 },
  warn: { fontSize: type.small, color: colors.warning, marginTop: 2 },
}));
