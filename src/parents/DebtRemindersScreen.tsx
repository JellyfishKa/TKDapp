import React, { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { OnCommand, useCommandRunner } from '../athletes/athleteUi';
import { featureOn } from '../license';
import { useLicense } from '../licenseContext';
import { plural } from '../orgRules';
import { currentPeriod, shiftPeriod } from '../monthlyPayments';
import { Collections } from '../types';
import { Button, Card, Chips, confirmAction, Empty, Field, Icon, makeStyles, Notice, periodLabel, ScreenHeader, touch, type, useUiTheme } from '../ui';
import { REMINDER_MAX, buildDebtReminder, debtorFamilies } from './debtReminders';
import { PARENT_BOT_OFF_TEXT } from './parentBot';

type Props = { collections: Collections; accent: string; onCommand: OnCommand; onBack: () => void };

/**
 * 0.9.0 «Напомнить об оплате»: the bot writes to the parents of the athletes of your groups who owe for the month.
 * The texts come from the debt rules of the payments tab; the sender may rewrite one or write his own for everybody.
 * The reminder only tells what is owed: nothing here creates or changes a charge or a payment (parentReminder.send).
 */
export function DebtRemindersScreen({ collections, accent, onCommand, onBack }: Props) {
  const s = useStyles();
  const { colors } = useUiTheme();
  const { license } = useLicense();
  const runner = useCommandRunner(onCommand);
  const now = currentPeriod();
  const [period, setPeriod] = useState(now);
  const [skipped, setSkipped] = useState<Record<string, boolean>>({});
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState('');
  const [common, setCommon] = useState('');
  const [queued, setQueued] = useState(false);
  const enabled = featureOn(license, 'parents');
  const families = useMemo(() => debtorFamilies(collections, period), [collections, period]);
  const chosen = families.filter(family => family.parents > 0 && !skipped[family.familyId]);

  function pickPeriod(value: string) { setPeriod(value); setSkipped({}); setTexts({}); setEditing(''); setQueued(false); runner.setError(''); }
  function fillAll() { setTexts(current => ({ ...current, ...Object.fromEntries(chosen.map(family => [family.familyId, common])) })); }
  function send() {
    const draft = buildDebtReminder(license, chosen, texts);
    if (!draft.ok) { runner.setError(draft.error); return; }
    confirmAction('Отправить напоминания?', `Сообщение в VK получат: ${chosen.length} ${plural(chosen.length, ['семья', 'семьи', 'семей'])}.`, 'Отправить',
      () => void runner.run([draft]).then(done => { if (done) { setQueued(true); setTexts({}); setEditing(''); } }));
  }

  return <View>
    <ScreenHeader title="Напомнить об оплате" purpose="Бот VK пришлёт родителям, сколько не оплачено" onBack={onBack} />
    {!enabled ? <Notice tone="warning" title={PARENT_BOT_OFF_TEXT} /> : null}
    <Chips label="Месяц" value={period} onChange={pickPeriod}
      items={[{ value: now, label: periodLabel(now, true) }, { value: shiftPeriod(now, -1), label: periodLabel(shiftPeriod(now, -1), true) }]} />
    {queued ? <Notice tone="success" title="Напоминания уйдут, когда телефон отправит изменения на сервер." /> : null}
    {runner.error ? <Notice tone="error" title="Не получилось" detail={runner.error} /> : null}

    {!families.length ? <Empty title="Долгов за этот месяц нет" detail="Когда кто-то из ваших спортсменов задолжает, он появится здесь." /> : null}
    {families.map(family => {
      const linked = family.parents > 0;
      const on = linked && !skipped[family.familyId];
      const text = texts[family.familyId] ?? family.text;
      return <Card key={family.familyId}>
        <Pressable testID={`debt-family-${family.familyId}`} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: !linked || !enabled }}
          disabled={!linked || !enabled} onPress={() => setSkipped(current => ({ ...current, [family.familyId]: on }))} style={[s.line, !linked && s.muted]}>
          <View style={[s.box, on && { backgroundColor: accent, borderColor: accent }]}>{on ? <Icon name="check" size={18} color={colors.card} /> : null}</View>
          <View style={s.body}>
            <Text style={s.name}>{family.parentName}</Text>
            {linked ? null : <Text style={s.small}>Родитель не подключён к боту VK</Text>}
          </View>
        </Pressable>
        <Text style={[s.small, !linked && s.muted]}>{text}</Text>
        {linked && enabled ? editing === family.familyId
          ? <View>
            <Field testID={`debt-text-${family.familyId}`} label="Текст напоминания" value={text} multiline maxLength={REMINDER_MAX}
              onChangeText={value => setTexts(current => ({ ...current, [family.familyId]: value }))} />
            <Button title="Готово" kind="outline" onPress={() => setEditing('')} />
          </View>
          : <Button testID={`debt-edit-${family.familyId}`} title="Изменить текст" kind="quiet" onPress={() => setEditing(family.familyId)} /> : null}
      </Card>;
    })}

    {families.length && enabled ? <Card>
      <Field testID="debt-common-text" label="Свой текст для всех" value={common} multiline maxLength={REMINDER_MAX} onChangeText={setCommon}
        hint="Заменит текст у всех выбранных родителей" />
      <Button title="Подставить всем выбранным" kind="outline" disabled={!common.trim() || !chosen.length} onPress={fillAll} />
    </Card> : null}
    {families.length && enabled ? <Button testID="debt-send" title={`Отправить: ${chosen.length}`} accent={accent} disabled={!chosen.length || runner.busy} onPress={send} /> : null}
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: touch, paddingVertical: 4 },
  muted: { opacity: 0.6 },
  box: { width: 28, height: 28, borderRadius: 6, borderWidth: 2, borderColor: colors.lineStrong, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1 },
  name: { color: colors.ink, fontSize: type.body, fontWeight: '800' },
  small: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: 2 },
}));
