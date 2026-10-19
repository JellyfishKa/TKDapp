import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { createClub, createGroup, createPoint, createSchedule } from './api';
import { getSession } from './local';
import { Collections, Entity, Role, asText, entityName, sameId } from './types';
import { Button, Chips, Empty, Field, Notice, Row, Section, UiThemeProvider, blockStyles, fallbackSecondary } from './ui';

// `base` is still passed by the caller; staff management (invites, access grants) moved to src/staff/StaffScreen.tsx.
type Props = { base: string; role: Role; collections: Collections; accent: string; onChanged: () => Promise<void> };
const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const toItems = (items: Entity[]) => items.map(item => ({ value: asText(item.id), label: entityName(item) }));

export function OrganizationSetup({ role, collections, accent, onChanged }: Props) {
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selectedClub = clubId || asText(clubs[0]?.id);
  const visiblePoints = points.filter(p => sameId(p.clubId, selectedClub));
  const selectedPoint = visiblePoints.some(p => sameId(p.id, pointId)) ? pointId : asText(visiblePoints[0]?.id);
  const visibleGroups = groups.filter(g => sameId(g.pointId, selectedPoint));
  const selectedGroup = visibleGroups.some(g => sameId(g.id, groupId)) ? groupId : asText(visibleGroups[0]?.id);
  const groupSchedules = schedules.filter(schedule => sameId(schedule.groupId, selectedGroup));
  const existingSchedule = groupSchedules.some(schedule => Number(schedule.weekday) === weekday && asText(schedule.startsTime).slice(0, 5) === startsTime.trim() && Number(schedule.durationMinutes) === Number(duration));
  const admin = role === 'federation_admin';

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

  return <UiThemeProvider accent={accent} secondary={fallbackSecondary}><View>
    <Notice tone="info" title="Нужен интернет" detail="Изменения сохраняются на сервере. После сохранения список на телефоне обновится сам." />

    <Section title="Шаг 1. Клуб" hint="Клуб — организация, под которой работают залы и группы.">
      {clubs.length ? <Chips items={toItems(clubs)} value={selectedClub} onChange={value => { setClubId(value); setPointId(''); setGroupId(''); }} /> : <Empty title="Клубов пока нет" detail={admin ? 'Создайте первый клуб ниже.' : 'Клуб создаёт администратор федерации. Обратитесь к нему.'} />}
      {admin ? <>
        <Field label="Название нового клуба" value={clubName} onChangeText={setClubName} />
        <Button title="Создать клуб" disabled={busy || clubName.trim().length < 2} onPress={() => void run(async (base, token) => { const created = await createClub(base, token, clubName.trim()); setClubId(asText(created.id)); setClubName(''); })} />
      </> : null}
    </Section>

    {selectedClub ? <Section title="Шаг 2. Зал" hint="Зал — место, где проходят занятия: школа, спортзал или секция.">
      {visiblePoints.length ? <Chips items={toItems(visiblePoints)} value={selectedPoint} onChange={value => { setPointId(value); setGroupId(''); }} /> : <Empty title="В этом клубе пока нет залов" detail="Добавьте первый зал ниже." />}
      <Field label="Название нового зала" value={pointName} onChangeText={setPointName} />
      <Field label="Адрес зала" value={address} onChangeText={setAddress} />
      <Button title="Создать зал" disabled={busy || pointName.trim().length < 2} onPress={() => void run(async (base, token) => { const created = await createPoint(base, token, selectedClub, pointName.trim(), address.trim()); setPointId(asText(created.id)); setPointName(''); setAddress(''); })} />
    </Section> : null}

    {selectedPoint ? <Section title="Шаг 3. Группа" hint="Группа — спортсмены, которые занимаются вместе в одно и то же время.">
      {visibleGroups.length ? <Chips items={toItems(visibleGroups)} value={selectedGroup} onChange={setGroupId} /> : <Empty title="В этом зале пока нет групп" detail="Добавьте первую группу ниже." />}
      <Field label="Название новой группы" value={groupName} onChangeText={setGroupName} />
      <Button title="Создать группу" disabled={busy || groupName.trim().length < 2} onPress={() => void run(async (base, token) => { const created = await createGroup(base, token, selectedPoint, groupName.trim()); setGroupId(asText(created.id)); setGroupName(''); })} />
    </Section> : null}

    {selectedGroup ? <Section title="Шаг 4. Расписание группы" hint="По расписанию в приложении появляются занятия, на которых можно отмечать посещение.">
      {groupSchedules.length ? groupSchedules.map(schedule => <Row key={asText(schedule.id)} title={`${weekdays[Number(schedule.weekday)] || '?'}, ${asText(schedule.startsTime).slice(0, 5)}`} subtitle={`${asText(schedule.durationMinutes)} мин`} />) : <Empty title="Расписания пока нет" detail="Выберите день недели, время и длительность ниже и добавьте первое занятие." />}
      <Chips label="День недели" items={weekdays.map((name, index) => ({ value: String(index), label: name }))} value={String(weekday)} onChange={value => setWeekday(Number(value))} />
      <Field label="Начало занятия" value={startsTime} onChangeText={setStartsTime} placeholder="18:00" hint="Часы и минуты через двоеточие, например 18:00." />
      <Field label="Сколько минут длится занятие" value={duration} onChangeText={setDuration} keyboardType="numeric" hint="От 1 до 480 минут." />
      <Button title={existingSchedule ? 'Такое занятие уже есть' : 'Добавить в расписание'}
        disabled={busy || existingSchedule || !/^([01]\d|2[0-3]):[0-5]\d$/.test(startsTime) || !Number.isInteger(Number(duration)) || Number(duration) < 1 || Number(duration) > 480}
        onPress={() => void run(async (base, token) => { await createSchedule(base, token, selectedGroup, weekday, startsTime.trim(), Number(duration)); })} />
    </Section> : null}

    {error ? <Text accessibilityLiveRegion="polite" style={blockStyles.error}>{error}</Text> : null}
  </View></UiThemeProvider>;
}
