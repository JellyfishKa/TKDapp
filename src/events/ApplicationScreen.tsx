import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { drawSheetCheck } from '../api';
import { describeProblem } from '../errors';
import { withSession } from '../EventTools';
import { fioOf } from '../register/profileRules';
import { shareXlsx } from '../reports';
import { Role, Staff, asText, entityName, sameId } from '../types';
import { Button, Chips, Empty, makeStyles, Notice, ScreenHeader, Section, date, radius, space, type, useUiTheme } from '../ui';
import {
  DISCIPLINE_LABELS, DrawSheetCheck, EntryCollections, sheetEntries, deadlinePassed, entryDisciplines, entryRowProblems, isLocalId, normalizeDrawSheetCheck,
} from './entryRules';
import { OrganizerPanel } from './OrganizerPanel';
import { ApplicationSize } from '../screens/LicenseScreen';
import { applicationConsentWarning, hasConsent } from '../consents/consentRules';
import { NO_CLUB, applicationClubs, inClubRow, templateInfo, templateNote } from './sendRules';

export type ApplicationScreenProps = {
  eventId: string | number; collections: EntryCollections; role: Role; accent: string;
  onBack: () => void;
  /** Opens one athlete's application (route entryEditor). */
  onOpenEntry: (entryId: string | number) => void;
  /** Signed-in staff member (sender of «Отправить организатору»). */
  staff?: Staff;
  /** Queues an outbox command (`event.application.sent`). */
  onCommand?: (type: string, payload: Record<string, unknown>) => Promise<void>;
  /** Reloads data from the server (after a template upload). */
  onChanged?: () => Promise<void>;
  /** Only this club's entries (from «Общая заявка федерации»; NO_CLUB = athletes without a club). */
  clubId?: string;
  /**
   * 0.9.1 step of the event screen: 'entries' = «1. Заявка» (the athletes and their disciplines, no file block);
   * 'sheet' = «2. Лист жеребьёвки» (everything). Unset = the whole screen under its old title.
   */
  part?: 'entries' | 'sheet';
};

const PART_TITLES = { entries: '1. Заявка', sheet: '2. Лист жеребьёвки' } as const;

const OFFLINE = 'Нет интернета. Проверка на сервере и лист жеребьёвки работают только с интернетом. Заявку можно заполнять и без него.';
type Filter = 'all' | 'problems';

/** «Заявка и лист жеребьёвки»: every athlete of the event's application with what the judges would reject, and the XLSX download. */
export function ApplicationScreen({ eventId, collections, role, accent, onBack, onOpenEntry, staff, onCommand, onChanged, clubId, part }: ApplicationScreenProps) {
  const title = part ? PART_TITLES[part] : 'Заявка и лист жеребьёвки';
  const sheet = part !== 'entries';
  const { colors } = useUiTheme();
  const s = useStyles();
  const [filter, setFilter] = useState<Filter>('all');
  const [server, setServer] = useState<DrawSheetCheck | null>(null);
  const [busy, setBusy] = useState<'' | 'check' | 'download'>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const event = (collections.events || []).find(row => sameId(row.id, eventId));

  const clubName = clubId ? applicationClubs(collections, eventId).find(club => club.id === clubId)?.name || (clubId === NO_CLUB ? 'без клуба' : `клуб № ${clubId}`) : '';
  const rows = useMemo(() => sheetEntries(collections, eventId).filter(entry => !clubId || inClubRow(collections, entry.athleteId ?? entry.athlete_id, clubId)).map(entry => {
    const athlete = (collections.athletes || []).find(row => sameId(row.id, entry.athleteId ?? entry.athlete_id));
    const disciplines = entryDisciplines(collections, entry.id);
    return {
      entry, name: athlete ? fioOf(athlete) || entityName(athlete) : `Спортсмен № ${asText(entry.athleteId)}`,
      disciplines, problems: entryRowProblems(collections, entry),
      /** Changed on the phone after the server check: its answer may be stale for this row. */
      pending: entry.pendingSync === true || athlete?.pendingSync === true,
      /** 0.8.0 152-ФЗ: a warning only, the application is not blocked. */
      consent: hasConsent(collections, entry.athleteId ?? entry.athlete_id),
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'ru')), [collections, eventId, clubId]);

  type Line = typeof rows[number];
  /** Server-only problems of a row (e.g. no coach of the group); the shared rules are worded the same and shown once. */
  const serverProblems = (row: Line) => row.pending ? [] : (server?.rows.find(item => sameId(item.entryId, row.entry.id))?.problems || []).filter(problem => !row.problems.includes(problem));
  const hasProblems = (row: Line) => row.problems.length > 0 || serverProblems(row).length > 0;
  const ready = rows.filter(row => !hasProblems(row)).length;
  const visible = filter === 'problems' ? rows.filter(hasProblems) : rows;
  const notSynced = isLocalId(eventId);
  const consentWarning = applicationConsentWarning(collections, rows.map(row => row.entry.athleteId ?? row.entry.athlete_id),
    id => rows.find(row => asText(row.entry.athleteId ?? row.entry.athlete_id) === id)?.name || `Спортсмен № ${id}`);

  async function check() {
    if (busy) return;
    setBusy('check'); setError(''); setNotice('');
    try {
      const result = normalizeDrawSheetCheck(await withSession((base, token) => drawSheetCheck(base, token, eventId)));
      setServer(result);
      setNotice(`Сервер проверил заявку: готово ${result.ok} из ${result.total}.`);
    } catch (e) { setError(problemText(e)); }
    finally { setBusy(''); }
  }
  async function download() {
    if (busy) return;
    setBusy('download'); setError(''); setNotice('');
    try {
      await withSession((base, token) => shareXlsx(base, token, `/api/mobile/events/${encodeURIComponent(String(eventId))}/draw-sheet${clubId && clubId !== NO_CLUB ? `?clubId=${encodeURIComponent(clubId)}` : ''}`, `draw-sheet-${eventId}`));
    } catch (e) { setError(problemText(e)); }
    finally { setBusy(''); }
  }

  if (!event) return <ScrollView style={s.screen} contentContainerStyle={s.content}>
    <ScreenHeader title={title} onBack={onBack} />
    <Empty title="Турнир не найден" detail="Вернитесь назад и обновите данные." />
  </ScrollView>;

  const deadline = asText(event.registrationDeadline);
  return <ScrollView style={s.screen} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
    <ScreenHeader title={title} purpose={[entityName(event), clubName, deadline ? `заявки до ${date(deadline)}` : ''].filter(Boolean).join(', ')} onBack={onBack} />
    {deadlinePassed(event) ? <Notice tone="warning" title="Срок подачи заявок истёк"
      detail={role === 'federation_admin' ? 'Вы администратор федерации и можете менять заявку.' : 'Заявку можно посмотреть и скачать, но изменить её может только администратор федерации.'} /> : null}

    <Text testID="application-ready" style={s.counter}>Готово {ready} из {rows.length}</Text>
    <ApplicationSize eventId={eventId} />
    {consentWarning && !sheet ? <View testID="application-consent-warning"><Notice tone="warning" title={consentWarning.title} detail={consentWarning.detail} /></View> : null}
    {sheet ? <>
    <Button testID="application-download" title={busy === 'download' ? 'Готовим файл…' : 'Скачать лист жеребьёвки'} icon="report" large accent={accent}
      disabled={!!busy || notSynced || !rows.length} onPress={() => void download()} accessibilityHint="Файл Excel для судейской коллегии. Нужен интернет." />
    <Text testID="application-template-note" style={s.help}>{templateNote(templateInfo(event, collections))}</Text>
    {consentWarning ? <View testID="application-consent-warning"><Notice tone="warning" title={consentWarning.title} detail={consentWarning.detail} /></View> : null}
    {rows.length && ready < rows.length ? <Text style={s.help}>У части спортсменов не всё заполнено: в листе останутся пустые ячейки, судьи могут не принять такую заявку.</Text> : null}
    <Button testID="application-check" title={busy === 'check' ? 'Проверяем…' : 'Проверить на сервере'} kind="outline" icon="check" accent={accent}
      disabled={!!busy || notSynced} onPress={() => void check()} />
    {notSynced ? <Text style={s.help}>Турнир ещё не отправлен на сервер. Проверка и файл станут доступны после отправки.</Text> : null}
    {notice ? <Notice tone="success" title={notice} /> : null}
    {server?.eventProblems.length ? <Notice tone="warning" title="Поправьте сведения о турнире" detail={server.eventProblems.join('; ')} /> : null}
    {error ? <Notice tone="error" title="Не получилось" detail={error} /> : null}

    {role !== 'coach' && !clubId ? <OrganizerPanel event={event} collections={collections} role={role} accent={accent} notSynced={notSynced} staff={staff} onCommand={onCommand} onChanged={onChanged} /> : null}
    </> : null}

    <Section title="Спортсмены в заявке" count={rows.length} hint={rows.length ? 'Нажмите на спортсмена, чтобы выбрать дисциплины и весовую категорию.' : undefined}>
      {rows.length ? <Chips<Filter> value={filter} onChange={setFilter}
        items={[{ value: 'all', label: `Все (${rows.length})`, testID: 'application-filter-all' }, { value: 'problems', label: `С ошибками (${rows.length - ready})`, testID: 'application-filter-problems' }]} /> : null}
      {!rows.length ? <Empty title="В заявке пока нет спортсменов" detail="Добавьте спортсменов на экране турнира кнопкой «Добавить спортсмена в заявку»." />
        : !visible.length ? <Text style={s.help}>Ошибок нет: все спортсмены готовы.</Text>
        : visible.map(row => {
          const fromServer = serverProblems(row);
          const ok = !hasProblems(row);
          const disciplines = row.disciplines.map(d => d.discipline === 'sparring' && d.weightCategory ? `${DISCIPLINE_LABELS[d.discipline]} (${d.weightCategory})` : DISCIPLINE_LABELS[d.discipline]);
          if (row.entry.judge === true) disciplines.push('судья');
          return <Pressable key={asText(row.entry.id)} testID={`entry-row-${asText(row.entry.id)}`} accessibilityRole="button" accessibilityHint="Открыть заявку спортсмена"
            onPress={() => onOpenEntry(row.entry.id)} style={({ pressed }) => [s.row, pressed && { backgroundColor: colors.page }]}>
            <Text style={s.name}>{row.name}</Text>
            <Text style={s.help}>{disciplines.length ? disciplines.join(', ') : 'дисциплины не выбраны'}{row.entry.pendingSync === true ? ' · ждёт отправки' : ''}</Text>
            {ok ? <Text style={s.ok}>Готово</Text> : null}
            {!row.consent ? <Text style={s.warn}>Нет согласия на обработку данных</Text> : null}
            {row.problems.map(problem => <Text key={problem} style={s.problem}>• {problem}</Text>)}
            {fromServer.map(problem => <Text key={`server:${problem}`} style={s.problem}>• {problem} (проверка сервера)</Text>)}
          </Pressable>;
        })}
    </Section>
  </ScrollView>;
}

function problemText(error: unknown): string {
  if ((error as { status?: unknown } | null)?.status === 404) return 'Сервер пока не умеет формировать лист жеребьёвки. Попробуйте позже или сообщите администратору.';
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
  warn: { color: colors.warning, fontSize: type.small, lineHeight: 20 },
}));
