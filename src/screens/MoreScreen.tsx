import React from 'react';
import { Linking, View } from 'react-native';
import type { Route } from '../navigation';
import type { AppData } from '../sync';
import { usageRows } from '../license';
import { Row, ScreenHeader, Section } from '../ui';
import { roleLabel, unsentCount } from './model';
import { unreadCount } from '../parents/parentMessages';
import { privacyPolicyUrl } from '../consents/consentRules';
import { showAlert } from '../ui/dialog';
import { AttendanceReminderSettings } from '../notifications/AttendanceReminderSettings';

/** «Ещё»: rare tasks and admin setup, each opens its own full screen. */
export function MoreScreen({ data, navigate, server = '' }: { data: AppData; navigate: (route: Route) => void; server?: string }) {
  const editor = data.staff.role === 'federation_admin' || data.staff.role === 'club_leader';
  const admin = data.staff.role === 'federation_admin';
  const waiting = unsentCount(data);
  const privacyUrl = privacyPolicyUrl(data.federation.privacyUrl, server);
  const openPrivacy = () => { void Linking.openURL(privacyUrl).catch(() => showAlert('Не удалось открыть ссылку', privacyUrl)); };
  return <View>
    <ScreenHeader title="Ещё" purpose="Отчёты, настройки и ваш аккаунт." />

    <Section title="Данные на этом устройстве">
      <Row icon="send" title="Отправка данных" subtitle={data.conflicts.length ? 'Есть изменения, которые сервер не принял' : waiting ? `Ждут отправки: ${waiting}` : 'Всё отправлено на сервер'} badge={data.conflicts.length || undefined} onPress={() => navigate({ name: 'sync' })} />
    </Section>

    <Section title="Ежедневная работа">
      <Row testID="more-parent-messages" icon="send" title="Сообщения родителей" subtitle="Что родители написали боту VK" badge={unreadCount(data.collections) || undefined} onPress={() => navigate({ name: 'parentMessages' })} />
      <Row testID="more-debt-reminders" icon="send" title="Напомнить об оплате" subtitle="Сообщения родителям в VK о долгах за месяц" onPress={() => navigate({ name: 'debtReminders' })} />
      <Row testID="more-register" icon="athletes" title="Ведомость" subtitle={editor ? 'Вес, аттестации, данные для жеребьёвки и пробелы' : 'Ваши группы: вес и аттестации'} onPress={() => navigate({ name: 'register' })} />
      <Row testID="more-price-list" icon="list" title="Прайс" subtitle="Цены клуба: абонементы, форма, экипировка, турниры" onPress={() => navigate({ name: 'priceList' })} />
    </Section>

    <Section title="Отчёты и выгрузки">
      <Row icon="report" title="Отчёты" subtitle="Посещаемость, занятия и выгрузка в Excel (посещения и оплаты)" onPress={() => navigate({ name: 'reports' })} />
      <Row icon="report" title="Отчёты для федерации" subtitle="Сводный отчёт за месяц или сезон в Excel" onPress={() => navigate({ name: 'federationReports' })} />
    </Section>

    {editor ? <Section title="Управление клубом">
      <Row testID="more-staff" icon="staff" title="Тренеры и доступ" subtitle="Пригласить тренера, выдать доступ к группам" onPress={() => navigate({ name: 'staff' })} />
      <Row icon="settings" title="Настройка клубов и залов" subtitle="Клубы, залы, группы и расписание" onPress={() => navigate({ name: 'setup' })} />
      <Row testID="days-off-open" icon="today" title="Выходные и праздники" subtitle="Дни без занятий: занятия в эти дни отменяются" onPress={() => navigate({ name: 'daysOff' })} />
    </Section> : null}

    {admin ? <Section title="Администрирование">
      <Row icon="palette" title="Оформление федерации" subtitle="Название, логотип и цвета приложения" onPress={() => navigate({ name: 'theme' })} />
      <Row testID="more-app-version" icon="settings" title="Обновление приложения" subtitle="Ссылка на новую версию для всех телефонов" onPress={() => navigate({ name: 'appVersionAdmin' })} />
      <Row testID="client-errors-open" icon="warning" title="Ошибки приложения" subtitle="Отчёты об ошибках с устройств сотрудников" onPress={() => navigate({ name: 'clientErrors' })} />
    </Section> : null}

    <Section title="Федерация">
      <Row testID="license-open" icon="list" title="Тариф" subtitle={data.license ? `${data.license.planLabel}: ${usageRows(data.license).map(row => row.text.toLocaleLowerCase('ru')).join(', ')}` : 'Тарифный план и лимиты'}
        onPress={() => navigate({ name: 'license' })} />
    </Section>

    <AttendanceReminderSettings data={data} server={server} />

    <Section title="Аккаунт">
      <Row testID="more-account" icon="user" title={data.staff.fullName || 'Аккаунт'} subtitle={`${roleLabel(data.staff.role)}, ${data.federation.name}`} onPress={() => navigate({ name: 'account' })} />
      <Row testID="about-open" icon="list" title="О приложении" subtitle="Версия, последняя синхронизация и ошибки" onPress={() => navigate({ name: 'about' })} />
      {privacyUrl ? <Row testID="more-privacy-policy" icon="list" title="Политика обработки ПДн" subtitle="Как федерация обрабатывает персональные данные (152-ФЗ)" accessibilityHint="Откроется в браузере" onPress={openPrivacy} /> : null}
    </Section>
  </View>;
}
