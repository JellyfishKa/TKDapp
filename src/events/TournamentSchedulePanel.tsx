import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { Collections, Entity } from '../types';
import { Button, Chips, date, Field, makeStyles, Row, Section, space, type, useBlockStyles } from '../ui';
import { findTournamentAthletes, orderScheduleValues, tournamentSchedule } from './tournamentSchedule';

const PAGE = 12;
const dayText = (day: string) => /^\d+$/.test(day) ? `День ${day}` : date(day);

export function TournamentSchedulePanel({ collections, eventId }: { collections: Collections; eventId: Entity['id'] }) {
  const athletes = useMemo(() => tournamentSchedule(collections, eventId), [collections, eventId]);
  const slots = useMemo(() => athletes.flatMap(a => a.slots), [athletes]);
  const [query, setQuery] = useState('');
  const [browse, setBrowse] = useState(false);
  const [selectedDay, setDay] = useState('');
  const [selectedMat, setMat] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const b = useBlockStyles();
  const s = useStyles();
  const days = [...new Set(slots.map(row => row.day).filter(Boolean))].sort(orderScheduleValues);
  const day = days.includes(selectedDay) ? selectedDay : '';
  const mats = [...new Set(slots.filter(row => !day || row.day === day).map(row => row.mat).filter(Boolean))].sort(orderScheduleValues);
  const mat = mats.includes(selectedMat) ? selectedMat : '';
  // A corrected or replaced protocol can remove a day or dojang during a sync.
  useEffect(() => {
    if (selectedDay !== day) { setDay(''); setMat(''); }
    else if (selectedMat !== mat) setMat('');
  }, [selectedDay, day, selectedMat, mat]);
  const showResults = browse || !!query.trim();
  const found = showResults ? findTournamentAthletes(athletes, query, day, mat) : [];
  const toggle = () => {
    setBrowse(!browse); setMat(''); setDay(''); setLimit(PAGE);
  };
  if (!athletes.length) return <Section title="Выступления"><Text style={b.help}>В доступных заявках пока нет спортсменов.</Text></Section>;
  return <Section title="Выступления">
    <Field testID="tournament-athlete-search" label="Найти спортсмена" value={query} placeholder="Фамилия или имя"
      onChangeText={text => { setQuery(text); setLimit(PAGE); }} />
    <Row testID="tournament-browse" title={days.length || mats.length ? 'По дням и доянгам' : 'Список спортсменов'}
      subtitle={`Спортсменов в заявках: ${athletes.length}`} right={browse ? 'Скрыть' : 'Показать'} rightIsAction expanded={browse} onPress={toggle} />
    {browse && days.length > 0 && <Chips label="День выступления" value={day} items={[{ value: '', label: 'Все дни' }, ...days.map(d => ({ value: d, label: dayText(d) }))]}
      onChange={d => { setDay(d); setMat(''); setLimit(PAGE); }} />}
    {browse && mats.length > 0 && <Chips label="Доянг" value={mat} items={[{ value: '', label: 'Все доянги' }, ...mats.map(m => ({ value: m, label: `Доянг ${m}` }))]}
      onChange={m => { setMat(m); setLimit(PAGE); }} />}
    {showResults && <>
      <Text style={b.help} accessibilityLiveRegion="polite">{found.length ? `Найдено спортсменов: ${found.length}` : 'Совпадений нет. Измените фамилию или условия поиска.'}</Text>
      {found.slice(0, limit).map(athlete => <View key={athlete.id} style={s.person}>
        <Text style={s.name}>{athlete.name}</Text>
        {athlete.qualifier && <Text style={s.when}>{athlete.qualifier}</Text>}
        {athlete.slots.length === 0 && <Text style={b.help}>Дисциплины пока не указаны.</Text>}
        {athlete.slots.map(slot => <View key={slot.id} style={s.slot}>
          <Text style={s.discipline}>{[slot.label, slot.category].filter(Boolean).join(' · ')}</Text>
          <Text style={s.when}>{[slot.day && dayText(slot.day), slot.time, slot.mat && `Доянг ${slot.mat}`].filter(Boolean).join(' · ') || 'Расписание пока не указано'}</Text>
        </View>)}
      </View>)}
      {found.length > limit && <Button kind="outline" title={`Показать ещё ${Math.min(PAGE, found.length - limit)}`} onPress={() => setLimit(limit + PAGE)} />}
    </>}
  </Section>;
}

const useStyles = makeStyles(({ colors }) => ({
  person: { paddingVertical: space.m, borderBottomWidth: 1, borderColor: colors.line },
  name: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  slot: { marginTop: space.s },
  discipline: { color: colors.ink, fontSize: type.body },
  when: { color: colors.muted, fontSize: type.small, marginTop: 2 },
}));
