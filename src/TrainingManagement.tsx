import React, { useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Collections, Entity, Staff, asText, entityName, sameId } from './types';
import { athleteStatus } from './athletes/athleteStats';
import { PendingAthlete, liveGroups, offeredOrAll } from './athletes/placement';
import { StaffOption, SubstituteCandidate, formerAthletes, substituteCandidates, trainingAthletes, trainingPlaces } from './training';
import { Button, Card, Chips, Empty, Icon, makeStyles, Notice, Section, UiThemeProvider, confirmAction, dateTime, radius, touch, type, useUiTheme } from './ui';

type Add = (type: string, payload: Record<string, unknown>, entity?: Entity) => Promise<void>;
type Props = {
  collections: Collections; staff: Staff; accent: string; onCommand: Add; onAthletePress?: (athlete: Entity) => void;
  /** 0.8.1: athletes added on this phone and not sent yet (pendingNewAthletes of the outbox). */
  pending?: PendingAthlete[];
  /** 0.8.1: «Открыть распределение по группам» from an athlete card starts with the athlete's name and hall. */
  initial?: { search?: string; clubId?: string; pointId?: string };
};
const withAll = (items: Entity[]) => [{ value: '', label: 'Все' }, ...items.map(item => ({ value: asText(item.id), label: entityName(item) }))];

const filterMemory: Record<string, unknown> = {};
/** 0.8.2: sign-out / federation change — the next user must not see the previous user's search and filters. */
export function resetTrainingFilters() { for (const key of Object.keys(filterMemory)) delete filterMemory[key]; }
/** useState that outlives the component for this app session; `override` (when given) wins over the memory. */
function useRemembered<T>(key: string, fallback: T, override?: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    if (override !== undefined) { filterMemory[key] = override; return override; }
    return key in filterMemory ? filterMemory[key] as T : fallback;
  });
  return [value, (next: T) => { filterMemory[key] = next; setValue(next); }];
}

export function TrainingManagement({ collections, staff, accent, onCommand, onAthletePress, pending = [], initial }: Props) {
  const { colors } = useUiTheme();
  const s = useStyles();
  // The «Спортсмены» tab unmounts when the user leaves it: filters are remembered for the session, an explicit
  // focus (`initial`, e.g. from the athlete card) starts from that place instead.
  // The focus object stays set in App after it was used once, so it only wins on its first mount.
  const [fresh] = useState(() => {
    if (!initial || filterMemory.__initial === initial) return false;
    filterMemory.__initial = initial; return true;
  });
  const [clubChoice, setClub] = useRemembered('club', '', fresh ? initial?.clubId || '' : undefined);
  const [pointChoice, setPoint] = useRemembered('point', '', fresh ? initial?.pointId || '' : undefined);
  const [groupChoice, setGroup] = useRemembered('group', '', fresh ? '' : undefined);
  const [search, setSearch] = useRemembered('search', '', fresh ? initial?.search || '' : undefined);
  const [unassigned, setUnassigned] = useRemembered('unassigned', false, fresh ? false : undefined);
  const [rosterOnly, setRosterOnly] = useRemembered('rosterOnly', false, fresh ? false : undefined);
  const [showInactive, setShowInactive] = useRemembered('showInactive', false, fresh ? false : undefined);
  const [error, setError] = useState(''); const [busy, setBusy] = useState<string[]>([]); const locks = useRef(new Set<string>());
  const canEdit = staff.role !== 'coach';
  // 0.8.1: a choice that is no longer offered (archived after a sync) counts as «Все» instead of emptying the list.
  const clubId = offeredOrAll(trainingPlaces(collections, '', '').clubs, clubChoice);
  const pointId = offeredOrAll(trainingPlaces(collections, clubId, '').points, pointChoice);
  const { clubs, points, groups } = trainingPlaces(collections, clubId, pointId);
  const groupId = offeredOrAll(groups, groupChoice);
  const selectedGroup = groups.find(g => sameId(g.id, groupId));
  const memberships = collections.memberships || [];
  const rosterGroup = rosterOnly && selectedGroup ? asText(selectedGroup.id) : '';
  const place = { clubId, pointId };
  const visible = trainingAthletes(collections, search, rosterGroup, canEdit && unassigned, showInactive, staff.role, place);
  const former = formerAthletes(collections, staff.role, search);
  const [formerOpen, setFormerOpen] = useState(false);
  // Counted within the other filters: «(N)» is exactly what the button adds to this list.
  const inactiveCount = trainingAthletes(collections, search, rosterGroup, canEdit && unassigned, true, staff.role, place).filter(athlete => athleteStatus(athlete) === 'inactive').length;
  const waiting = canEdit && !rosterGroup ? pending.filter(item => (!pointId || !item.pointId || sameId(item.pointId, pointId)) && (!unassigned || !item.groupId)) : [];
  async function toggle(athlete: Entity) {
    if (!canEdit || !selectedGroup) return;
    const key = `${selectedGroup.id}:${athlete.id}`;
    const existing = memberships.find(m => sameId(m.groupId, selectedGroup.id) && sameId(m.athleteId, athlete.id));
    if (locks.current.has(key) || existing?.pendingSync) return;
    locks.current.add(key); setBusy([...locks.current]); setError('');
    try { await onCommand('groupMembership.upsert', { groupId: selectedGroup.id, athleteId: athlete.id, active: existing?.active === false || !existing }, existing || { id: key, version: 0 }); }
    catch (e) { setError((e as Error).message); }
    finally { locks.current.delete(key); setBusy([...locks.current]); }
  }
  const listTitle = unassigned ? 'Спортсмены без группы' : rosterOnly && selectedGroup ? `Состав группы «${entityName(selectedGroup)}»` : staff.role === 'federation_admin' ? 'Все спортсмены федерации' : 'Ваши спортсмены';
  const hasAthletes = (collections.athletes || []).length > 0;
  // 0.8.2: a club leader's list also holds former members who train nowhere now (not only those of another club).
  const elsewhereOnly = staff.role !== 'coach' && former.every(athlete => athlete.placedElsewhere === true);
  const formerTitle = elsewhereOnly ? 'Занимаются в другом клубе' : 'Ушли из ваших групп';
  const formerLine = (athlete: Entity) => staff.role !== 'coach' && athlete.placedElsewhere === true ? 'Занимается в группе другого клуба' : 'Больше не занимается в ваших группах';
  return <UiThemeProvider accent={accent}><View>
    <Section title="Кто в какой группе" hint="Выберите зал и группу, затем нажмите «В группу» рядом со спортсменом. Один спортсмен может ходить в несколько групп.">
      <Chips label="1. Клуб" items={withAll(clubs)} value={clubId} onChange={value => { setClub(value); setPoint(''); setGroup(''); setRosterOnly(false); }} />
      <Chips label="2. Зал, где идут занятия" items={withAll(points)} value={pointId} onChange={value => { setPoint(value); setGroup(''); setRosterOnly(false); }} />
      <Chips label="3. Группа" items={withAll(groups)} value={groupId} onChange={value => { setGroup(value); setUnassigned(false); if (!value) setRosterOnly(false); }} />
      <Text style={s.help}>{canEdit
        ? selectedGroup ? `Выбрана группа «${entityName(selectedGroup)}». Другие группы спортсмена не меняются.` : 'Чтобы добавить спортсмена в группу, сначала выберите группу выше.'
        : 'Состав групп меняет руководитель клуба или администратор. Вам доступен просмотр списков.'}</Text>
      <Text style={s.label}>Найти спортсмена</Text>
      <TextInput testID="athletes-search" accessibilityLabel="Поиск спортсмена для распределения" placeholder="Фамилия или имя" placeholderTextColor={colors.faint} value={search} onChangeText={setSearch} style={s.input} />
      <View style={s.options}>
        {selectedGroup ? <Button testID="athletes-filter-roster" title={`${rosterOnly ? '✓ ' : ''}Только эта группа`} kind={rosterOnly ? 'solid' : 'outline'} accent={accent} onPress={() => { setRosterOnly(!rosterOnly); setUnassigned(false); }} /> : null}
        {canEdit ? <Button testID="athletes-filter-unassigned" title={`${unassigned ? '✓ ' : ''}Без группы`} kind={unassigned ? 'solid' : 'outline'} accent={accent} onPress={() => { setUnassigned(!unassigned); setRosterOnly(false); }} /> : null}
        {inactiveCount || showInactive ? <Button testID="athletes-filter-inactive" title={showInactive ? '✓ Показаны те, кто не занимается' : `Показать тех, кто не занимается (${inactiveCount})`} kind={showInactive ? 'solid' : 'outline'} accent={accent} onPress={() => setShowInactive(!showInactive)} /> : null}
      </View>
    </Section>
    <Text accessibilityRole="header" style={s.listTitle}>{listTitle}: {visible.length}</Text>
    {error ? <Notice tone="error" title="Не получилось сохранить" detail={error} /> : null}
    {waiting.length ? <View testID="athletes-pending-new"><Card style={s.waiting}>
      <Text style={s.name}>Добавлены на этом устройстве, ждут отправки: {waiting.length}</Text>
      <Text style={s.groups}>{waiting.map(item => item.name).join(', ')}</Text>
      <Text style={s.help}>Они появятся в списке после синхронизации, тогда их можно будет распределить по группам.</Text>
    </Card></View> : null}
    {visible.map(athlete => {
      const member = memberships.find(m => sameId(m.groupId, selectedGroup?.id) && sameId(m.athleteId, athlete.id));
      const active = !!member && member.active !== false; const pending = !!member?.pendingSync || busy.includes(`${selectedGroup?.id}:${athlete.id}`);
      const names = liveGroups(collections, athlete.id).map(entityName);
      const groupsText = [names.join(', ') || 'Группа не назначена', athleteStatus(athlete) === 'inactive' ? 'не занимается' : ''].filter(Boolean).join(' · ');
      return <Card key={asText(athlete.id)} style={s.row}>
        <Pressable testID={`athlete-row-${asText(athlete.id)}`} accessibilityRole={onAthletePress ? 'button' : undefined} accessibilityLabel={`${entityName(athlete)}. ${groupsText}`} accessibilityHint={onAthletePress ? 'Открывает карточку спортсмена' : undefined} disabled={!onAthletePress} onPress={() => onAthletePress?.(athlete)} style={s.nameArea}>
          <View style={{ flex: 1 }}><Text style={s.name}>{entityName(athlete)}</Text><Text style={s.groups}>{groupsText}</Text></View>
          {onAthletePress ? <Icon name="chevron" color={colors.muted} size={18} /> : null}
        </Pressable>
        {canEdit && selectedGroup ? <Button
          title={pending ? 'Ждёт отправки' : active ? 'Убрать из группы' : 'В группу'}
          kind={active && !pending ? 'danger' : 'solid'} accent={accent} disabled={pending} style={s.action}
          onPress={() => active
            ? confirmAction('Убрать из группы?', `${entityName(athlete)} перестанет входить в состав группы «${entityName(selectedGroup)}». Другие группы не изменятся.`, 'Убрать', () => void toggle(athlete))
            : void toggle(athlete)} /> : null}
      </Card>;
    })}
    {!visible.length ? <Empty title={hasAthletes ? 'Никого не найдено' : 'Спортсменов пока нет'} detail={hasAthletes ? `Измените поиск, выберите «Все» в клубе и зале или выключите фильтры «Только эта группа» и «Без группы».${inactiveCount && !showInactive ? ' Тех, кто не занимается, показывает отдельная кнопка.' : ''}` : 'Они появятся здесь после добавления спортсменов и обновления данных.'} /> : null}
    {former.length ? <View style={{ marginTop: 16 }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: formerOpen }} onPress={() => setFormerOpen(!formerOpen)} style={s.formerHead}>
        <Text style={[s.listTitle, { marginTop: 0, marginBottom: 0, flex: 1 }]}>{formerTitle}: {former.length}</Text>
        <Text style={s.groups}>{formerOpen ? 'Свернуть' : 'Показать'}</Text>
      </Pressable>
      <Text style={s.help}>{staff.role === 'coach' ? 'Их посещения ваших занятий сохранены. Сейчас они не занимаются в ваших группах.' : elsewhereOnly ? 'Раньше занимались в ваших группах, сейчас — в группе другого клуба. История посещений сохранена.' : 'Раньше занимались в ваших группах. История посещений сохранена, данные меняет их клуб или администратор.'}</Text>
      {formerOpen ? former.map(athlete => <Card key={asText(athlete.id)} style={s.row}>
        <Pressable testID={`athlete-row-${asText(athlete.id)}`} accessibilityRole={onAthletePress ? 'button' : undefined} accessibilityLabel={`${entityName(athlete)}. ${formerLine(athlete)}`} accessibilityHint={onAthletePress ? 'Открывает карточку спортсмена' : undefined} disabled={!onAthletePress} onPress={() => onAthletePress?.(athlete)} style={s.nameArea}>
          <View style={{ flex: 1 }}><Text style={s.name}>{entityName(athlete)}</Text><Text style={s.groups}>{formerLine(athlete)}</Text></View>
          {onAthletePress ? <Icon name="chevron" color={colors.muted} size={18} /> : null}
        </Pressable>
      </Card>) : null}
    </View> : null}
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
