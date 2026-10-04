import { foregroundOn } from './theme';
import React, { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { createClub, createGroup, createInvite, createPoint, createSchedule, grantClub, grantGroup, listStaff, StaffSummary } from './api';
import { getSession } from './local';
import { Collections, Entity, Role, asText, entityName, sameId } from './types';

type Props = { base: string; role: Role; collections: Collections; accent: string; onChanged: () => Promise<void> };
const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

export function OrganizationSetup({ base, role, collections, accent, onChanged }: Props) {
  const clubs = collections.clubs || [];
  const points = collections.points || [];
  const groups = collections.groups || [];
  const schedules = collections.schedules || [];
  const [clubId, setClubId] = useState('');
  const [pointId, setPointId] = useState('');
  const [groupId, setGroupId] = useState('');
  const [clubName, setClubName] = useState('');
  const [pointName, setPointName] = useState('');
  const [address, setAddress] = useState('');
  const [groupName, setGroupName] = useState('');
  const [weekday, setWeekday] = useState(0);
  const [startsTime, setStartsTime] = useState('18:00');
  const [duration, setDuration] = useState('60');
  const [staff, setStaff] = useState<StaffSummary[]>([]);
  const [staffId, setStaffId] = useState(0);
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'coach' | 'club_leader'>('coach');
  const [inviteMessage, setInviteMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selectedClub = clubId || asText(clubs[0]?.id);
  const visiblePoints = points.filter(p => sameId(p.clubId, selectedClub));
  const selectedPoint = visiblePoints.some(p => sameId(p.id, pointId)) ? pointId : asText(visiblePoints[0]?.id);
  const visibleGroups = groups.filter(g => sameId(g.pointId, selectedPoint));
  const selectedGroup = visibleGroups.some(g => sameId(g.id, groupId)) ? groupId : asText(visibleGroups[0]?.id);
  const groupSchedules = schedules.filter(schedule => sameId(schedule.groupId, selectedGroup));
  const existingSchedule = groupSchedules.some(schedule => Number(schedule.weekday) === weekday && asText(schedule.startsTime).slice(0, 5) === startsTime.trim() && Number(schedule.durationMinutes) === Number(duration));

  async function reloadStaff() {
    if (role === 'coach') return;
    const session = await getSession();
    if (session) setStaff(await listStaff(session.base, session.token));
  }
  useEffect(() => { void reloadStaff().catch(e => setError(asText(e.message))); }, [role, base]);
  async function run(action: (base: string, token: string) => Promise<void>) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const session = await getSession();
      if (!session) throw new Error('Войдите в приложение снова');
      await action(session.base, session.token);
      await onChanged();
    } catch (e) { setError(asText((e as Error).message)); }
    finally { setBusy(false); }
  }
  const choose = (items: Entity[], chosen: string, onChoose: (value: string) => void) => <ScrollView horizontal style={s.choices}>{items.map(item => <Pressable key={asText(item.id)} onPress={() => onChoose(asText(item.id))} style={[s.choice, sameId(item.id, chosen) && { backgroundColor: accent }]}><Text style={[s.choiceText, sameId(item.id, chosen) && [s.chosenText, { color: foregroundOn(accent) }]]}>{entityName(item)}</Text></Pressable>)}</ScrollView>;
  const input = (label: string, value: string, onChange: (value: string) => void, placeholder = '') => <View style={s.field}><Text style={s.label}>{label}</Text><TextInput style={s.input} value={value} onChangeText={onChange} placeholder={placeholder} autoCapitalize="sentences" /></View>;
  const button = (title: string, onPress: () => void, disabled = false) => <Pressable accessibilityRole="button" disabled={busy || disabled} onPress={onPress} style={[s.button, { backgroundColor: accent }, (busy || disabled) && s.disabled]}><Text style={[s.buttonText, { color: foregroundOn(accent) }]}>{title}</Text></Pressable>;

  return <View style={s.container}>
    <Text style={s.title}>Настройка занятий</Text>
    <Text style={s.help}>Изменения требуют подключения к серверу. После сохранения список обновится на устройстве.</Text>
    <Text style={s.label}>Клуб</Text>{choose(clubs, selectedClub, value => { setClubId(value); setPointId(''); setGroupId(''); })}
    {role === 'federation_admin' ? <>{input('Новый клуб', clubName, setClubName)}{button('Создать клуб', () => void run(async (base, token) => { const created = await createClub(base, token, clubName.trim()); setClubId(asText(created.id)); setClubName(''); }), clubName.trim().length < 2)}</> : null}
    {selectedClub ? <><Text style={s.label}>Точка занятий</Text>{choose(visiblePoints, selectedPoint, value => { setPointId(value); setGroupId(''); })}{input('Новая точка', pointName, setPointName)}{input('Адрес', address, setAddress)}{button('Создать точку', () => void run(async (base, token) => { const created = await createPoint(base, token, selectedClub, pointName.trim(), address.trim()); setPointId(asText(created.id)); setPointName(''); setAddress(''); }), pointName.trim().length < 2)}</> : null}
    {selectedPoint ? <><Text style={s.label}>Группа</Text>{choose(visibleGroups, selectedGroup, setGroupId)}{input('Новая группа', groupName, setGroupName)}{button('Создать группу', () => void run(async (base, token) => { const created = await createGroup(base, token, selectedPoint, groupName.trim()); setGroupId(asText(created.id)); setGroupName(''); }), groupName.trim().length < 2)}</> : null}
    {selectedGroup ? <><Text style={s.label}>Расписание группы</Text>{groupSchedules.map(schedule => <Text key={asText(schedule.id)} style={s.help}>{weekdays[Number(schedule.weekday)] || '?'} · {asText(schedule.startsTime).slice(0, 5)} · {asText(schedule.durationMinutes)} мин</Text>)}{choose(weekdays.map((name, index) => ({ id: index, name })), asText(weekday), value => setWeekday(Number(value)))}{input('Начало, ЧЧ:ММ', startsTime, setStartsTime)}{input('Длительность, минут', duration, setDuration)}{button(existingSchedule ? 'Уже есть в расписании' : 'Добавить занятие в расписание', () => void run(async (base, token) => { await createSchedule(base, token, selectedGroup, weekday, startsTime.trim(), Number(duration)); }), existingSchedule || !/^([01]\d|2[0-3]):[0-5]\d$/.test(startsTime) || !Number.isInteger(Number(duration)) || Number(duration) < 1 || Number(duration) > 480)}</> : null}
    {role !== 'coach' ? <><Text style={s.title}>Доступ сотрудников</Text>{input('ФИО сотрудника', inviteName, setInviteName)}{input('Электронная почта', inviteEmail, setInviteEmail)}{role === 'federation_admin' ? <><Text style={s.label}>Роль приглашённого</Text>{choose([{ id: 'coach', name: 'Тренер' }, { id: 'club_leader', name: 'Руководитель клуба' }], inviteRole, value => setInviteRole(value as 'coach' | 'club_leader'))}</> : <Text style={s.help}>Руководитель клуба может приглашать тренеров.</Text>}{button('Создать приглашение', () => void run(async (base, token) => {
      const invite = await createInvite(base, token, inviteName.trim(), inviteEmail.trim(), role === 'federation_admin' ? inviteRole : 'coach');
      const message = `TKDapp: сервер ${base}\nПочта: ${inviteEmail.trim()}\nКод приглашения: ${invite.token}\nДействует ${invite.expiresInHours} ч. В приложении выберите «Принять приглашение» и задайте пароль.`;
      setInviteMessage(message);
      setInviteName(''); setInviteEmail('');
      try { await Share.share({ message }); } catch { Alert.alert('Код приглашения', message); }
    }), inviteName.trim().length < 2 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(inviteEmail.trim()))}
      {inviteMessage ? <View style={s.invite}><Text style={s.label}>Код для передачи сотруднику</Text><Text selectable>{inviteMessage}</Text></View> : null}
      <Text style={s.help}>Когда сотрудник примет приглашение, обновите список и выдайте доступ.</Text>
      {button('Обновить список сотрудников', () => void run(async () => { await reloadStaff(); }))}
      {staff.filter(person => person.active && person.role !== 'federation_admin').map(person => <Pressable key={person.id} onPress={() => setStaffId(person.id)} style={[s.person, staffId === person.id && { borderColor: accent }]}><Text style={s.personName}>{person.full_name}</Text><Text>{person.email} · {person.role === 'coach' ? 'тренер' : 'руководитель клуба'}</Text></Pressable>)}
      {role === 'federation_admin' && staff.find(person => person.id === staffId)?.role === 'club_leader' && selectedClub ? button('Выдать руководителю доступ к клубу', () => void run(async (base, token) => { await grantClub(base, token, staffId, selectedClub); Alert.alert('Готово', 'Доступ к клубу выдан'); })) : null}
      {staffId && selectedGroup ? button('Выдать сотруднику доступ к группе', () => void run(async (base, token) => { await grantGroup(base, token, staffId, selectedGroup); Alert.alert('Готово', 'Доступ к группе выдан'); })) : null}
    </> : null}
    {error ? <Text style={s.error}>{error}</Text> : null}
  </View>;
}

const s = StyleSheet.create({
  container: { marginTop: 24, borderTopWidth: 1, borderColor: '#D9E1E6', paddingTop: 14 },
  title: { fontSize: 19, fontWeight: '800', color: '#15293B', marginTop: 12, marginBottom: 8 },
  help: { fontSize: 13, lineHeight: 19, color: '#667887', marginBottom: 10 },
  label: { fontSize: 14, fontWeight: '700', color: '#15293B', marginTop: 10 },
  field: { marginTop: 8 }, input: { borderWidth: 1, borderColor: '#D7E0E5', borderRadius: 10, minHeight: 44, paddingHorizontal: 12, backgroundColor: '#fff' },
  choices: { marginVertical: 8, flexGrow: 0 }, choice: { borderWidth: 1, borderColor: '#CCD8DE', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 8, marginRight: 7 },
  choiceText: { color: '#15293B' }, chosenText: { color: '#fff', fontWeight: '700' },
  button: { padding: 12, borderRadius: 10, marginTop: 8, alignItems: 'center' }, buttonText: { color: '#fff', fontWeight: '800' }, disabled: { opacity: .45 },
  person: { borderWidth: 1, borderColor: '#D7E0E5', borderRadius: 8, padding: 10, marginTop: 7 }, personName: { fontWeight: '700', color: '#15293B' }, error: { backgroundColor: '#FFF0EE', color: '#9D342A', padding: 12, marginTop: 12 },
  invite: { backgroundColor: '#EEF4F6', padding: 12, borderRadius: 8, marginTop: 10 },
});
