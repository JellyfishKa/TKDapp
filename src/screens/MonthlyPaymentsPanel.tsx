import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { currentPeriod, monthRoster, shiftPeriod } from '../monthlyPayments';
import { athletePaymentStatus, PaymentTone, toneChips, toneOrder } from '../paymentStatus';
import { useNavigation } from '../navigation';
import { Collections, entityName } from '../types';
import { Button, Chips, Empty, Field, id, makeStyles, moneyKopecks, periodLabel, Row, Section, space, type } from '../ui';

const PAGE = 30;

/** «Абонементы за месяц»: who of my groups paid for the month; tap an athlete to accept cash or a transfer. */
export function MonthlyPaymentsPanel({ collections }: { collections: Collections }) {
  const s = useStyles();
  const nav = useNavigation();
  const [period, setPeriod] = useState(currentPeriod());
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [onlyDebts, setOnlyDebts] = useState(false);
  // 0.8.3: the roster (a payment per athlete) is built once per data and month; typing only filters it by name.
  // 0.8.5: each row also carries how complete the month is (subscription + equipment / tournament bills), owing first.
  const roster = useMemo(() => monthRoster(collections, period).map(row => ({ ...row, status: athletePaymentStatus(collections, row.athlete.id, period) }))
    .sort((a, b) => toneOrder[a.status.tone] - toneOrder[b.status.tone]), [collections, period]);
  const rows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('ru');
    return roster.filter(row => (!query || entityName(row.athlete).toLocaleLowerCase('ru').includes(query)) && (!onlyDebts || row.status.owes));
  }, [roster, search, onlyDebts]);
  const count = (tone: PaymentTone) => rows.filter(row => row.status.tone === tone).length;
  const move = (offset: number) => { setPeriod(shiftPeriod(period, offset)); setLimit(PAGE); };

  return <Section title="Абонементы за месяц" hint="Нажмите на спортсмена, чтобы принять наличные или перевод. Работает и без интернета.">
    <View style={s.months}>
      <Button title="‹" kind="outline" onPress={() => move(-1)} style={s.arrow} accessibilityLabel="Предыдущий месяц" />
      <Text accessibilityRole="header" style={s.month}>{periodLabel(period, true)}</Text>
      <Button title="›" kind="outline" onPress={() => move(1)} style={s.arrow} accessibilityLabel="Следующий месяц" />
    </View>
    <Text style={s.counts}>Не оплачено: {count('unpaid')} · Частично: {count('partial')} · С долгом: {count('debt')} · Полностью: {count('full')}</Text>
    <Chips items={[{ value: 'all', label: 'Все' }, { value: 'debts', label: 'Только с долгами', testID: 'payments-only-debts' }]}
      value={onlyDebts ? 'debts' : 'all'} onChange={value => { setOnlyDebts(value === 'debts'); setLimit(PAGE); }} />
    <Field label="Поиск по имени" value={search} onChangeText={text => { setSearch(text); setLimit(PAGE); }} placeholder="Например: Иванов" />
    {rows.length ? rows.slice(0, limit).map(({ athlete, payment, status }) => {
      const amount = payment.amount ?? payment.expected;
      const unbilled = payment.amount === null && !payment.paid && !status.debts.length;
      const detail = [
        status.tone === 'full' || (status.tone === 'unpaid' && !status.debts.length) ? '' : status.text,
        payment.amount !== null ? `абонемент ${moneyKopecks(payment.amount)}` : amount !== null ? `ориентир ${moneyKopecks(amount)}, счёт не выставлен` : 'счёт не выставлен',
        payment.paid ? status.sourcesText : '',
        payment.pending ? 'ждёт отправки' : '',
      ].filter(Boolean).join(', ');
      return <Row key={id(athlete)} title={entityName(athlete)} subtitle={detail}
        right={unbilled ? 'Нет счёта' : status.label}
        rightTone={unbilled ? 'neutral' : toneChips[status.tone]}
        accessibilityHint="Открывает приём оплаты за месяц"
        onPress={() => nav.navigate({ name: 'acceptPayment', athleteId: athlete.id, period })} />;
    }) : <Empty title={search ? 'Никого не нашли' : onlyDebts ? 'Долгов нет' : 'Спортсменов пока нет'}
      detail={search ? 'Проверьте написание имени.' : onlyDebts ? 'За этот месяц все заплатили полностью.' : 'Здесь появятся спортсмены ваших групп.'} />}
    {rows.length > limit ? <Button title={`Показать ещё (${rows.length - limit})`} kind="quiet" onPress={() => setLimit(limit + PAGE)} /> : null}
  </Section>;
}

const useStyles = makeStyles(({ colors }) => ({
  months: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: space.s },
  arrow: { minWidth: 56, paddingHorizontal: 12 },
  month: { flex: 1, textAlign: 'center', color: colors.ink, fontSize: type.title, fontWeight: '800' },
  counts: { color: colors.muted, fontSize: type.small, marginBottom: space.xs },
}));
