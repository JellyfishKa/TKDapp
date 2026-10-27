import React, { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Collections, Entity, Role, asText, entityName, sameId } from '../types';
import { live } from '../archive';
import { Button, Card, Chips, confirmAction, dateInputError, dateInputToIso, Empty, Field, isoToDateInput, makeStyles, maskDateInput, Notice, ScreenHeader, Section, type } from '../ui';
import { activeDaysOff, canEditDayOff, dayOffClubLabel, dayOffError, dayOffRange, isArchivedDayOff, lessonsToCancel } from './daysOff';

type Props = {
  collections: Collections;
  role: Role;
  onCommand: (type: string, payload: Record<string, unknown>, entity?: Entity) => Promise<void>;
  onBack: () => void;
};

const FEDERATION = 'federation';
type Draft = { clubId: string; from: string; to: string; title: string };

/**
 * 0.7.0 «Выходные и праздники» (club leaders and the federation administrator). A day off cancels the not conducted
 * lessons of its club (or of every club) in its range; archiving it brings them back. Works offline (dayoff.* commands).
 */
export function DaysOffScreen({ collections, role, onCommand, onBack }: Props) {
  const s = useStyles();
  const admin = role === 'federation_admin';
  const clubs = live(collections.clubs);
  const firstClub = clubs[0] ? asText(clubs[0].id) : '';
  const empty = (): Draft => ({ clubId: admin ? FEDERATION : firstClub, from: '', to: '', title: '' });
  const [draft, setDraft] = useState<Draft>(empty);
  const [editing, setEditing] = useState<Entity | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [showArchived, setShowArchived] = useState(false);
  const active = activeDaysOff(collections);
  const archived = (collections.daysOff || []).filter(isArchivedDayOff);

  const dateFrom = dateInputToIso(draft.from);
  const dateTo = draft.to.trim() ? dateInputToIso(draft.to) : dateFrom;
  const dates = dateFrom && dateTo ? { dateFrom, dateTo } : null;
  const clubId = draft.clubId === FEDERATION ? null : draft.clubId;
  const preview = dates && dates.dateTo >= dates.dateFrom
    ? lessonsToCancel(collections, { id: editing?.id ?? 'draft', clubId, ...dates, title: draft.title }).length : 0;

  function edit(row: Entity) {
    setEditing(row); setError('');
    setDraft({ clubId: row.clubId == null ? FEDERATION : asText(row.clubId), from: isoToDateInput(row.dateFrom), to: isoToDateInput(row.dateTo), title: asText(row.title) });
  }
  function reset() { setEditing(null); setDraft(empty()); setError(''); }

  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await work(); } catch (e) { setError((e as Error).message); } finally { lock.current = false; setBusy(false); }
  }
  function save() {
    if (dateFrom === null || dateTo === null || !dates) { setError(dateInputError); return; }
    const problem = dayOffError({ ...dates, title: draft.title });
    if (problem) { setError(problem); return; }
    if (!admin && !clubId) { setError('Выберите клуб'); return; }
    void run(async () => {
      if (editing) await onCommand('dayoff.update', { dayOffId: editing.id, ...dates, title: draft.title.trim() }, editing);
      else await onCommand('dayoff.create', { clubId, ...dates, title: draft.title.trim() });
      reset();
    });
  }
  function archive(row: Entity) {
    confirmAction('Убрать выходные в архив?', `«${asText(row.title)}» (${dayOffRange(row)}). Занятия, отменённые из-за этих выходных, вернутся в расписание.`, 'В архив',
      () => void run(async () => { await onCommand('dayoff.archive', { dayOffId: row.id }, row); if (editing && sameId(editing.id, row.id)) reset(); }));
  }

  const clubItems = [...(admin ? [{ value: FEDERATION, label: 'Вся федерация', testID: 'day-off-club-federation' }] : []),
    ...clubs.map(club => ({ value: asText(club.id), label: entityName(club), testID: `day-off-club-${asText(club.id)}` }))];

  return <View>
    <ScreenHeader title="Выходные и праздники" purpose="Дни без занятий: праздники, каникулы, закрытый зал. Занятия в эти дни не создаются, а уже созданные отменяются." onBack={onBack} />

    <Section title={editing ? 'Изменить выходные' : 'Новые выходные'}>
      <Card>
        {editing ? <Text style={s.help}>{dayOffClubLabel(collections, editing)}: клуб у выходных не меняется.</Text>
          : <Chips label="Для кого" value={draft.clubId} onChange={value => setDraft({ ...draft, clubId: value })} items={clubItems} />}
        <Field testID="day-off-title" label="Название" value={draft.title} onChangeText={title => setDraft({ ...draft, title })} maxLength={120} placeholder="Например: Новогодние каникулы" />
        <View style={s.dates}>
          <View style={{ flex: 1 }}><Field testID="day-off-from" label="С" value={draft.from} onChangeText={from => setDraft({ ...draft, from: maskDateInput(from) })} keyboardType="number-pad" maxLength={10} placeholder="ДД.ММ.ГГГГ" /></View>
          <View style={{ flex: 1 }}><Field testID="day-off-to" label="По (включительно)" value={draft.to} onChangeText={to => setDraft({ ...draft, to: maskDateInput(to) })} keyboardType="number-pad" maxLength={10} placeholder="Один день — пусто" /></View>
        </View>
        {preview ? <Text style={s.help}>Будут отменены занятия без отметок: {preview}.</Text> : null}
        <Button testID="day-off-create" title={editing ? 'Сохранить' : 'Добавить выходные'} disabled={busy} onPress={save} />
        {editing ? <Button title="Не менять" kind="quiet" onPress={reset} /> : null}
        {error ? <Notice tone="error" title="Не получилось сохранить" detail={error} /> : null}
      </Card>
    </Section>

    <Section title="Действующие" count={active.length || undefined}>
      {active.length ? active.map(row => <DayOffRow key={asText(row.id)} row={row} collections={collections} editable={canEditDayOff(role, row)}
        onEdit={() => edit(row)} onArchive={() => archive(row)} />)
        : <Empty title="Выходных пока нет" detail="Добавьте праздник или каникулы — занятия в эти дни будут отменены." />}
    </Section>

    {archived.length ? <Section title="В архиве" count={archived.length} action={showArchived ? 'Скрыть' : 'Показать'} onAction={() => setShowArchived(!showArchived)}>
      {showArchived ? archived.map(row => <DayOffRow key={asText(row.id)} row={row} collections={collections} editable={false} onEdit={() => {}} onArchive={() => {}} />) : null}
    </Section> : null}
  </View>;
}

function DayOffRow({ row, collections, editable, onEdit, onArchive }: { row: Entity; collections: Collections; editable: boolean; onEdit: () => void; onArchive: () => void }) {
  const s = useStyles();
  const id = asText(row.id);
  return <Card style={isArchivedDayOff(row) ? s.muted : undefined}>
    <View testID={`day-off-row-${id}`}>
      <Text style={s.title}>{asText(row.title)}</Text>
      <Text style={s.help}>{dayOffRange(row)} · {dayOffClubLabel(collections, row)}{row.pendingSync ? ' · ждёт отправки' : ''}</Text>
    </View>
    {editable ? <View style={s.actions}>
      <Button title="Изменить" kind="outline" onPress={onEdit} style={{ flex: 1 }} />
      <Button testID={`day-off-archive-${id}`} title="В архив" kind="danger" onPress={onArchive} style={{ flex: 1 }} />
    </View> : null}
  </Card>;
}

const useStyles = makeStyles(({ colors }) => ({
  title: { color: colors.ink, fontSize: type.body, fontWeight: '800' },
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginVertical: 4 },
  dates: { flexDirection: 'row', gap: 10 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 6 },
  muted: { backgroundColor: colors.page, opacity: .8 },
}));
