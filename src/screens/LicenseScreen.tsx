import React from 'react';
import { plural } from '../orgRules';
import { Text, View } from 'react-native';
import { FEATURES, FEATURE_LABELS, FEATURE_OFF_TEXT, License, applicationSize, applicationSizeText, usageRows } from '../license';
import { useLicense } from '../licenseContext';
import { Card, Empty, makeStyles, Notice, ScreenHeader, Section, radius, space, type, useUiTheme } from '../ui';

/** More → «Тариф» (0.8.0): plan, usage against the limits and the features of the plan. */
export function LicenseScreen({ license, onBack }: { license: License | null; onBack: () => void }) {
  const s = useStyles();
  const { accent, colors } = useUiTheme();
  if (!license) return <View>
    <ScreenHeader title="Тариф" onBack={onBack} />
    <Empty title="Сведений о тарифе нет" detail="Сервер федерации их пока не присылает: ограничений нет. Обновите данные, когда сервер обновят." />
  </View>;
  const rows = usageRows(license);
  return <View>
    <ScreenHeader title="Тариф" purpose="Тарифный план федерации и сколько мест уже занято. Данные на момент последнего обновления." onBack={onBack} />
    <Card>
      <Text style={s.plan}>{license.planLabel}</Text>
      <Text style={s.help}>{license.plan === 'individual' ? 'Все функции приложения.' : 'Ограничения по числу клубов, спортсменов и тренеров.'}</Text>
    </Card>
    <Section title="Использование">
      {rows.map(row => <View key={row.kind} testID={`license-usage-${row.kind}`} accessibilityLabel={row.text} style={s.usage}>
        <Text style={[s.usageText, row.full && { color: colors.danger }]}>{row.text}</Text>
        {row.max !== null ? <View style={s.track}>
          <View style={[s.fill, { width: `${Math.min(100, row.max ? (row.used / row.max) * 100 : 100)}%`, backgroundColor: row.full ? colors.danger : accent }]} />
        </View> : null}
      </View>)}
      <Text style={s.help}>{license.limits.application === null ? 'Спортсменов в заявке на турнир — без ограничений.' : `В общей заявке федерации на один турнир — до ${license.limits.application} ${plural(license.limits.application, ['спортсмена', 'спортсменов', 'спортсменов'])} (все клубы вместе).`}</Text>
      {rows.some(row => row.full) ? <Notice tone="warning" title="Лимит тарифа достигнут"
        detail="Новые записи сверх лимита сервер не примет. Отправьте лишнее в архив (клуб), отметьте ушедших спортсменов «не занимается», отключите доступ ушедшему тренеру или обновите тарифный план. Уже внесённые данные остаются доступны." /> : null}
    </Section>
    <Section title="Функции">
      {FEATURES.map(feature => <Text key={feature} style={s.feature}>{license.features[feature] ? '✓' : '—'} {FEATURE_LABELS[feature]}{license.features[feature] ? '' : `: ${FEATURE_OFF_TEXT.toLowerCase()}`}</Text>)}
    </Section>
    <Text style={s.help}>Чтобы изменить тариф, обратитесь к тем, кто обслуживает сервер федерации.</Text>
  </View>;
}

/** «В заявке 34 из 80» on the tournament screens (the federation's combined application, all clubs). */
export function ApplicationSize({ eventId }: { eventId: unknown }) {
  const { colors } = useUiTheme();
  const s = useStyles();
  const { license, outbox } = useLicense();
  const size = applicationSize(license, eventId, outbox);
  if (!size) return null;
  const full = size.max !== null && size.used >= size.max;
  return <Text testID="application-license-size" style={[s.help, full && { color: colors.danger, fontWeight: '700' }]}>
    {applicationSizeText(size)}{full ? '. Лимит тарифа достигнут: новых спортсменов в заявку не добавить.' : ''}
  </Text>;
}

const useStyles = makeStyles(({ colors }) => ({
  plan: { color: colors.ink, fontSize: 24, fontWeight: '800' },
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginVertical: 4 },
  usage: { marginVertical: space.s },
  usageText: { color: colors.ink, fontSize: type.body, fontWeight: '700', fontVariant: ['tabular-nums'] },
  track: { height: 10, borderRadius: radius.s, backgroundColor: colors.line, marginTop: 6, overflow: 'hidden' },
  fill: { height: 10, borderRadius: radius.s },
  feature: { color: colors.ink, fontSize: type.body, lineHeight: 26 },
}));
