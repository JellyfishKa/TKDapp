import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { currentPeriod, monthRoster, shiftPeriod, statusLabels } from '../monthlyPayments';
import { useNavigation } from '../navigation';
import { Collections, entityName } from '../types';
import { Button, colors, Empty, Field, id, moneyKopecks, periodLabel, Row, Section, space, type } from '../ui';

const PAGE = 30;

/** «Абонементы за месяц»: who of my groups paid for the month; tap an athlete to accept cash or a transfer. */
export function MonthlyPaymentsPanel({ collections }: { collections: Collections }) {
  const nav = useNavigation();
  const [period, setPeriod] = useState(currentPeriod());
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  // 0.8.3: the roster (a payment per athlete) is built once per data and month; typing only filters it by name.
  const roster = useMemo(() => monthRoster(collections, period), [collections, period]);
  const rows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('ru');
    return query ? roster.filter(row => entityName(row.athlete).toLocaleLowerCase('ru').includes(query)) : roster;
  }, [roster, search]);
  const count = (status: keyof typeof statusLabels) => rows.filter(row => row.payment.status === status).length;
  const move = (offset: number) => { setPeriod(shiftPeriod(period, offset)); setLimit(PAGE); };

  return <Section title="Абонементы за месяц" hint="Нажмите на спортсмена, чтобы принять наличные или перевод. Работает и без интернета.">
    <View style={s.months}>
      <Button title="‹" kind="outline" onPress={() => move(-1)} style={s.arrow} accessibilityLabel="Предыдущий месяц" />
      <Text accessibilityRole="header" style={s.month}>{periodLabel(period, true)}</Text>
      <Button title="›" kind="outline" onPress={() => move(1)} style={s.arrow} accessibilityLabel="Следующий месяц" />
    </View>
    <Text style={s.counts}>Не оплачено: {count('unpaid')} · Частично: {count('partial')} · Оплачено: {count('paid')}</Text>
    <Field label="Поиск по имени" value={search} onChangeText={text => { setSearch(text); setLimit(PAGE); }} placeholder="Например: Иванов" />
    {rows.length ? rows.slice(0, limit).map(({ athlete, payment }) => {
      const amount = payment.amount ?? payment.expected;
      const detail = [
        payment.amount !== null ? `абонемент ${moneyKopecks(payment.amount)}` : amount !== null ? `примерно ${moneyKopecks(amount)}, начисления нет` : 'начисления нет',
        payment.paid ? `оплачено ${moneyKopecks(payment.paid)}` : '',
        payment.pending ? 'ждёт отправки' : '',
      ].filter(Boolean).join(', ');
      const right = payment.status === 'paid' ? statusLabels.paid : payment.remaining ? `${statusLabels[payment.status]}\n${moneyKopecks(payment.remaining)}` : statusLabels[payment.status];
      return <Row key={id(athlete)} title={entityName(athlete)} subtitle={detail} right={right} rightIsAction={payment.status !== 'paid'}
        accessibilityHint="Открывает приём оплаты за месяц"
        onPress={() => nav.navigate({ name: 'acceptPayment', athleteId: athlete.id, period })} />;
    }) : <Empty title={search ? 'Никого не нашли' : 'Спортсменов пока нет'} detail={search ? 'Проверьте написание имени.' : 'Здесь появятся спортсмены ваших групп.'} />}
    {rows.length > limit ? <Button title={`Показать ещё (${rows.length - limit})`} kind="quiet" onPress={() => setLimit(limit + PAGE)} /> : null}
  </Section>;
}

const s = StyleSheet.create({
  months: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: space.s },
  arrow: { minWidth: 56, paddingHorizontal: 12 },
  month: { flex: 1, textAlign: 'center', color: colors.ink, fontSize: type.title, fontWeight: '800' },
  counts: { color: colors.muted, fontSize: type.small, marginBottom: space.xs },
});
