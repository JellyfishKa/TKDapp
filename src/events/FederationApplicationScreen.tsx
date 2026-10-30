import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { applicationSummary } from '../api';
import { describeProblem } from '../errors';
import { composeMail, MAIL_ASK_PREFIX, MAIL_ATTACHES_FILE, mailAvailable } from '../mail';
import { withSession } from '../EventTools';
import { ApplicationSize } from '../screens/LicenseScreen';
import { downloadXlsx, shareXlsx } from '../reports';
import { Staff, asText, entityName, sameId } from '../types';
import { Button, Empty, makeStyles, Notice, ScreenHeader, Section, date, dateTime, radius, space, type, useUiTheme } from '../ui';
import { EntryCollections, sheetEntries, deadlinePassed, isLocalId } from './entryRules';
import { applicationConsentWarning } from '../consents/consentRules';
import { fioOf } from '../register/profileRules';
import { showAlert } from '../ui/dialog';
import {
  ApplicationSummary, NO_CLUB, applicationSentCommand, athletesWord, buildFederationMail, eventSends, federationSummary, federationTotalLine,
  isFederationSend, normalizeApplicationSummary, sendHistoryLine, splitEmails, templateInfo, templateNote,
} from './sendRules';

export type FederationApplicationScreenProps = {
  eventId: string | number; collections: EntryCollections; accent: string;
  /** Federation name for the letter's subject «Заявка <федерация> на <турнир>». */
  federationName: string;
  /** Signed-in administrator (sender of the letter). */
  staff?: Staff & { phone?: unknown; email?: unknown };
  onBack: () => void;
  /** Opens one club's entries (route application with clubId). */
  onOpenClub: (clubId: string) => void;
  /** Queues an outbox command (`event.application.sent`, scope federation). */
  onCommand?: (type: string, payload: Record<string, unknown>) => Promise<void>;
};

const OFFLINE = 'Нет интернета. Общий лист жеребьёвки формирует сервер — подключитесь к интернету и нажмите кнопку ещё раз.';

/** «Общая заявка федерации» (0.6.0, administrator): all clubs' entries → one draw sheet → one letter to the organizer. */
export function FederationApplicationScreen({ eventId, collections, accent, federationName, staff, onBack, onOpenClub, onCommand }: FederationApplicationScreenProps) {
  const { colors } = useUiTheme();
  const s = useStyles();
  const [server, setServer] = useState<ApplicationSummary | null>(null);
  const [busy, setBusy] = useState<'' | 'refresh' | 'download' | 'send'>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const event = (collections.events || []).find(row => sameId(row.id, eventId));
  const local = useMemo(() => federationSummary(collections, eventId), [collections, eventId]);
  const summary = server || local;
  const notSynced = isLocalId(eventId);
  const sends = eventSends(collections, event).filter(isFederationSend);
  const organizerEmail = asText(event?.organizerEmail ?? event?.organizer_email).trim();
  const organizerEmailCc = asText(event?.organizerEmailCc ?? event?.organizer_email_cc).trim();
  const template = templateInfo(event, collections);
  const sheetPath = `/api/mobile/events/${encodeURIComponent(String(eventId))}/draw-sheet`;

  function start(kind: 'refresh' | 'download' | 'send') { setBusy(kind); setError(''); setNotice(''); }

  /** Silent on open: the server's summary is preferred when online; offline or an older server keeps the phone's numbers. */
  async function refresh(silent = false) {
    if (busy) return;
    start('refresh');
    try {
      const result = normalizeApplicationSummary(await withSession((base, token) => applicationSummary(base, token, eventId)));
      if (!result) { setServer(null); if (!silent) setNotice('Сервер не прислал сводку. Показываем данные этого устройства.'); return; }
      setServer(result);
      if (!silent) setNotice('Сводка обновлена по данным сервера.');
    } catch (e) {
      setServer(null);
      if (silent) return;
      if ((e as { status?: unknown } | null)?.status === 404) setNotice('Сервер пока не умеет считать сводку. Показываем данные этого устройства.');
      else setError(describeProblem(e, 'Нет интернета. Показываем данные этого устройства.').message);
    } finally { setBusy(''); }
  }
  useEffect(() => { if (!notSynced) void refresh(true); }, [eventId]);

  async function download() {
    if (busy) return;
    start('download');
    try { await withSession((base, token) => shareXlsx(base, token, sheetPath, `draw-sheet-${asText(eventId)}`)); }
    catch (e) { setError(sheetProblem(e)); }
    finally { setBusy(''); }
  }

  async function record() {
    const command = applicationSentCommand({ eventId, clubId: null, scope: 'federation', recipient: organizerEmail, athletesCount: summary.total, templateId: template?.id });
    try {
      await onCommand?.(command.type, command.payload);
      setNotice(`Отметили: общая заявка отправлена на ${organizerEmail}.`);
    } catch { /* add() already told the person that saving failed. */ }
  }

  async function send() {
    if (busy || !event) return;
    if (!organizerEmail) {
      setError('У турнира не указана почта организатора. Укажите её на вкладке «Турниры» → «Изменить сведения о турнире» → «Почта организатора». Если вы только что её сохранили, дождитесь отправки изменений на сервер.');
      return;
    }
    start('send');
    try {
      if (!(await mailAvailable())) {
        setBusy('');
        showAlert('Почтовое приложение не найдено',
          'На телефоне нет почтового приложения с подключённой почтой. Можно отправить файл через мессенджер или другое приложение и написать организатору самостоятельно.',
          [{ text: 'Закрыть', style: 'cancel' }, { text: 'Поделиться файлом', onPress: () => void download() }]);
        return;
      }
      const mail = buildFederationMail({
        eventTitle: entityName(event), eventDate: event.startsOn ? date(event.startsOn) : undefined, federationName,
        clubs: summary.clubs.map(club => ({ name: club.name, athletes: club.athletes })), total: summary.total,
        sender: { name: staff?.fullName || '', phone: asText(staff?.phone), email: asText(staff?.email) },
        organizerEmail, organizerEmailCc,
      });
      const outcome = await composeMail(mail, () => withSession((base, token) => downloadXlsx(base, token, sheetPath, `draw-sheet-${asText(eventId)}`)));
      setBusy('');
      if (outcome === 'sent') await record();
      else if (outcome === 'saved') setNotice('Письмо сохранено в черновиках и ещё не отправлено.');
      else if (outcome === 'cancelled') setNotice('Отправку отменили, письмо не ушло.');
      else showAlert('Письмо отправлено?', `${MAIL_ASK_PREFIX}Если вы нажали «Отправить» в почтовом приложении, отметим, что общая заявка ушла на ${organizerEmail}.`, [
        { text: 'Нет', style: 'cancel', onPress: () => setNotice('Не отмечаем отправку. Когда отправите письмо, нажмите кнопку ещё раз.') },
        { text: 'Да, отправлено', onPress: () => void record() },
      ]);
    } catch (e) { setError(sheetProblem(e)); }
    finally { setBusy(current => current === 'send' ? '' : current); }
  }

  if (!event) return <ScrollView style={s.screen} contentContainerStyle={s.content}>
    <ScreenHeader title="Общая заявка федерации" onBack={onBack} />
    <Empty title="Турнир не найден" detail="Вернитесь назад и обновите данные." />
  </ScrollView>;

  const deadline = asText(event.registrationDeadline);
  const ccList = splitEmails(organizerEmailCc);
  // 0.8.0 152-ФЗ: athletes of the combined application without a valid consent (a warning, never a block).
  const consentWarning = applicationConsentWarning(collections, sheetEntries(collections, eventId).map(entry => entry.athleteId ?? entry.athlete_id), id => {
    const athlete = (collections.athletes || []).find(row => sameId(row.id, id));
    return athlete ? fioOf(athlete) || entityName(athlete) : `Спортсмен № ${id}`;
  });
  return <ScrollView style={s.screen} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
    <ScreenHeader title="Общая заявка федерации" purpose={[entityName(event), deadline ? `заявки до ${date(deadline)}` : ''].filter(Boolean).join(', ')} onBack={onBack} />
    {deadlinePassed(event) ? <Notice tone="warning" title="Срок подачи заявок истёк" detail="Вы администратор федерации и можете менять заявку." /> : null}

    <Text testID="federation-application-total" style={s.counter}>{federationTotalLine(summary)}</Text>
    <ApplicationSize eventId={eventId} />
    <Text style={s.help}>{server ? 'По данным сервера.' : 'По данным этого устройства. Изменения, которые ещё не отправлены, уже учтены.'}</Text>
    {consentWarning ? <View testID="federation-application-consent-warning"><Notice tone="warning" title={consentWarning.title} detail={consentWarning.detail} /></View> : null}
    <Button testID="federation-application-refresh" title={busy === 'refresh' ? 'Обновляем…' : 'Обновить с сервера'} kind="outline" icon="refresh" accent={accent}
      disabled={!!busy || notSynced} onPress={() => void refresh()} accessibilityHint="Сводка по клубам с сервера. Нужен интернет." />

    <Section title="Клубы" count={summary.clubs.length} hint={summary.clubs.length ? 'Нажмите на клуб, чтобы открыть его спортсменов.' : undefined}>
      {!summary.clubs.length ? <Empty title="В заявке пока нет спортсменов" detail="Клубы добавляют спортсменов на вкладке «Турниры» кнопкой «Добавить спортсмена в заявку»." />
        : summary.clubs.map(club => <Pressable key={club.clubId} testID={`federation-club-row-${club.clubId}`} accessibilityRole="button" accessibilityHint="Открыть спортсменов клуба"
          onPress={() => onOpenClub(club.clubId)} style={({ pressed }) => [s.row, pressed && { backgroundColor: colors.page }]}>
          <Text style={s.name}>{club.name}</Text>
          <Text style={s.help}>{`В заявке ${club.athletes} ${athletesWord(club.athletes)} · готово ${club.ready} из ${club.athletes}`}</Text>
          {club.problems ? <Text style={s.problem}>{`С ошибками: ${club.problems}`}</Text> : <Text style={s.ok}>Все готовы</Text>}
          {club.lastChangeAt ? <Text style={s.help}>{`Последнее изменение: ${dateTime(club.lastChangeAt) || date(club.lastChangeAt)}`}</Text> : null}
        </Pressable>)}
      {summary.clubs.some(club => club.clubId === NO_CLUB) ? <Text style={s.help}>«Без клуба» — у спортсмена нет активной группы и домашнего зала: в листе у него будет пустой клуб, судьи могут не принять такую строку.</Text> : null}
    </Section>

    <Section title="Общий лист и отправка" hint="Один лист жеребьёвки со спортсменами всех клубов.">
      <Button testID="federation-application-download" title={busy === 'download' ? 'Готовим файл…' : 'Скачать общий лист'} icon="report" large accent={accent}
        disabled={!!busy || notSynced || !summary.total} onPress={() => void download()} accessibilityHint="Файл Excel для судейской коллегии. Нужен интернет." />
      <Text style={s.help}>{templateNote(template)}</Text>
      <Text style={s.help}>{organizerEmail ? `Получатель: ${organizerEmail}${ccList.length ? `, копия: ${ccList.join(', ')}` : ''}` : 'Почта организатора не указана: добавьте её в сведениях о турнире.'}</Text>
      <Button testID="federation-application-send" title={busy === 'send' ? 'Готовим письмо…' : 'Отправить организатору'} icon="send" accent={accent}
        disabled={!!busy || notSynced || !summary.total} onPress={() => void send()} accessibilityHint="Скачивает общий лист и открывает почтовое приложение. Нужен интернет." />
      <Text style={s.help}>{MAIL_ATTACHES_FILE ? 'Письмо уйдёт с почты, подключённой в приложении «Почта» на этом телефоне.' : 'Скачаем лист жеребьёвки и откроем письмо в почтовой программе этого устройства: приложите к нему скачанный файл и отправьте.'} Клубы по-прежнему могут отправить свою часть сами.</Text>
      {notSynced ? <Text style={s.help}>Турнир ещё не отправлен на сервер. Лист и отправка станут доступны после отправки.</Text> : null}
      {sends.length ? <View testID="federation-application-history" style={s.history}>
        {sends.slice(0, 10).map(row => <Text key={asText(row.id)} style={s.historyLine}>{sendHistoryLine(row)}</Text>)}
      </View> : <Text style={s.help}>Общую заявку ещё не отправляли.</Text>}
    </Section>
    {notice ? <Notice tone="success" title={notice} /> : null}
    {error ? <Notice tone="error" title="Не получилось" detail={error} /> : null}
  </ScrollView>;
}

function sheetProblem(error: unknown): string {
  if ((error as { status?: unknown } | null)?.status === 404) return 'Сервер пока не умеет формировать лист жеребьёвки. Попробуйте позже.';
  return describeProblem(error, OFFLINE).message;
}

const useStyles = makeStyles(({ colors }) => ({
  screen: { flex: 1, backgroundColor: colors.page },
  content: { paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: 40, gap: space.s },
  counter: { fontSize: type.title, fontWeight: '800', color: colors.ink, marginTop: space.s },
  row: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.m, padding: space.m, marginVertical: 4, backgroundColor: colors.card, minHeight: 48 },
  name: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  ok: { color: colors.success, fontSize: type.small, fontWeight: '700', marginTop: 2 },
  problem: { color: colors.danger, fontSize: type.small, lineHeight: 20 },
  help: { fontSize: type.small, color: colors.muted, lineHeight: 20 },
  history: { gap: 4, marginTop: space.s },
  historyLine: { fontSize: type.small, color: colors.ink, lineHeight: 20 },
}));
