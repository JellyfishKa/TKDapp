import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { EventBilling } from '../EventBilling';
import type { AppData } from '../sync';
import { asText, entityName, sameId } from '../types';
import { WebsitePayments } from '../WebsitePaymentsPanel';
import { chargeAmountText, chargeDiscount, chargeLabel, colors, date, Empty, id, kopecksToInput, moneyKopecks, radius, Row, ScreenHeader, Section, space, type, useUiTheme } from '../ui';
import { MonthlyPaymentsPanel } from './MonthlyPaymentsPanel';
import type { OpenForm } from './shared';

const settleableKinds = ['event', 'camp', 'travel', 'lodging', 'monthly_subscription', 'annual_membership', 'single_group_lesson', 'individual_lesson'];

/** «Оплаты»: outstanding bills, accepting cash/transfer for event bills, creating event bills, website payments. */
export function PaymentsScreen({ data, openForm, onChanged }: { data: AppData; openForm: OpenForm; onChanged: () => Promise<void> }) {
  const { accent } = useUiTheme();
  const collections = data.collections;
  const athletes = collections.athletes || [];
  const charges = collections.charges || [];
  const outstanding = charges.filter(c => !c.reconciliationRequired).reduce((n, c) => n + Math.max(0, Number(c.amountKopecks || 0) - Number(c.paidKopecks || 0)), 0);
  const toCheck = charges.filter(c => c.reconciliationRequired).length;

  return <View>
    <ScreenHeader title="Оплаты" purpose="Кто сколько должен и что уже оплачено." />
    <View style={s.summary}>
      <Text style={s.summaryLabel}>Осталось получить</Text>
      <Text style={s.summaryAmount}>{moneyKopecks(outstanding)}</Text>
      <Text style={s.summaryHint}>{toCheck ? `Без ${toCheck} старых платежей, которые нужно сверить вручную.` : 'Сумма по всем неоплаченным счетам.'}</Text>
    </View>

    <MonthlyPaymentsPanel collections={collections} />

    <Section title="Счета" count={charges.length || undefined} hint={charges.length ? 'Счёт можно открыть и отметить оплату наличными или переводом.' : undefined}>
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

    <View style={s.block}><EventBilling collections={collections} accent={accent} onChanged={onChanged} /></View>
    <View style={s.block}><WebsitePayments collections={collections} role={data.staff.role} accent={accent} /></View>
  </View>;
}

const s = StyleSheet.create({
  summary: { backgroundColor: colors.card, borderRadius: radius.l, borderWidth: 1, borderColor: colors.line, padding: space.xl, marginTop: space.m },
  summaryLabel: { color: colors.muted, fontSize: type.body, fontWeight: '700' },
  summaryAmount: { color: colors.ink, fontSize: 34, fontWeight: '800', marginTop: 4, fontVariant: ['tabular-nums'] },
  summaryHint: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: 4 },
  block: { marginTop: space.l },
});
