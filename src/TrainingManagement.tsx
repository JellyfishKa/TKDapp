import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Collections, Entity, Staff, asText, entityName, sameId } from './types';
import { athleteStatus, isFormerForCoach } from './athletes/athleteStats';
import { StaffOption, SubstituteCandidate, formerAthletes, substituteCandidates, trainingAthletes } from './training';
import { Button, Card, Chips, Empty, Icon, Notice, Section, UiThemeProvider, colors, confirmAction, dateTime, fallbackSecondary, radius, touch, type } from './ui';

type Add = (type: string, payload: Record<string, unknown>, entity?: Entity) => Promise<void>;
type Props = { collections: Collections; staff: Staff; accent: string; onCommand: Add; onAthletePress?: (athlete: Entity) => void };
const withAll = (items: Entity[]) => [{ value: '', label: 'Все' }, ...items.map(item => ({ value: asText(item.id), label: entityName(item) }))];

export function TrainingManagement({ collections, staff, accent, onCommand, onAthletePress }: Props) {
  const [clubId, setClub] = useState(''); const [pointId, setPoint] = useState(''); const [groupId, setGroup] = useState('');
  const [search, setSearch] = useState(''); const [unassigned, setUnassigned] = useState(false); const [rosterOnly, setRosterOnly] = useState(false); const [showInactive, setShowInactive] = useState(false);
  const [error, setError] = useState(''); const [busy, setBusy] = useState<string[]>([]); const locks = useRef(new Set<string>());
  const canEdit = staff.role !== 'coach';
  const clubs = collections.clubs || []; const points = (collections.points || []).filter(p => !clubId || sameId(p.clubId, clubId));
  const groups = (collections.groups || []).filter(g => (!clubId || sameId(g.clubId, clubId) || points.some(p => sameId(p.id, g.pointId))) && (!pointId || sameId(g.pointId, pointId)));
  const selectedGroup = groups.find(g => sameId(g.id, groupId));
  const memberships = collections.memberships || [];
  const visible = trainingAthletes(collections, search, rosterOnly && selectedGroup ? asText(selectedGroup.id) : '', canEdit && unassigned, showInactive, staff.role);
  const former = formerAthletes(collections, staff.role, search);
  const [formerOpen, setFormerOpen] = useState(false);
  const inactiveCount = (collections.athletes || []).filter(athlete => athleteStatus(athlete) === 'inactive' && !isFormerForCoach(collections, athlete, staff.role)).length;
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
  return <UiThemeProvider accent={accent} secondary={fallbackSecondary}><View>
    <Section title="Кто в какой группе" hint="Выберите зал и группу, затем нажмите «В группу» рядом со спортсменом. Один спортсмен может ходить в несколько групп.">
      <Chips label="1. Клуб" items={withAll(clubs)} value={clubId} onChange={value => { setClub(value); setPoint(''); setGroup(''); }} />
      <Chips label="2. Зал, где идут занятия" items={withAll(points)} value={pointId} onChange={value => { setPoint(value); setGroup(''); }} />
      <Chips label="3. Группа" items={withAll(groups)} value={groupId} onChange={value => { setGroup(value); setUnassigned(false); }} />
      <Text style={s.help}>{canEdit
        ? selectedGroup ? `Выбрана группа «${entityName(selectedGroup)}». Другие группы спортсмена не меняются.` : 'Чтобы добавить спортсмена в группу, сначала выберите группу выше.'
        : 'Состав групп меняет руководитель клуба или администратор. Вам доступен просмотр списков.'}</Text>
      <Text style={s.label}>Найти спортсмена</Text>
      <TextInput testID="athletes-search" accessibilityLabel="Поиск спортсмена для распределения" placeholder="Фамилия или имя" placeholderTextColor={colors.faint} value={search} onChangeText={setSearch} style={s.input} />
      <View style={s.options}>
        {selectedGroup ? <Button title={`${rosterOnly ? '✓ ' : ''}Только эта группа`} kind={rosterOnly ? 'solid' : 'outline'} accent={accent} onPress={() => { setRosterOnly(!rosterOnly); setUnassigned(false); }} /> : null}
        {canEdit ? <Button title={`${unassigned ? '✓ ' : ''}Без группы`} kind={unassigned ? 'solid' : 'outline'} accent={accent} onPress={() => { setUnassigned(!unassigned); setRosterOnly(false); }} /> : null}
        {inactiveCount ? <Button title={showInactive ? '✓ Показаны те, кто не занимается' : `Показать тех, кто не занимается (${inactiveCount})`} kind={showInactive ? 'solid' : 'outline'} accent={accent} onPress={() => setShowInactive(!showInactive)} /> : null}
      </View>
    </Section>
    <Text accessibilityRole="header" style={s.listTitle}>{listTitle}: {visible.length}</Text>
    {error ? <Notice tone="error" title="Не получилось сохранить" detail={error} /> : null}
    {visible.map(athlete => {
      const member = memberships.find(m => sameId(m.groupId, selectedGroup?.id) && sameId(m.athleteId, athlete.id));
      const active = !!member && member.active !== false; const pending = !!member?.pendingSync || busy.includes(`${selectedGroup?.id}:${athlete.id}`);
      const names = memberships.filter(m => sameId(m.athleteId, athlete.id) && m.active !== false).map(m => entityName((collections.groups || []).find(g => sameId(g.id, m.groupId)) || { id: m.groupId as string }));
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
    {!visible.length ? <Empty title={hasAthletes ? 'Никого не найдено' : 'Спортсменов пока нет'} detail={hasAthletes ? `Измените поиск или выключите фильтры «Только эта группа» и «Без группы».${inactiveCount && !showInactive ? ' Тех, кто не занимается, показывает отдельная кнопка.' : ''}` : 'Они появятся здесь после добавления спортсменов и обновления данных.'} /> : null}
    {former.length ? <View style={{ marginTop: 16 }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: formerOpen }} onPress={() => setFormerOpen(!formerOpen)} style={s.formerHead}>
        <Text style={[s.listTitle, { marginTop: 0, marginBottom: 0, flex: 1 }]}>Ушли из ваших групп: {former.length}</Text>
        <Text style={s.groups}>{formerOpen ? 'Свернуть' : 'Показать'}</Text>
      </Pressable>
      <Text style={s.help}>Их посещения ваших занятий сохранены. Сейчас они не занимаются в ваших группах.</Text>
      {formerOpen ? former.map(athlete => <Card key={asText(athlete.id)} style={s.row}>
        <Pressable testID={`athlete-row-${asText(athlete.id)}`} accessibilityRole={onAthletePress ? 'button' : undefined} accessibilityLabel={`${entityName(athlete)}. Больше не занимается в ваших группах`} accessibilityHint={onAthletePress ? 'Открывает карточку спортсмена' : undefined} disabled={!onAthletePress} onPress={() => onAthletePress?.(athlete)} style={s.nameArea}>
          <View style={{ flex: 1 }}><Text style={s.name}>{entityName(athlete)}</Text><Text style={s.groups}>Больше не занимается в ваших группах</Text></View>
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
  return <UiThemeProvider accent={accent} secondary={fallbackSecondary}><Card>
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

const s = StyleSheet.create({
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
  formerHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: touch },
  person: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: touch + 8, paddingHorizontal: 12, marginVertical: 4, borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.m, backgroundColor: colors.card },
});
