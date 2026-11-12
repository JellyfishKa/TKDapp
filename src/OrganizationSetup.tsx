import React, { useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { OrgKind, STALE_VERSION_MESSAGE, archiveEntity, createClub, createGroup, createPoint, createSchedule, parseOrgConflict, restoreEntity, updateClub, updateGroup, updatePoint, updateSchedule } from './api';
import { withSession } from './EventTools';
import { OrgNode, WEEKDAYS, canManage, cascadeQuestion, hallsForMove, nameError, orgTree, plural, scheduleError, scheduleTitle } from './orgRules';
import { Collections, Entity, Role, asText, entityName, sameId } from './types';
import { Button, Chips, Empty, Field, makeStyles, Notice, Section, TimePicker, UiThemeProvider, useBlockStyles, confirmAction, radius, type } from './ui';

// `base` is still passed by the caller; staff management (invites, access grants) moved to src/staff/StaffScreen.tsx.
type Props = { base: string; role: Role; collections: Collections; accent: string; onChanged: () => Promise<void> };
type Form = { name: string; address: string; pointId: string; weekday: number; startsTime: string; duration: string };
const emptyForm: Form = { name: '', address: '', pointId: '', weekday: 0, startsTime: '18:00', duration: '60' };
// 0.8.5: a schedule slot is «время в расписании» (an «занятие» is a lesson that actually takes place).
const kindWord: Record<OrgKind, string> = { club: 'клуб', point: 'зал', group: 'группу', schedule: 'время в расписании' };
const childKind: Partial<Record<OrgKind, OrgKind>> = { club: 'point', point: 'group', group: 'schedule' };
const addTitle: Record<OrgKind, string> = { club: '+ Клуб', point: '+ Зал', group: '+ Группа', schedule: '+ Время в расписании' };
const weekdayItems = WEEKDAYS.map((name, index) => ({ value: String(index), label: name }));
const DURATIONS = [45, 60, 90, 120];
const nodeKey = (kind: OrgKind, id: unknown) => `${kind}-${asText(id)}`;
const titleOf = (node: OrgNode) => node.kind === 'schedule' ? scheduleTitle(node.row) : entityName(node.row);

/** «Настройка клубов и залов»: club → halls → groups → schedule; create, edit, archive and restore (online only). */
export function OrganizationSetup({ role, collections, accent, onChanged }: Props) {
  const blockStyles = useBlockStyles();
  const s = useStyles();
  const [showArchive, setShowArchive] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState('');
  const [adding, setAdding] = useState('');
  const [form, setForm] = useState<Form>(emptyForm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const admin = role === 'federation_admin';
  const tree = orgTree(collections, showArchive);
  const patch = (next: Partial<Form>) => setForm(current => ({ ...current, ...next }));

  // `busy` state updates only after a re-render; the ref stops a fast double tap from creating a club, hall or group twice.
  const runLock = useRef(false);
  async function run(action: (base: string, token: string) => Promise<string | void>, conflictAction?: 'update' | 'archive', onCascade?: () => void): Promise<boolean> {
    if (busy || runLock.current) return false;
    runLock.current = true;
    setBusy(true); setError(''); setNotice('');
    try {
      const done = await withSession(action);
      await onChanged();
      if (done) setNotice(done);
      return true;
    } catch (e) {
      const conflict = conflictAction ? parseOrgConflict(e, conflictAction) : null;
      if (conflict?.kind === 'cascade' && onCascade) onCascade();
      else if (conflict?.kind === 'stale') { setError(STALE_VERSION_MESSAGE); await onChanged().catch(() => undefined); }
      else setError(asText((e as Error).message));
      return false;
    } finally { runLock.current = false; setBusy(false); }
  }

  function startEdit(node: OrgNode) {
    const row = node.row;
    setAdding(''); setError(''); setNotice('');
    setEditing(nodeKey(node.kind, row.id));
    setForm({ name: entityName(row), address: asText(row.address), pointId: asText(row.pointId), weekday: Number(row.weekday) || 0,
      startsTime: asText(row.startsTime).slice(0, 5) || '18:00', duration: asText(row.durationMinutes) || '60' });
  }
  function startAdd(kind: OrgKind, parentId: unknown) {
    setEditing(''); setError(''); setNotice('');
    setAdding(nodeKey(kind, parentId)); setForm(emptyForm);
  }
  const formError = (kind: OrgKind) => kind === 'schedule' ? scheduleError(form.weekday, form.startsTime, form.duration) : nameError(form.name);

  async function saveEdit(node: OrgNode) {
    const problem = formError(node.kind);
    if (problem) { setError(problem); return; }
    const { row } = node; const version = Number(row.version) || 0;
    const ok = await run(async (base, token) => {
      if (node.kind === 'club') await updateClub(base, token, row.id, { name: form.name.trim(), version });
      else if (node.kind === 'point') await updatePoint(base, token, row.id, { name: form.name.trim(), address: form.address.trim(), version });
      else if (node.kind === 'group') await updateGroup(base, token, row.id, { name: form.name.trim(), ...(form.pointId && !sameId(form.pointId, row.pointId) ? { pointId: form.pointId } : {}), version });
      else await updateSchedule(base, token, row.id, { weekday: form.weekday, startsTime: form.startsTime.trim(), durationMinutes: Number(form.duration), version });
      return 'Изменения сохранены.';
    }, 'update');
    if (ok) setEditing('');
  }

  function archive(node: OrgNode, cascade = false) {
    void run(async (base, token) => {
      const result = await archiveEntity(base, token, node.kind, node.row.id, cascade ? { cascade: true } : {});
      const removed = Number(result?.removedLessons) || 0;
      return `«${titleOf(node)}» в архиве.${removed ? ` Убрано будущих занятий без отметок: ${removed}.` : ''}`;
    }, 'archive', () => confirmAction(cascadeQuestion(collections, node.kind, node.row.id),
      'Всё вложенное тоже уйдёт в архив. История посещений и оплат сохранится.', 'В архив вместе с ними', () => archive(node, true)));
  }
  function askArchive(node: OrgNode) {
    confirmAction(`Убрать ${kindWord[node.kind]} в архив?`, `«${titleOf(node)}» пропадёт из рабочих списков. Посещения, оплаты и история сохранятся; вернуть можно через «Показать архив».`, 'В архив', () => archive(node));
  }
  function restore(node: OrgNode) {
    void run(async (base, token) => {
      await restoreEntity(base, token, node.kind, node.row.id);
      return node.kind === 'schedule' ? 'Время снова в расписании.'
        : `«${titleOf(node)}» возвращено из архива. Вложенные объекты остались в архиве — верните нужные отдельно.`;
    });
  }

  function create(kind: OrgKind, parentId: unknown) {
    const problem = formError(kind);
    if (problem) { setError(problem); return; }
    if (kind === 'schedule' && (collections.schedules || []).some(s => sameId(s.groupId, parentId) && s.active !== false && Number(s.weekday) === form.weekday
      && asText(s.startsTime).slice(0, 5) === form.startsTime.trim() && Number(s.durationMinutes) === Number(form.duration))) { setError('Такое время уже есть в расписании.'); return; }
    void run(async (base, token) => {
      if (kind === 'club') await createClub(base, token, form.name.trim());
      else if (kind === 'point') await createPoint(base, token, asText(parentId), form.name.trim(), form.address.trim());
      else if (kind === 'group') await createGroup(base, token, asText(parentId), form.name.trim());
      else await createSchedule(base, token, asText(parentId), form.weekday, form.startsTime.trim(), Number(form.duration));
      return 'Добавлено.';
    }).then(ok => { if (ok) { setAdding(''); setForm(emptyForm); } });
  }

  function fields(kind: OrgKind, group?: Entity, submit?: () => void) {
    if (kind === 'schedule') return <>
      <Chips label="День недели" items={weekdayItems} value={String(form.weekday)} onChange={value => patch({ weekday: Number(value) })} />
      {/* 0.8.x: the start is picked from hour and minute chips instead of typed as text. */}
      <TimePicker testID="org-time" label="Начало занятия" value={form.startsTime} onChange={startsTime => patch({ startsTime })} hint="Выберите час, затем минуты." />
      <Chips<string> label="Длительность" items={DURATIONS.map(minutes => ({ value: String(minutes), label: `${minutes} мин`, testID: `org-duration-${minutes}` }))}
        value={DURATIONS.includes(Number(form.duration)) ? form.duration.trim() : ''} onChange={duration => patch({ duration })} />
      <Field testID="org-field-duration" label="Сколько минут длится занятие" value={form.duration} onChangeText={duration => patch({ duration })} keyboardType="numeric" hint="От 1 до 480 минут. Выберите выше или впишите своё." />
    </>;
    const halls = group ? hallsForMove(collections, group) : [];
    return <>
      <Field testID="org-field-name" label="Название" value={form.name} onChangeText={name => patch({ name })} maxLength={255} onSubmit={kind === 'point' ? undefined : submit} />
      {kind === 'point' ? <Field testID="org-field-address" label="Адрес зала" value={form.address} onChangeText={address => patch({ address })} maxLength={500} onSubmit={submit} /> : null}
      {group && halls.length > 1 ? <Chips label="Зал группы" items={halls.map(p => ({ value: asText(p.id), label: entityName(p), testID: `org-move-${asText(p.id)}` }))} value={form.pointId} onChange={pointId => patch({ pointId })} /> : null}
    </>;
  }

  function addForm(kind: OrgKind, parentId: unknown) {
    const key = nodeKey(kind, parentId);
    if (adding !== key) return <Button testID={`org-add-${key}`} title={addTitle[kind]} kind="quiet" disabled={busy} onPress={() => startAdd(kind, parentId)} />;
    return <View style={s.form}>
      {fields(kind, undefined, () => { if (!busy) create(kind, parentId); })}
      <Button testID="org-create" title={busy ? 'Сохраняем…' : 'Создать'} disabled={busy} onPress={() => create(kind, parentId)} />
      <Button title="Отмена" kind="quiet" disabled={busy} onPress={() => setAdding('')} />
    </View>;
  }

  function renderNode(node: OrgNode, depth: number): React.ReactNode {
    const key = nodeKey(node.kind, node.row.id);
    const next = childKind[node.kind];
    const expanded = next ? (open[key] ?? depth === 0) : false;
    const manage = canManage(role, node.kind);
    const active = node.children.filter(c => !c.archived).length;
    const subtitle = node.kind === 'schedule' ? `${asText(node.row.durationMinutes)} мин`
      : node.kind === 'club' ? `${active} ${plural(active, ['зал', 'зала', 'залов'])}`
      : node.kind === 'point' ? [asText(node.row.address), `${active} ${plural(active, ['группа', 'группы', 'групп'])}`].filter(Boolean).join(' · ')
      : `${active} ${plural(active, ['занятие', 'занятия', 'занятий'])} в неделю`;
    return <View key={key} style={[s.node, depth > 0 && s.nested]}>
      <Pressable testID={`org-toggle-${key}`} disabled={!next} accessibilityRole={next ? 'button' : undefined} accessibilityState={next ? { expanded } : undefined}
        onPress={() => setOpen(current => ({ ...current, [key]: !expanded }))} style={[s.head, node.archived && s.archived]}>
        <Text style={s.title}>{next ? (expanded ? '▾ ' : '› ') : ''}{titleOf(node)}{node.archived ? ' (архив)' : ''}</Text>
        {subtitle ? <Text style={s.sub}>{subtitle}</Text> : null}
      </Pressable>
      {manage ? <View style={s.actions}>
        {node.archived
          ? <Button testID={`org-restore-${key}`} title="Вернуть из архива" kind="outline" disabled={busy} onPress={() => restore(node)} />
          : <>
            <Button testID={`org-edit-${key}`} title={editing === key ? 'Не изменять' : 'Изменить'} kind="outline" disabled={busy} onPress={() => editing === key ? setEditing('') : startEdit(node)} />
            <Button testID={`org-archive-${key}`} title="В архив" kind="danger" disabled={busy} onPress={() => askArchive(node)} />
          </>}
      </View> : null}
      {editing === key ? <View style={s.form}>
        {fields(node.kind, node.kind === 'group' ? node.row : undefined)}
        <Button testID="org-save" title={busy ? 'Сохраняем…' : 'Сохранить'} disabled={busy} onPress={() => void saveEdit(node)} />
      </View> : null}
      {expanded && next ? <>
        {node.children.map(child => renderNode(child, depth + 1))}
        {!node.children.length ? <Text style={s.sub}>{next === 'point' ? 'Залов пока нет.' : next === 'group' ? 'Групп пока нет.' : 'Расписания пока нет.'}</Text> : null}
        {!node.archived && canManage(role, next) ? addForm(next, node.row.id) : null}
      </> : null}
    </View>;
  }

  return <UiThemeProvider accent={accent}><View>
    <Notice tone="info" title="Нужен интернет" detail="Изменения сохраняются на сервере. «В архив» не удаляет: посещения, оплаты и история остаются, объект пропадает из рабочих списков." />
    <Button testID="org-show-archive" title={showArchive ? 'Скрыть архив' : 'Показать архив'} kind="quiet" onPress={() => setShowArchive(!showArchive)} />
    {notice ? <Notice tone="success" title={notice} /> : null}
    {error ? <Text accessibilityLiveRegion="polite" style={blockStyles.error}>{error}</Text> : null}
    <Section title="Клубы, залы, группы и расписание" hint="Нажмите на название, чтобы раскрыть, что внутри.">
      {tree.length ? tree.map(node => renderNode(node, 0))
        : <Empty title="Клубов пока нет" detail={admin ? 'Создайте первый клуб ниже.' : 'Клуб создаёт администратор федерации. Обратитесь к нему.'} />}
      {admin ? addForm('club', 'root') : null}
    </Section>
  </View></UiThemeProvider>;
}

const useStyles = makeStyles(({ colors }) => ({
  node: { marginTop: 8 },
  nested: { marginLeft: 12, paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: colors.line },
  head: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: radius.m, padding: 12, minHeight: 48, justifyContent: 'center' },
  archived: { opacity: .55, borderStyle: 'dashed' },
  title: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  sub: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  form: { backgroundColor: colors.card, borderRadius: radius.m, borderWidth: 1, borderColor: colors.line, padding: 12, marginTop: 8 },
}));
