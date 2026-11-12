import React, { useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Collections, Entity, Staff, asText, entityName, sameId } from './types';
import { athleteStatus } from './athletes/athleteStats';
import { ListFilters, emptyListHint, listAthletes, listTitle } from './athletes/athleteList';
import { useRemembered } from './athletes/filterMemory';
import { PendingAthlete, liveGroups, offeredOrAll } from './athletes/placement';
import { StaffOption, SubstituteCandidate, formerAthletes, substituteCandidates, trainingPlaces } from './training';
import { Button, Card, Chips, Empty, Icon, makeStyles, Notice, UiThemeProvider, confirmAction, dateTime, radius, touch, type, useUiTheme } from './ui';

type Add = (type: string, payload: Record<string, unknown>, entity?: Entity) => Promise<void>;
export const withAll = (items: Entity[]) => [{ value: '', label: 'Все' }, ...items.map(item => ({ value: asText(item.id), label: entityName(item) }))];

/** Name and one grey line of an athlete row; pressing opens the athlete card. */
export function AthleteName({ athlete, line, onPress }: { athlete: Entity; line: string; onPress?: (athlete: Entity) => void }) {
  const { colors } = useUiTheme();
  const s = useStyles();
  return <Pressable testID={`athlete-row-${asText(athlete.id)}`} accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={`${entityName(athlete)}. ${line}`} accessibilityHint={onPress ? 'Открывает карточку спортсмена' : undefined} disabled={!onPress} onPress={() => onPress?.(athlete)} style={s.nameArea}>
    <View style={{ flex: 1 }}><Text style={s.name}>{entityName(athlete)}</Text><Text style={s.groups}>{line}</Text></View>
    {onPress ? <Icon name="chevron" color={colors.muted} size={18} /> : null}
  </Pressable>;
}

/** 0.8.1: athletes added on this phone and not sent yet. */
export function WaitingAthletes({ waiting }: { waiting: PendingAthlete[] }) {
  const s = useStyles();
  return waiting.length ? <View testID="athletes-pending-new"><Card style={s.waiting}>
    <Text style={s.name}>Добавлены на этом устройстве, ждут отправки: {waiting.length}</Text>
    <Text style={s.groups}>{waiting.map(item => item.name).join(', ')}</Text>
    <Text style={s.help}>Они появятся в списке после синхронизации, тогда их можно будет распределить по группам.</Text>
  </Card></View> : null;
}

/** Collapsed block of athletes kept for history only (formerAthletes): left the coach's groups or train in another club. */
export function FormerAthletes({ collections, staff, search, onAthletePress }: { collections: Collections; staff: Staff; search: string; onAthletePress?: (athlete: Entity) => void }) {
  const s = useStyles();
  const [open, setOpen] = useState(false);
  const former = formerAthletes(collections, staff.role, search);
  if (!former.length) return null;
  // 0.8.2: a club leader's list also holds former members who train nowhere now (not only those of another club).
  const elsewhereOnly = staff.role !== 'coach' && former.every(athlete => athlete.placedElsewhere === true);
  const title = elsewhereOnly ? 'Занимаются в другом клубе' : 'Ушли из ваших групп';
  const line = (athlete: Entity) => staff.role !== 'coach' && athlete.placedElsewhere === true ? 'Занимается в группе другого клуба' : 'Больше не занимается в ваших группах';
  return <View style={{ marginTop: 16 }}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={s.formerHead}>
      <Text style={[s.listTitle, { marginTop: 0, marginBottom: 0, flex: 1 }]}>{title}: {former.length}</Text>
      <Text style={s.groups}>{open ? 'Свернуть' : 'Показать'}</Text>
    </Pressable>
    <Text style={s.help}>{staff.role === 'coach' ? 'Их посещения ваших занятий сохранены. Сейчас они не занимаются в ваших группах.' : elsewhereOnly ? 'Раньше занимались в ваших группах, сейчас — в группе другого клуба. История посещений сохранена.' : 'Раньше занимались в ваших группах. История посещений сохранена, данные меняет их клуб или администратор.'}</Text>
    {open ? former.map(athlete => <Card key={asText(athlete.id)} style={s.row}><AthleteName athlete={athlete} line={line(athlete)} onPress={onAthletePress} /></Card>) : null}
  </View>;
}

type ListProps = {
  collections: Collections; staff: Staff; accent: string; onAthletePress?: (athlete: Entity) => void;
  /** 0.8.1: athletes added on this phone and not sent yet (pendingNewAthletes of the outbox). */
  pending?: PendingAthlete[];
};

/**
 * 0.9.1 «Спортсмены» list (spec §6): search on top, then «Зал» and «Группа» that really narrow the list («Клуб» only
 * when there is more than one), «Без группы» (editors) and «Не занимаются». The header names what is shown
 * (listTitle). Group distribution is its own screen (src/athletes/DistributionScreen.tsx).
 */
export function AthleteList({ collections, staff, accent, onAthletePress, pending = [] }: ListProps) {
  const { colors } = useUiTheme();
  const s = useStyles();
  const [clubChoice, setClub] = useRemembered('list:club', '');
  const [pointChoice, setPoint] = useRemembered('list:point', '');
  const [groupChoice, setGroup] = useRemembered('list:group', '');
  const [search, setSearch] = useRemembered('list:search', '');
  const [unassignedOn, setUnassigned] = useRemembered('list:unassigned', false);
  const [inactiveOn, setInactive] = useRemembered('list:inactive', false);
  const editor = staff.role !== 'coach';
  // 0.8.1: a choice that is no longer offered (archived after a sync) counts as «Все» instead of emptying the list.
  const allClubs = trainingPlaces(collections, '', '').clubs;
  const clubId = allClubs.length > 1 ? offeredOrAll(allClubs, clubChoice) : '';
  const points = trainingPlaces(collections, clubId, '').points;
  const pointId = offeredOrAll(points, pointChoice);
  const groups = trainingPlaces(collections, clubId, pointId).groups;
  const groupId = offeredOrAll(groups, groupChoice);
  const filters: ListFilters = { search, clubId, pointId, groupId, unassigned: editor && unassignedOn, inactive: inactiveOn };
  const visible = listAthletes(collections, filters, staff.role);
  const inactiveHidden = inactiveOn ? 0 : listAthletes(collections, { ...filters, inactive: true }, staff.role).length;
  const nameOf = (items: Entity[], id: string) => { const found = id ? items.find(item => sameId(item.id, id)) : undefined; return found ? entityName(found) : ''; };
  const named = { search, unassigned: filters.unassigned, inactive: inactiveOn, groupName: filters.unassigned ? '' : nameOf(groups, groupId), hallName: nameOf(points, pointId), clubName: nameOf(allClubs, clubId) };
  const waiting = editor && !groupId && !inactiveOn ? pending.filter(item => (!pointId || !item.pointId || sameId(item.pointId, pointId)) && (!filters.unassigned || !item.groupId)) : [];
  const empty = emptyListHint(named, (collections.athletes || []).length > 0, inactiveHidden);
  return <UiThemeProvider accent={accent}><View>
    <TextInput testID="athletes-search" accessibilityLabel="Найти спортсмена" placeholder="Найти: фамилия или имя" placeholderTextColor={colors.faint} value={search} onChangeText={setSearch} style={[s.input, { marginTop: 12 }]} />
    {allClubs.length > 1 ? <Chips label="Клуб" items={withAll(allClubs)} value={clubId} onChange={value => { setClub(value); setPoint(''); setGroup(''); }} /> : null}
    <Chips label="Зал" items={withAll(points)} value={pointId} onChange={value => { setPoint(value); setGroup(''); }} />
    <Chips label="Группа" items={withAll(groups)} value={filters.unassigned ? '' : groupId} onChange={value => { setGroup(value); if (value) setUnassigned(false); }} />
    {editor || inactiveHidden || inactiveOn ? <View style={s.options}>
      {editor ? <Button testID="athletes-filter-unassigned" title={`${filters.unassigned ? '✓ ' : ''}Без группы`} kind={filters.unassigned ? 'solid' : 'outline'} accent={accent} onPress={() => { setUnassigned(!unassignedOn); if (!unassignedOn) setGroup(''); }} /> : null}
      {inactiveHidden || inactiveOn ? <Button testID="athletes-filter-inactive" title={`${inactiveOn ? '✓ ' : ''}Не занимаются`} kind={inactiveOn ? 'solid' : 'outline'} accent={accent} onPress={() => setInactive(!inactiveOn)} /> : null}
    </View> : null}
    <Text accessibilityRole="header" testID="athletes-list-title" style={s.listTitle}>{listTitle(named, visible.length)}</Text>
    <WaitingAthletes waiting={waiting} />
    {visible.map(athlete => {
      const names = liveGroups(collections, athlete.id).map(entityName);
      const line = [names.join(', ') || 'Группа не назначена', athleteStatus(athlete) === 'inactive' ? 'не занимается' : ''].filter(Boolean).join(' · ');
      return <Card key={asText(athlete.id)} style={s.row}><AthleteName athlete={athlete} line={line} onPress={onAthletePress} /></Card>;
    })}
    {!visible.length ? <Empty title={empty.title} detail={empty.detail} /> : null}
    <FormerAthletes collections={collections} staff={staff} search={search} onAthletePress={onAthletePress} />
  </View></UiThemeProvider>;
}

type TrainerMarkProps = {
  lesson: Entity; staff: Staff; accent: string; onCommand: Add;
  /** Synced data; its `staffGrants` give the coaches of the lesson's club for «Провёл другой тренер». */
  collections?: Collections;
  /** Loads the full staff list online (e.g. `() => fetchStaff(base, token)`); adds a «show all coaches» button. */
  loadStaff?: () => Promise<StaffOption[]>;
};

export function TrainerMark({ lesson, staff, accent, onCommand, collections, loadStaff }: TrainerMarkProps) {
  const { colors } = useUiTheme();
  const s = useStyles();
  const [busy, setBusy] = useState(false); const lock = useRef(false); const [error, setError] = useState('');
  const [picking, setPicking] = useState(false); const [loaded, setLoaded] = useState<StaffOption[] | null>(null);
  const [loading, setLoading] = useState(false); const [loadError, setLoadError] = useState('');
  const marked = lesson.conducted === true || lesson.conductedBy != null;
  const allowed = !marked || sameId(lesson.conductedBy, staff.id) || staff.role === 'federation_admin';
  const pending = busy || lesson.conductedPending === true;
  const canSubstitute = staff.role === 'federation_admin' || staff.role === 'club_leader';
  const substitute = lesson.conductedSubstitute === true;
  const candidates = picking ? substituteCandidates(collections || {}, lesson, staff.id, loaded || []) : [];
  async function toggle(conductedBy?: string) {
    if (lock.current || pending || !allowed) return;
    lock.current = true; setBusy(true); setError('');
    try {
      await onCommand('lesson.conducted', { lessonId: lesson.id, conducted: !marked, ...(conductedBy ? { conductedBy: Number(conductedBy) } : {}) }, lesson);
      setPicking(false);
    } catch (e) { setError((e as Error).message); } finally { lock.current = false; setBusy(false); }
  }
  async function loadAll() {
    if (!loadStaff || loading) return;
    setLoading(true); setLoadError('');
    try { setLoaded(await loadStaff()); }
    catch { setLoadError('Не удалось загрузить список тренеров. Проверьте интернет и попробуйте ещё раз.'); }
    finally { setLoading(false); }
  }
  // Server rule: a mark is removed by the person who conducted the lesson or by a federation administrator.
  const pick = (candidate: SubstituteCandidate) => confirmAction('Отметить, кто провёл занятие?', `Занятие провёл ${candidate.name}. Снять отметку потом сможет ${candidate.name} или администратор федерации.`, 'Отметить', () => void toggle(candidate.id), false);
  return <UiThemeProvider accent={accent}><Card>
    <View style={s.markHead}>
      <Text accessibilityRole="header" style={[s.name, { flexShrink: 1 }]}>Кто провёл занятие</Text>
      {marked && substitute ? <View style={s.badge}><Text style={s.badgeText}>Замена</Text></View> : null}
    </View>
    <Text style={s.help}>{marked ? `Провёл: ${asText(lesson.conductedByName) || 'тренер'}${substitute ? ' (замена)' : ''}` : canSubstitute ? 'Тренер пока не отмечен. Отметьте себя или того, кто провёл занятие вместо вас.' : 'Тренер пока не отмечен. Нажмите кнопку, если занятие провели вы.'}{lesson.conductedAt ? ` · ${dateTime(lesson.conductedAt)}` : ''}</Text>
    <Button title={pending ? 'Отметка ждёт отправки' : marked ? 'Снять отметку' : 'Я провёл занятие'} kind={marked && !pending ? 'danger' : 'solid'} accent={accent} disabled={pending || !allowed}
      onPress={() => marked ? confirmAction('Снять отметку?', 'Занятие снова будет считаться не проведённым.', 'Снять отметку', () => void toggle()) : void toggle()} />
    {canSubstitute && !marked && !pending ? <Button title={picking ? 'Отмена' : 'Провёл другой тренер'} kind={picking ? 'quiet' : 'outline'} accent={accent} onPress={() => { setPicking(!picking); setLoadError(''); }} /> : null}
    {picking && !marked && !pending ? <View>
      <Text style={s.help}>Выберите тренера, который провёл занятие.</Text>
      {candidates.map(candidate => <Pressable key={candidate.id} accessibilityRole="button" accessibilityLabel={`Занятие провёл ${candidate.name}`} onPress={() => pick(candidate)} style={({ pressed }) => [s.person, pressed && { opacity: .8 }]}>
        <Text style={[s.name, { flex: 1 }]}>{candidate.name}</Text><Icon name="chevron" color={colors.muted} size={18} />
      </Pressable>)}
      {!candidates.length ? <Text style={s.help}>{loaded ? 'Других тренеров в этом клубе нет.' : 'В данных нет других тренеров этого клуба.'}{loadStaff && !loaded ? ' Загрузите полный список.' : ''}</Text> : null}
      {loadStaff && !loaded ? <Button title={loading ? 'Загружаем…' : 'Показать всех тренеров клуба'} kind="quiet" accent={accent} disabled={loading} onPress={() => void loadAll()} /> : null}
      {loadError ? <Notice tone="error" title="Список не загрузился" detail={loadError} /> : null}
    </View> : null}
    {!allowed ? <Text style={s.help}>Снять отметку может тот, кто провёл занятие, или администратор федерации.</Text> : null}
    {error ? <Notice tone="error" title="Не получилось сохранить" detail={error} /> : null}
  </Card></UiThemeProvider>;
}

const useStyles = makeStyles(({ colors }) => ({
  label: { color: colors.ink, fontSize: type.small, fontWeight: '700', marginTop: 10, marginBottom: 6 },
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginVertical: 6 },
  input: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.s, minHeight: touch + 4, paddingHorizontal: 14, color: colors.ink, fontSize: type.body },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  listTitle: { color: colors.ink, fontSize: type.lead, fontWeight: '800', marginTop: 20, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 12, marginVertical: 4 },
  nameArea: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56, paddingVertical: 4 },
  name: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  groups: { color: colors.muted, fontSize: type.small, lineHeight: 19, marginTop: 2 },
  action: { marginVertical: 0, minWidth: 108, maxWidth: 140, paddingHorizontal: 10 },
  markHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  badge: { backgroundColor: colors.warningBg, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 4 },
  badgeText: { color: colors.warning, fontSize: type.small, fontWeight: '800' },
  waiting: { paddingVertical: 10, paddingHorizontal: 12, marginVertical: 4 },
  formerHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: touch },
  person: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: touch + 8, paddingHorizontal: 12, marginVertical: 4, borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.m, backgroundColor: colors.card },
}));

/** Shared with the «Распределить по группам» screen (src/athletes/DistributionScreen.tsx). */
export { useStyles as useListStyles };
