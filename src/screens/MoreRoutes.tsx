import React from 'react';
import { Text, View } from 'react-native';
import { PeriodReports } from '../EventTools';
import { FederationThemeSettings } from '../FederationTheme';
import { OrganizationSetup } from '../OrganizationSetup';
import { isLicenseConflict } from '../license';
import { plural } from '../orgRules';
import type { AppData } from '../sync';
import { Conflict, Federation } from '../types';
import { useBlockStyles, Button, Card, confirmAction, Empty, makeStyles, Notice, Row, ScreenHeader, Section, space, type, useUiTheme } from '../ui';
import { conflictComparison, partialComparison } from './conflictComparison';
import { canRetryConflict, commandLabel, conflictSubject, roleLabel, unsentCount } from './model';

/** «Отправка данных»: what is still on the phone and what the server refused. */
export function SyncScreen({ data, syncing, onSync, onRetry, onDiscard, onBack }: { data: AppData; syncing: boolean; onSync: () => void; onRetry: (c: Conflict) => void; onDiscard: (c: Conflict) => void; onBack: () => void }) {
  const blockStyles = useBlockStyles();
  const s = useStyles();
  const waiting = unsentCount(data);
  return <View>
    <ScreenHeader title="Отправка данных" purpose="Приложение работает без интернета: отметки сохраняются на этом устройстве и отправляются на сервер, когда появится связь." onBack={onBack} />
    <Card>
      <Text style={s.big}>{waiting || data.conflicts.length}</Text>
      <Text style={s.bigLabel}>{waiting ? plural(waiting, ['изменение ждёт отправки', 'изменения ждут отправки', 'изменений ждут отправки']) : data.conflicts.length ? 'Требуют решения' : 'Всё отправлено на сервер'}</Text>
      <Text style={blockStyles.help}>Отметки посещения, новые занятия и другие изменения хранятся на этом устройстве, пока сервер их не примет. Не удаляйте приложение, пока есть изменения в очереди или требующие решения.</Text>
      <Button title={syncing ? 'Отправляем…' : 'Отправить сейчас'} icon="send" large onPress={onSync} disabled={syncing} />
    </Card>

    <Section title="Требуют решения" count={data.conflicts.length} hint="Сервер не принял эти изменения: например, запись уже изменил другой сотрудник.">
      {data.conflicts.length ? data.conflicts.map(c => { const subject = conflictSubject(data.collections, c.command); const comparison = conflictComparison(c, data.collections, data.staff); return <Card key={c.id}>
        <Text style={s.conflictTitle}>{commandLabel(c.command.type, c.command.payload)}</Text>
        {/* 0.8.5: who / which lesson / what amount the refused change was about. */}
        {subject ? <Text testID="conflict-subject" style={s.conflictSubject}>{subject}</Text> : null}
        <Text testID={isLicenseConflict(c) ? 'license-limit-message' : undefined} style={s.conflictReason}>{c.result.error || (c.result.status === 'conflict' ? 'Эту запись уже изменили на сервере.' : 'Сервер отклонил это действие.')}</Text>
        {comparison.map(row => <View key={row.label} style={{ marginVertical: space.s }}>
          <Text style={s.conflictSubject}>{row.label}</Text>
          <Text style={s.conflictReason}>При ответе сервера · {row.server}</Text>
          <Text style={s.conflictSubject}>Ваш вариант · {row.mine}</Text>
        </View>)}
        {c.result.status === 'conflict' && !comparison.length ? <Text style={s.conflictReason}>Подробностей для сравнения нет. Перед повторной отправкой проверьте запись.</Text> : null}
        {comparison.length > 0 && partialComparison(c) ? <Text style={s.conflictReason}>Показана часть полей. Повторная отправка применит всю сохранённую правку. Проверьте остальные данные в карточке.</Text> : null}
        {isLicenseConflict(c) ? <Text style={s.conflictReason}>Это ограничение тарифа: «Отправить ещё раз» сработает, когда освободится место. Тариф — в разделе «Ещё» → «Тариф».</Text> : null}
        {/* 0.8.5: a refusal (no access, invalid data) fails the same way again, so only a version conflict or a tariff limit can be retried. */}
        {canRetryConflict(c) ? <Button title={c.result.status === 'conflict' ? 'Применить мой вариант' : 'Отправить ещё раз'} kind="outline" onPress={() => confirmAction('Отправить ещё раз?', isLicenseConflict(c) ? 'Изменение будет отправлено на сервер снова.' : 'Приложение отправит ваш вариант. Если запись снова изменилась, потребуется новое сравнение.', 'Отправить', () => onRetry(c), false)} />
          : <Text style={s.conflictReason}>Повторная отправка не поможет: сервер откажет по той же причине. Отмените изменение и при необходимости сделайте его заново.</Text>}
        <Button title={c.result.status === 'conflict' ? 'Оставить серверный вариант' : 'Отменить моё изменение'} kind="danger" onPress={() => confirmAction('Отменить изменение?', 'Ваше изменение будет удалено с этого устройства. На сервере останется текущая запись.', 'Отменить изменение', () => onDiscard(c))} />
      </Card>; }) : <Empty title="Всё в порядке" detail="Если сервер не примет какое-то изменение, оно появится здесь вместе с причиной." />}
    </Section>
  </View>;
}

export function SetupScreen({ data, server, onChanged, onBack }: { data: AppData; server: string; onChanged: () => Promise<void>; onBack: () => void }) {
  const { accent } = useUiTheme();
  return <View>
    <ScreenHeader title="Настройка клубов и залов" purpose="Клубы, залы, группы и расписание занятий. Нужен интернет." onBack={onBack} />
    {data.staff.role === 'federation_admin' || data.staff.role === 'club_leader'
      ? <OrganizationSetup base={server} role={data.staff.role} collections={data.collections} accent={accent} onChanged={onChanged} />
      : <Empty title="Нет доступа" detail="Настройку клубов ведёт руководитель клуба или администратор федерации." />}
  </View>;
}

export function ThemeScreen({ data, onChanged, onBack }: { data: AppData; onChanged: (theme: Federation) => Promise<void>; onBack: () => void }) {
  const { accent } = useUiTheme();
  return <View>
    <ScreenHeader title="Оформление федерации" purpose="Название, логотип и цвета, которые видят все сотрудники. Нужен интернет." onBack={onBack} />
    {data.staff.role === 'federation_admin'
      ? <FederationThemeSettings federation={data.federation} accent={accent} onChanged={onChanged} />
      : <Empty title="Нет доступа" detail="Оформление меняет администратор федерации." />}
  </View>;
}

/** «Отчёты для федерации»: server-built Excel reports for a month or season. */
export function FederationReportsScreen({ onBack }: { onBack: () => void }) {
  const { accent } = useUiTheme();
  return <View>
    <ScreenHeader title="Отчёты для федерации" purpose="Сводный отчёт за месяц или сезон в Excel. Файл можно отправить в мессенджер. Нужен интернет." onBack={onBack} />
    <PeriodReports accent={accent} />
  </View>;
}

type AccountProps = {
  data: AppData; server: string; syncing: boolean; onSync: () => void;
  /** «Сменить федерацию»: deletes everything from the phone. */
  onSignOut: () => void;
  /** «Выйти из аккаунта»: keeps the server address and the theme (only with nothing left to send). */
  onLogout?: () => void;
  /** Sends the waiting changes, then signs out if nothing is left. */
  onSendAndLogout?: () => void;
  /** 0.8.7 «Безопасность»: devices and the authenticator app. */
  onOpenSecurity?: () => void;
  /** 0.8.9 «Оформление»: theme, colour and text size of this device. */
  onOpenAppearance?: () => void;
  onBack: () => void;
};

export function AccountScreen({ data, server, syncing, onSync, onSignOut, onLogout, onSendAndLogout, onOpenSecurity, onOpenAppearance, onBack }: AccountProps) {
  const s = useStyles();
  const waiting = unsentCount(data);
  const refused = data.conflicts.length;
  return <View>
    <ScreenHeader title="Аккаунт" purpose="Кто вошёл в приложение и к какой федерации подключено это устройство." onBack={onBack} />
    <Card>
      <Text style={s.conflictTitle}>{data.staff.fullName}</Text>
      <Text style={s.conflictReason}>{roleLabel(data.staff.role)}</Text>
      <Text style={[s.conflictReason, { marginTop: space.m }]}>Федерация: {data.federation.name}</Text>
      {server ? <Text selectable style={s.conflictReason}>Сервер: {server}</Text> : null}
    </Card>
    <Button title={syncing ? 'Обновляем…' : 'Обновить данные'} kind="outline" icon="refresh" onPress={onSync} disabled={syncing} />
    {onOpenSecurity ? <Row testID="account-security" icon="settings" title="Безопасность" subtitle="Устройства с доступом к аккаунту и приложение-аутентификатор" onPress={onOpenSecurity} /> : null}
    {onOpenAppearance ? <Row testID="account-appearance" icon="palette" title="Оформление" subtitle="Тема, цвет и размер текста на этом устройстве" onPress={onOpenAppearance} /> : null}
    {onLogout ? <Section title="Выйти из аккаунта" hint="Например, чтобы на этом устройстве вошёл другой сотрудник. Адрес сервера и оформление федерации останутся, данные вашего аккаунта будут удалены с этого устройства.">
      {waiting ? <>
        <Notice tone="warning" title={`Не отправлено изменений: ${waiting}`} detail="Сначала отправьте их на сервер, иначе они пропадут. Нужен интернет." />
        <Button testID="account-send-logout" title={syncing ? 'Отправляем…' : 'Отправить и выйти'} icon="send" disabled={syncing} onPress={() => onSendAndLogout?.()} />
      </> : <Button testID="account-logout" title="Выйти из аккаунта" kind="outline" disabled={syncing} onPress={() => confirmAction('Выйти из аккаунта?',
        refused ? `Изменения, которые сервер не принял (${refused}), будут удалены с этого устройства. Чтобы снова работать, войдите с почтой и паролем.` : 'Чтобы снова работать, войдите с почтой и паролем и придумайте PIN.',
        'Выйти', onLogout)} />}
    </Section> : null}
    <Section title="Сменить федерацию" hint="Все данные этой федерации будут удалены с этого устройства. Изменения, которые ещё не отправлены, пропадут.">
      {waiting ? <Notice tone="warning" title={`Не отправлено изменений: ${waiting}`} detail="Сначала отправьте их в разделе «Отправка данных»." /> : null}
      <Button title="Выйти и сменить федерацию" kind="danger" onPress={() => confirmAction('Удалить данные с этого устройства?', waiting ? `${waiting} ${plural(waiting, ['неотправленное изменение будет потеряно', 'неотправленных изменения будут потеряны', 'неотправленных изменений будут потеряны'])}.` : 'Чтобы снова работать, нужно будет подключиться и войти.', 'Удалить и выйти', onSignOut)} />
    </Section>
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  big: { color: colors.ink, fontSize: 44, fontWeight: '800', fontVariant: ['tabular-nums'] },
  bigLabel: { color: colors.ink, fontSize: type.lead, fontWeight: '700' },
  conflictTitle: { color: colors.ink, fontSize: type.lead, fontWeight: '800' },
  conflictSubject: { color: colors.ink, fontSize: type.body, fontWeight: '600', lineHeight: 22, marginTop: 2 },
  conflictReason: { color: colors.muted, fontSize: type.body, lineHeight: 22, marginTop: 4, marginBottom: 6 },
}));
