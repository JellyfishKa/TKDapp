import React from 'react';
import { plural } from '../orgRules';
import { Text, View } from 'react-native';
import { FEATURES, FEATURE_LABELS, FEATURE_OFF_TEXT, License, applicationSize, applicationSizeText, usageRows } from '../license';
import { useLicense } from '../licenseContext';
import { Card, Empty, makeStyles, Notice, ScreenHeader, Section, radius, space, type, useUiTheme } from '../ui';

/** More → «Возможности» (1.0.0): all features are free and open without limits. */
export function LicenseScreen({ license, onBack }: { license: License | null; onBack: () => void }) {
  const s = useStyles();
  const rows = license ? usageRows(license) : [];
  return <View>
    <ScreenHeader title="Возможности приложения" purpose="Все функции TKDapp доступны бесплатно и без ограничений." onBack={onBack} />
    <Card>
      <Text style={s.plan}>Бесплатная версия 1.0</Text>
      <Text style={s.help}>Без ограничений по количеству клубов, залов, тренеров, спортсменов и заявок на турниры.</Text>
    </Card>
    {rows.length ? <Section title="Текущие данные федерации">
      {rows.map(row => <View key={row.kind} testID={`license-usage-${row.kind}`} accessibilityLabel={row.text} style={s.usage}>
        <Text style={s.usageText}>{row.text}</Text>
      </View>)}
    </Section> : null}
    <Section title="Открытые функции">
      {FEATURES.map(feature => <Text key={feature} style={s.feature}>✓ {FEATURE_LABELS[feature]}</Text>)}
    </Section>
    <Text style={s.help}>Подробные инструкции по подключению бота VK, онлайн-оплат и выгрузок в Excel доступны в руководстве FREE-FEATURES-SETUP.md.</Text>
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
