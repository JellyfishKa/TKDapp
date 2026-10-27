import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { EventBilling } from '../EventBilling';
import { equipmentTotals, isEquipmentCharge } from '../equipmentSales';
import { featureOn } from '../license';
import { plural } from '../orgRules';
import { useNavigation } from '../navigation';
import type { AppData } from '../sync';
import { asText, entityName, sameId } from '../types';
import { WebsitePayments } from '../WebsitePaymentsPanel';
import { Button, Chips, chargeAmountText, chargeDiscount, chargeLabel, date, Empty, id, kopecksToInput, makeStyles, moneyKopecks, radius, Row, ScreenHeader, Section, space, type, useUiTheme } from '../ui';
import { MonthlyPaymentsPanel } from './MonthlyPaymentsPanel';
import type { AddCommand, OpenForm } from './shared';

type Segment = 'monthly' | 'bills' | 'equipment' | 'site';
const settleableKinds = ['event', 'camp', 'travel', 'lodging', 'monthly_subscription', 'annual_membership', 'single_group_lesson', 'individual_lesson'];

/** «Оплаты»: outstanding bills, accepting cash/transfer for event bills, creating event bills, website payments. */
export function PaymentsScreen({ data, add, openForm, onChanged }: { data: AppData; add?: AddCommand; openForm: OpenForm; onChanged: () => Promise<void> }) {
  const s = useStyles();
  const { accent } = useUiTheme();
  const collections = data.collections;
  const athletes = collections.athletes || [];
  const nav = useNavigation();
  // Equipment is paid on the spot (cash/transfer): it is never a bill or a debt and has its own block below.
  // Cancelled bills are neither a debt nor payable (the server refuses to settle them).
  const charges = (collections.charges || []).filter(c => !isEquipmentCharge(c) && c.status !== 'cancelled');
  const leader = data.staff.role === 'club_leader' || data.staff.role === 'federation_admin';
  const equipment = leader ? equipmentTotals(collections) : null;
  const outstanding = charges.filter(c => !c.reconciliationRequired).reduce((n, c) => n + Math.max(0, Number(c.amountKopecks || 0) - Number(c.paidKopecks || 0)), 0);
  const toCheck = charges.filter(c => c.reconciliationRequired).length;
  // 0.8.5: one long feed became four segments; «Абонементы» is what staff open the tab for most often.
  const [segment, setSegment] = useState<Segment>('monthly');
  const online = featureOn(data.license, 'onlinePayments');
  const segments: Array<{ value: Segment; label: string; testID: string }> = [
    { value: 'monthly', label: 'Абонементы', testID: 'payments-segment-monthly' }, { value: 'bills', label: 'Счета', testID: 'payments-segment-bills' },
    { value: 'equipment', label: 'Экипировка', testID: 'payments-segment-equipment' },
    ...(online ? [{ value: 'site' as const, label: 'Сайт', testID: 'payments-segment-site' }] : []),
  ];
  const shown: Segment = segment === 'site' && !online ? 'monthly' : segment;

  return <View>
    <ScreenHeader title="Оплаты" purpose="Кто сколько должен и что уже оплачено." />
    <View style={s.summary}>
      <Text style={s.summaryLabel}>Осталось получить</Text>
      <Text style={s.summaryAmount}>{moneyKopecks(outstanding)}</Text>
      <Text style={s.summaryHint}>{toCheck ? `Без ${toCheck} ${plural(toCheck, ['старого платежа, который', 'старых платежей, которые', 'старых платежей, которые'])} нужно сверить вручную.` : 'Сумма по всем неоплаченным счетам.'}</Text>
    </View>

    <Chips items={segments} value={shown} onChange={setSegment} />

    {shown === 'monthly' ? <MonthlyPaymentsPanel collections={collections} /> : null}

    {shown === 'equipment' ? <Section title="Экипировка" hint="Добок, пояс, защита: только наличные или перевод.">
      <Button title="Продажа экипировки" kind="outline" onPress={() => nav.navigate({ name: 'equipmentSale' })} accessibilityHint="Выбор спортсмена и запись продажи" testID="equipment-sale-open-tab" />
      {equipment ? <View style={s.totals}>
        <Text style={s.totalsLine}>Сегодня: наличные {moneyKopecks(equipment.today.cash)} · перевод {moneyKopecks(equipment.today.transfer)}</Text>
        <Text style={s.totalsLine}>За месяц: наличные {moneyKopecks(equipment.month.cash)} · перевод {moneyKopecks(equipment.month.transfer)}</Text>
        <Text style={s.summaryHint}>{equipment.count ? `Продаж в этом месяце: ${equipment.count}. Отменённые не учитываются.` : 'В этом месяце продаж ещё не было.'}</Text>
      </View> : null}
    </Section> : null}

    {shown === 'bills' ? <><Section title="Счета" count={charges.length || undefined} hint={charges.length ? 'Счёт можно открыть и отметить оплату наличными или переводом.' : undefined}>
      {charges.length ? charges.map(c => {
        const athlete = athletes.find(a => sameId(a.id, c.athleteId));
        const due = Math.max(0, Number(c.amountKopecks || 0) - Number(c.paidKopecks || 0));
        const settleable = due > 0 && settleableKinds.includes(asText(c.kind));
        return <Row key={id(c)}
          title={chargeLabel(c)}
          subtitle={[athlete ? entityName(athlete) : '', chargeDiscount(c) ? chargeAmountText(c) : '', c.dueAt ? `оплатить до ${date(c.dueAt)}` : '', c.reconciliationRequired ? 'старый платёж, нужно сверить' : ''].filter(Boolean).join(', ')}
          right={c.reconciliationRequired ? 'Сверить' : due === 0 ? 'Оплачено' : moneyKopecks(due)}
          rightIsAction={settleable}
          accessibilityHint={settleable ? 'Открывает приём оплаты' : undefined}
          onPress={settleable ? () => openForm('settlement', { settlementCharge: id(c), settlementAmount: kopecksToInput(due) }) : undefined} />;
      }) : <Empty title="Счетов пока нет" detail="Счета появятся здесь после обновления данных. Счёт за турнир или сборы можно выставить ниже." />}
    </Section>

    <View style={s.block}><EventBilling collections={collections} accent={accent} onChanged={onChanged} role={data.staff.role} onCommand={add} /></View></> : null}
    {/* 0.8.0: website payments and their reconciliation are a feature of the individual tariff. */}
    {shown === 'site' ? <View style={s.block}><WebsitePayments collections={collections} role={data.staff.role} accent={accent} onCommand={add ? (type, payload) => add(type, payload) : undefined} /></View> : null}
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  summary: { backgroundColor: colors.card, borderRadius: radius.l, borderWidth: 1, borderColor: colors.line, padding: space.xl, marginTop: space.m },
  summaryLabel: { color: colors.muted, fontSize: type.body, fontWeight: '700' },
  summaryAmount: { color: colors.ink, fontSize: 34, fontWeight: '800', marginTop: 4, fontVariant: ['tabular-nums'] },
  summaryHint: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: 4 },
  block: { marginTop: space.l },
  totals: { marginTop: space.s },
  totalsLine: { color: colors.ink, fontSize: type.body, lineHeight: 23, fontVariant: ['tabular-nums'] },
}));
