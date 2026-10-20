import React from 'react';
import { View } from 'react-native';
import type { Route } from '../navigation';
import type { AppData } from '../sync';
import { usageRows } from '../license';
import { Row, ScreenHeader, Section } from '../ui';
import { roleLabel } from './model';

/** «Ещё»: rare tasks and admin setup, each opens its own full screen. */
export function MoreScreen({ data, navigate }: { data: AppData; navigate: (route: Route) => void }) {
  const editor = data.staff.role === 'federation_admin' || data.staff.role === 'club_leader';
  const admin = data.staff.role === 'federation_admin';
  const waiting = data.outbox.length;
  return <View>
    <ScreenHeader title="Ещё" purpose="Отчёты, настройки и ваш аккаунт." />

    <Section title="Данные на телефоне">
      <Row icon="send" title="Отправка данных" subtitle={data.conflicts.length ? 'Есть изменения, которые сервер не принял' : waiting ? `Ждут отправки: ${waiting}` : 'Всё отправлено на сервер'} badge={data.conflicts.length || undefined} onPress={() => navigate({ name: 'sync' })} />
    </Section>

    <Section title="Работа клуба">
      {editor ? <Row testID="more-staff" icon="staff" title="Тренеры и доступ" subtitle="Пригласить тренера, выдать доступ к группам" onPress={() => navigate({ name: 'staff' })} /> : null}
      <Row testID="more-register" icon="athletes" title="Ведомость спортсменов" subtitle={editor ? 'Данные для листа жеребьёвки, аттестации и пробелы' : 'Ваши группы: вес и аттестации'} onPress={() => navigate({ name: 'register' })} />
      <Row icon="report" title="Отчёты" subtitle="Занятия и посещение за месяц по группам и тренерам" onPress={() => navigate({ name: 'reports' })} />
      <Row icon="report" title="Отчёты для федерации" subtitle="Сводный отчёт за месяц или сезон в Excel" onPress={() => navigate({ name: 'federationReports' })} />
      {editor ? <Row testID="days-off-open" icon="today" title="Выходные и праздники" subtitle="Дни без занятий: занятия в эти дни отменяются" onPress={() => navigate({ name: 'daysOff' })} /> : null}
      {editor ? <Row icon="settings" title="Настройка клубов и залов" subtitle="Клубы, залы, группы и расписание" onPress={() => navigate({ name: 'setup' })} /> : null}
      {admin ? <Row icon="palette" title="Оформление федерации" subtitle="Название, логотип и цвета приложения" onPress={() => navigate({ name: 'theme' })} /> : null}
      {admin ? <Row testID="more-app-version" icon="settings" title="Обновление приложения" subtitle="Ссылка на новую версию для всех телефонов" onPress={() => navigate({ name: 'appVersionAdmin' })} /> : null}
      {admin ? <Row testID="client-errors-open" icon="warning" title="Ошибки приложения" subtitle="Отчёты об ошибках с телефонов сотрудников" onPress={() => navigate({ name: 'clientErrors' })} /> : null}
    </Section>

    <Section title="Федерация">
      <Row testID="license-open" icon="list" title="Тариф" subtitle={data.license ? `${data.license.planLabel}: ${usageRows(data.license).map(row => row.text.toLocaleLowerCase('ru')).join(', ')}` : 'Тарифный план и лимиты'}
        onPress={() => navigate({ name: 'license' })} />
    </Section>

    <Section title="Аккаунт">
      <Row testID="more-account" icon="user" title={data.staff.fullName || 'Аккаунт'} subtitle={`${roleLabel(data.staff.role)}, ${data.federation.name}`} onPress={() => navigate({ name: 'account' })} />
      <Row testID="about-open" icon="list" title="О приложении" subtitle="Версия, последняя синхронизация и ошибки" onPress={() => navigate({ name: 'about' })} />
    </Section>
  </View>;
}
