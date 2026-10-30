import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { deleteDrawSheetTemplate, uploadDrawSheetTemplate } from '../api';
import { describeProblem } from '../errors';
import { composeMail, MAIL_ASK_PREFIX, MAIL_ATTACHES_FILE, mailAvailable } from '../mail';
import { readPickedFileBase64 } from '../fileRead';
import { withSession } from '../EventTools';
import { downloadXlsx, shareXlsx } from '../reports';
import { Collections, Entity, Role, Staff, asText, entityName, sameId } from '../types';
import { canManageEvent, ownClubIds, sendClubChoice } from './federationEvents';
import { ProtocolPanel } from './ProtocolPanel';
import { Button, Chips, makeStyles, Notice, Section, confirmAction, date, dateTime, space, type } from '../ui';
import { showAlert } from '../ui/dialog';
import {
  MappingReport, TEMPLATE_MAX_BYTES, athletesWord, TEMPLATE_MIME_TYPES, applicationClubs, applicationSentCommand, base64Bytes, buildApplicationMail, clubApplication,
  eventSends, formatMappingReport, normalizeMappingReport, sendHistoryLine, splitEmails, templateFileProblem, templateInfo, templateNote,
} from './sendRules';

type Props = {
  event: Entity; collections: Collections; role: Role; accent: string; notSynced: boolean;
  /** Signed-in staff member; phone / email go into the letter when the server sends them. */
  staff?: Staff & { phone?: unknown; email?: unknown };
  onCommand?: (type: string, payload: Record<string, unknown>) => Promise<void>;
  /** Reloads data from the server (the uploaded template shows on the event after it). */
  onChanged?: () => Promise<void>;
};

const SEND_OFFLINE = 'Нет интернета. Чтобы отправить заявку, приложение скачивает лист жеребьёвки с сервера — подключитесь к интернету и нажмите кнопку ещё раз.';
const TEMPLATE_OFFLINE = 'Нет интернета. Образец организатора загружается на сервер — подключитесь к интернету и повторите.';

/** «Отправить организатору» and «Образец организатора» on the application screen (club leaders and federation administrators). */
export function OrganizerPanel({ event, collections, role, accent, notSynced, staff, onCommand, onChanged }: Props) {
  const s = useStyles();
  const [clubId, setClubId] = useState<string>('');
  const [busy, setBusy] = useState<'' | 'send' | 'upload' | 'reset'>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [report, setReport] = useState<{ filename: string; mapping: MappingReport } | null>(null);
  const [reset, setReset] = useState(false);

  const clubs = useMemo(() => applicationClubs(collections, event.id), [collections, event.id]);
  const ownClubs = ownClubIds(collections, { role, ...(staff as { clubIds?: unknown } | undefined) }).map(id => ({ id, name: entityName((collections.clubs || []).find(club => sameId(club.id, id)) || { id, name: `Клуб № ${id}` }) }));
  const choice = sendClubChoice({ role, event, applicationClubs: clubs, ownClubs, chosen: clubId });
  const chosenClub = choice.clubId ? clubs.find(club => club.id === choice.clubId) || ownClubs.find(club => club.id === choice.clubId) : undefined;
  const scope = clubApplication(collections, event.id, choice.sheetClubId);
  const manage = canManageEvent(role, event);
  const sends = eventSends(collections, event);
  const organizerEmail = asText(event.organizerEmail ?? event.organizer_email).trim();
  const organizerEmailCc = asText(event.organizerEmailCc ?? event.organizer_email_cc).trim();
  const template = reset ? null : templateInfo(event, collections);
  const shownReport = report || (template ? { filename: template.filename, mapping: template.mapping } : null);
  const clubName = (id: unknown) => clubs.find(club => club.id === asText(id))?.name;

  const sheetPath = (club: string | null) => `/api/mobile/events/${encodeURIComponent(String(event.id))}/draw-sheet${club ? `?clubId=${encodeURIComponent(club)}` : ''}`;

  function start(kind: 'send' | 'upload' | 'reset') { setBusy(kind); setError(''); setNotice(''); }

  async function shareInstead(club: string | null) {
    start('send');
    try { await withSession((base, token) => shareXlsx(base, token, sheetPath(club), `draw-sheet-${asText(event.id)}`)); }
    catch (e) { setError(describeProblem(e, SEND_OFFLINE).message); }
    finally { setBusy(''); }
  }

  async function record(club: string | null) {
    const command = applicationSentCommand({ eventId: event.id, clubId: club, recipient: organizerEmail, athletesCount: scope.count, templateId: template?.id });
    try {
      await onCommand?.(command.type, command.payload);
      setNotice(`Отметили: заявка отправлена на ${organizerEmail}.`);
    } catch { /* add() already told the person that saving failed. */ }
  }

  async function send() {
    if (busy) return;
    if (!organizerEmail) {
      setError('У турнира не указана почта организатора. Укажите её на вкладке «Турниры» → «Изменить сведения о турнире» → «Почта организатора». Если вы только что её сохранили, дождитесь отправки изменений на сервер.');
      return;
    }
    if (choice.needsChoice) { setError('Выберите клуб, чью заявку отправляем.'); return; }
    // The server journal wants a club: a leader's only club is used when the sheet itself is not filtered.
    const sheetClub = choice.sheetClubId;
    const club = choice.clubId;
    start('send');
    try {
      if (!(await mailAvailable())) {
        setBusy('');
        showAlert('Почтовое приложение не найдено',
          'На телефоне нет почтового приложения с подключённой почтой. Можно отправить файл через мессенджер или другое приложение и написать организатору самостоятельно.',
          [{ text: 'Закрыть', style: 'cancel' }, { text: 'Поделиться файлом', onPress: () => void shareInstead(sheetClub) }]);
        return;
      }
      const mail = buildApplicationMail({
        eventTitle: entityName(event), eventDate: event.startsOn ? date(event.startsOn) : undefined,
        clubName: chosenClub?.name || '', coaches: scope.coaches, athletesCount: scope.count,
        sender: { name: staff?.fullName || '', phone: asText(staff?.phone), email: asText(staff?.email) },
        organizerEmail, organizerEmailCc,
      });
      const outcome = await composeMail(mail, () => withSession((base, token) => downloadXlsx(base, token, sheetPath(sheetClub), `draw-sheet-${asText(event.id)}`)));
      setBusy('');
      if (outcome === 'sent') await record(club);
      else if (outcome === 'saved') setNotice('Письмо сохранено в черновиках и ещё не отправлено.');
      else if (outcome === 'cancelled') setNotice('Отправку отменили, письмо не ушло.');
      else showAlert('Письмо отправлено?', `${MAIL_ASK_PREFIX}Если вы нажали «Отправить» в почтовом приложении, отметим, что заявка ушла на ${organizerEmail}.`, [
        { text: 'Нет', style: 'cancel', onPress: () => setNotice('Не отмечаем отправку. Когда отправите письмо, нажмите кнопку ещё раз.') },
        { text: 'Да, отправлено', onPress: () => void record(club) },
      ]);
    } catch (e) {
      setError((e as { status?: unknown } | null)?.status === 404 ? 'Сервер пока не умеет формировать лист жеребьёвки. Попробуйте позже.' : describeProblem(e, SEND_OFFLINE).message);
    } finally { setBusy(current => current === 'send' ? '' : current); }
  }

  async function upload() {
    if (busy) return;
    start('upload');
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: [...TEMPLATE_MIME_TYPES], copyToCacheDirectory: true, multiple: false });
      if (picked.canceled || !picked.assets?.length) return;
      const asset = picked.assets[0];
      const problem = templateFileProblem({ name: asset.name, size: asset.size ?? null, mimeType: asset.mimeType ?? null });
      if (problem) { setError(problem); return; }
      const base64 = await readPickedFileBase64(asset);
      if (base64Bytes(base64) > TEMPLATE_MAX_BYTES) { setError(templateFileProblem({ name: asset.name, size: base64Bytes(base64) }) || 'Файл больше 5 МБ.'); return; }
      const answer = await withSession((base, token) => uploadDrawSheetTemplate(base, token, event.id, { filename: asset.name, base64 }));
      setReport({ filename: asset.name, mapping: normalizeMappingReport(answer) });
      setReset(false);
      setNotice('Образец загружен. Лист жеребьёвки теперь заполняется по нему.');
      try { await onChanged?.(); } catch { /* The report above is enough; data refreshes on the next sync. */ }
    } catch (e) { setError(describeProblem(e, TEMPLATE_OFFLINE).message); }
    finally { setBusy(''); }
  }

  function askReset() {
    if (busy) return;
    confirmAction('Вернуть стандартный лист?', 'Лист жеребьёвки снова будет заполняться по образцу федерации. Загруженный образец организатора больше не используется.', 'Вернуть', () => void resetTemplate(), false);
  }
  async function resetTemplate() {
    start('reset');
    try {
      await withSession((base, token) => deleteDrawSheetTemplate(base, token, event.id));
      setReport(null); setReset(true);
      setNotice('Лист жеребьёвки снова заполняется по стандартному образцу федерации.');
      try { await onChanged?.(); } catch { /* Refreshes on the next sync. */ }
    } catch (e) { setError(describeProblem(e, TEMPLATE_OFFLINE).message); }
    finally { setBusy(''); }
  }

  if (role === 'coach') return null;
  const formatted = shownReport ? formatMappingReport(shownReport.mapping) : null;
  const ccList = splitEmails(organizerEmailCc);
  return <>
    <Section title="Отправить организатору" hint={MAIL_ATTACHES_FILE ? 'Лист жеребьёвки уходит письмом из почтового приложения на этом телефоне.' : 'Лист жеребьёвки уходит письмом из почтовой программы этого устройства.'}>
      {choice.options.length ? <Chips<string> label="Чью заявку отправляем" value={choice.clubId || ''} onChange={setClubId}
        items={choice.options.map(club => ({ value: club.id, label: club.name, testID: `application-send-club-${club.id}` }))} /> : null}
      <Text style={s.help}>{organizerEmail ? `Получатель: ${organizerEmail}${ccList.length ? `, копия: ${ccList.join(', ')}` : ''}` : 'Почта организатора не указана: добавьте её в сведениях о турнире.'}</Text>
      <Text style={s.help}>{`В заявке ${chosenClub ? `клуба «${chosenClub.name}» ` : ''}${scope.count} ${athletesWord(scope.count)}.`}</Text>
      {choice.needsChoice ? <Text style={s.help}>Выберите клуб: в турнире федерации письмо уходит от имени одного клуба.</Text> : null}
      <Button testID="application-send" title={busy === 'send' ? 'Готовим письмо…' : 'Отправить организатору'} icon="send" accent={accent}
        disabled={!!busy || notSynced || !scope.count} onPress={() => void send()} accessibilityHint="Скачивает лист жеребьёвки и открывает почтовое приложение. Нужен интернет." />
      <Text style={s.help}>{MAIL_ATTACHES_FILE ? 'Письмо уйдёт с почты, подключённой в приложении «Почта» на этом телефоне (например, Gmail или Яндекс Почта). Нужен интернет.' : 'Скачаем лист жеребьёвки и откроем письмо в почтовой программе этого устройства: приложите к нему скачанный файл и отправьте. Нужен интернет.'}</Text>
      {sends.length ? <View testID="application-send-history" style={s.history}>
        {sends.slice(0, 10).map(row => <Text key={asText(row.id)} style={s.historyLine}>{sendHistoryLine(row, clubs.length > 1 ? clubName(row.clubId) : undefined)}</Text>)}
      </View> : <Text style={s.help}>Заявку ещё не отправляли.</Text>}
    </Section>

    {manage ? <Section title="Образец организатора" hint="Если организатор прислал свой лист жеребьёвки, загрузите его: приложение заполнит спортсменов в его таблицу.">
      {template || report ? <Text testID="application-template-current" style={s.current}>{template && !report
        ? `Образец: ${template.filename}${template.uploadedAt ? `, загружен ${dateTime(template.uploadedAt) || date(template.uploadedAt)}` : ''}${template.uploadedBy ? ` (${template.uploadedBy})` : ''}`
        : `Образец: ${shownReport?.filename}`}</Text> : <Text style={s.help}>Сейчас используется стандартный лист федерации.</Text>}
      {formatted ? <>
        <Text style={s.found}>{formatted.found}</Text>
        {formatted.missing ? <Text style={s.missing}>{formatted.missing}</Text> : null}
      </> : null}
      <Notice tone="warning" title="Без чужих данных" detail="Загружайте пустой образец. Если в файле остались спортсмены с прошлых соревнований, сервер удалит эти строки, но лучше очистить их заранее." />
      <Button testID="application-template-upload" title={busy === 'upload' ? 'Загружаем…' : template || report ? 'Загрузить другой образец' : 'Загрузить образец организатора'} kind="outline" icon="plus" accent={accent}
        disabled={!!busy || notSynced} onPress={() => void upload()} accessibilityHint="Файл Excel .xlsx до 5 МБ. Нужен интернет." />
      {template || report ? <Button testID="application-template-reset" title={busy === 'reset' ? 'Возвращаем…' : 'Вернуть стандартный лист'} kind="quiet" icon="refresh" accent={accent}
        disabled={!!busy || notSynced} onPress={askReset} /> : null}
    </Section> : <Text style={s.help}>{`Образец организатора загружает администратор федерации. ${templateNote(template)}`}</Text>}
    {manage ? <ProtocolPanel event={event} accent={accent} notSynced={notSynced} onChanged={onChanged} />
      : <Text style={s.help}>Протокол организатора загружает администратор федерации.</Text>}
    {notice ? <Notice tone="success" title={notice} /> : null}
    {error ? <Notice tone="error" title="Не получилось" detail={error} /> : null}
  </>;
}

const useStyles = makeStyles(({ colors }) => ({
  help: { fontSize: type.small, color: colors.muted, lineHeight: 20 },
  current: { fontSize: type.body, color: colors.ink, fontWeight: '700' },
  found: { fontSize: type.small, color: colors.success, lineHeight: 20 },
  missing: { fontSize: type.small, color: colors.danger, lineHeight: 20 },
  history: { gap: 4, marginTop: space.s },
  historyLine: { fontSize: type.small, color: colors.ink, lineHeight: 20 },
}));
