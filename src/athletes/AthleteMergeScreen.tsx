import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { fetchMergePreview, fetchMergeReview, resolveMergeReview, submitMerge } from '../api';
import { callWithSession } from '../security/session';
import { Notice, ScreenHeader } from '../ui';
import {
  initialChoices, initialResolutions, mergeLoadProblem, mergeRequest, mergeSendProblem,
  type DoublePayment, type MergeChoices, type MergeField, type MergePreview, type MergeResult, type PaymentResolution, type Side,
} from './mergeRules';
import { absorbedLine, chargeDecidedByPayment, chargeSideLabel, doubleSubject, entryLoss, entrySideLabel, fieldText, fieldValue, historyLine, mergeConfirm, mergeScreenView } from './mergeView';
import { Btn, Chip, Section, confirmAction, useUi } from './athleteUi';

export type AthleteMergeScreenProps = {
  /** `<low id>:<high id>` of the pair; the server decides which record stays. */
  pairId: string;
  /** The administrator checks a merge that waits for the payment decision. */
  reviewId?: string;
  accent: string;
  onDone: (result: MergeResult) => Promise<void>;
  onBack: () => void;
};

type Problem = { offline: boolean; message: string };
const EMPTY_CHOICES: MergeChoices = { fields: {}, charges: {}, entries: {} };
const DEFAULT_RESOLUTION: PaymentResolution = { covering: 'kept', other: 'overpayment' };
const paymentText = (lines: DoublePayment['kept']) => lines.map(line => line.label).join('\n') || 'нет оплаты';

/**
 * «Объединение записей» (0.9.0): both records side by side in one column (phone and web alike), the differing fields
 * preselected to the record that stays. Online only: the button waits for the preview; there is no undo.
 */
export function AthleteMergeScreen({ pairId, reviewId, accent, onDone, onBack }: AthleteMergeScreenProps) {
  const ui = useUi();
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false); const [sendError, setSendError] = useState('');
  const [savedResult, setSavedResult] = useState<MergeResult | null>(null);
  const [refreshError, setRefreshError] = useState(false);
  const [stalePreview, setStalePreview] = useState(false);
  const [approvedFamilyScope, approveFamilyScope] = useState('');
  const [choices, setChoices] = useState<MergeChoices>(EMPTY_CHOICES);
  const [resolutions, setResolutions] = useState<Record<string, PaymentResolution>>({});
  const alive = useRef(true); const lock = useRef(false);
  useEffect(() => () => { alive.current = false; }, []);

  const load = useCallback(async () => {
    setLoading(true); setProblem(null); setSendError(''); setStalePreview(false);
    const [a, b] = pairId.split(':');
    try {
      const next = await callWithSession((base, token) => reviewId ? fetchMergeReview(base, token, reviewId) : fetchMergePreview(base, token, a, b));
      if (!alive.current) return;
      approveFamilyScope(''); setPreview(next); setChoices(initialChoices(next)); setResolutions(initialResolutions(next));
    } catch (error) { if (alive.current) setProblem(mergeLoadProblem(error)); }
    finally { if (alive.current) setLoading(false); }
  }, [pairId, reviewId]);
  useEffect(() => { void load(); }, [load]);

  const view = mergeScreenView(preview, { loading, problem, busy }, resolutions);
  // A merge waiting for the administrator keeps the choices made when it was sent; only the payments are decided here.
  const editable = !preview?.review;
  const scope = preview?.familyScope;
  const needsApproval = !!preview?.familyContactProblem || (!!scope && (!scope.token || approvedFamilyScope !== scope.token));
  const pick = (part: keyof MergeChoices, key: string, side: Side) => setChoices(current => ({ ...current, [part]: { ...current[part], [key]: side } }));
  const resolve = (key: string, change: Partial<PaymentResolution>) => setResolutions(current => ({ ...current, [key]: { ...(current[key] || DEFAULT_RESOLUTION), ...change } }));

  async function send(current: MergePreview) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setSendError('');
    const mergeId = reviewId || current.review?.mergeId;
    try {
      const request = mergeRequest(current, choices, resolutions);
      if (needsApproval) return;
      if (current.familyScope?.token) request.familyScopeToken = approvedFamilyScope;
      const result = await callWithSession((base, token) => mergeId && current.canResolvePayments
        ? resolveMergeReview(base, token, mergeId, resolutions, request.entryTokens, request.familyScopeToken)
        : submitMerge(base, token, request));
      setSavedResult(result);
      await finish(result);
    } catch (error) {
      if (alive.current) {
        setSendError(mergeSendProblem(error));
        setStalePreview((error as { status?: number } | null)?.status === 409);
      }
    }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  async function finish(result: MergeResult) {
    setRefreshError(false);
    try { await onDone(result); }
    catch { if (alive.current) setRefreshError(true); }
  }
  async function retryRefresh(result: MergeResult) {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    try { await finish(result); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  function submit() {
    if (savedResult || needsApproval || stalePreview || !preview || !view.canSubmit) return;
    const current = preview;
    const ask = mergeConfirm(current, view);
    confirmAction(ask.title, ask.message, ask.confirmText, () => void send(current));
  }

  const keptTag = preview ? `основная · № ${preview.kept.id}${preview.kept.clubName ? ` (${preview.kept.clubName})` : ''}` : 'первая запись';
  const removedTag = preview ? `объединяемая · № ${preview.removed.id}${preview.removed.clubName ? ` (${preview.removed.clubName})` : ''}` : 'вторая запись';

  function fieldRow(field: MergeField) {
    const side = choices.fields[field.key];
    return <View key={field.key} style={ui.row}>
      <Text style={ui.label}>{field.label}</Text>
      {field.choose && editable ? <View style={ui.chips}>
        <Chip testID={`merge-field-${field.key}-kept`} label={fieldText(field.kept)} detail={keptTag} selected={side !== 'removed'} accent={accent} onPress={() => pick('fields', field.key, 'kept')} />
        <Chip testID={`merge-field-${field.key}-removed`} label={fieldText(field.removed)} detail={removedTag} selected={side === 'removed'} accent={accent} onPress={() => pick('fields', field.key, 'removed')} />
      </View> : <Text style={ui.text}>{fieldText(fieldValue(field, side))}</Text>}
    </View>;
  }

  function doublePayment(double: DoublePayment) {
    const resolution = resolutions[double.key];
    const covering = resolution?.covering || 'kept';
    const moving = typeof resolution?.other === 'object';
    const target = typeof resolution?.other === 'object' ? resolution.other.moveToChargeId : '';
    const absorbed = absorbedLine(double, covering);
    return <View key={double.key} style={ui.card}>
      <Text style={ui.strong}>Какая оплата закрывает {doubleSubject(double.label)}</Text>
      <View style={ui.chips}>
        <Chip testID={`merge-cover-${double.key}-kept`} label={paymentText(double.kept)} detail={keptTag} selected={covering === 'kept'} accent={accent} onPress={() => resolve(double.key, { covering: 'kept' })} />
        <Chip testID={`merge-cover-${double.key}-removed`} label={paymentText(double.removed)} detail={removedTag} selected={covering === 'removed'} accent={accent} onPress={() => resolve(double.key, { covering: 'removed' })} />
      </View>
      {absorbed ? <Text style={ui.help}>{absorbed}</Text> : null}
      <Text style={ui.strong}>Что сделать с другой оплатой</Text>
      <View style={ui.chips}>
        {double.moveTargets.length ? <Chip testID={`merge-move-${double.key}`} label="Перенести на другой месяц" selected={moving} accent={accent}
          onPress={() => resolve(double.key, { other: { moveToChargeId: target } })} /> : null}
        <Chip testID={`merge-overpay-${double.key}`} label="Оставить переплатой (вернуть родителю вне приложения)" selected={!moving} accent={accent} onPress={() => resolve(double.key, { other: 'overpayment' })} />
      </View>
      {!double.moveTargets.length ? <Text style={ui.help}>Неоплаченных месяцев для переноса нет.</Text> : null}
      {moving ? <View style={ui.chips}>
        {double.moveTargets.map(month => <Chip key={month.chargeId} testID={`merge-move-${double.key}-${month.chargeId}`} label={month.label} selected={target === month.chargeId} accent={accent}
          onPress={() => resolve(double.key, { other: { moveToChargeId: month.chargeId } })} />)}
      </View> : null}
    </View>;
  }

  return <View testID="merge-screen" style={ui.screen}>
    <ScrollView contentContainerStyle={ui.content} keyboardShouldPersistTaps="handled">
      <ScreenHeader title="Объединение записей" purpose="Это один и тот же спортсмен? Выберите верные данные: вторая запись будет удалена, вся её история перейдёт в первую." onBack={onBack} />
      {loading ? <Text style={ui.help} accessibilityLiveRegion="polite">Загружаем обе записи…</Text> : null}
      {preview && !savedResult ? <>
        <View style={ui.card}>
          <Text accessibilityRole="header" style={ui.strong}>Останется: {preview.kept.fullName} · № {preview.kept.id}</Text>
          <Text style={ui.help}>{historyLine(preview.kept.history)}</Text>
        </View>
        <View style={ui.card}>
          <Text accessibilityRole="header" style={ui.strong}>Будет удалена: {preview.removed.fullName} · № {preview.removed.id}{preview.removed.website ? ' · с сайта' : ''}</Text>
          <Text style={ui.help}>{historyLine(preview.removed.history)}</Text>
        </View>
        {preview.familyContactProblem ? <Text accessibilityLiveRegion="polite" style={ui.error}>{preview.familyContactProblem}</Text> : null}
        {scope && !preview.familyContactProblem ? <Section title="Доступ родителей к другим детям">
          <Text style={ui.text}>{scope.token
            ? `После объединения родители обеих семей получат семейный доступ ко всем детям, в том числе: ${scope.children.join(', ')}. Проверьте, что каждый родитель вправе видеть их данные.`
            : 'В семьях есть другие дети. Такое объединение должен проверить администратор федерации.'}</Text>
          {scope.token ? <Chip testID="merge-family-access-approve" label="Проверил доступ каждого родителя к этим детям" selected={!needsApproval} accent={accent}
            onPress={() => approveFamilyScope(needsApproval ? scope.token! : '')} /> : null}
        </Section> : null}
        {[...preview.fields, ...preview.familyFields].map(fieldRow)}
        {preview.charges.length ? <Section title="Счета за один и тот же месяц или турнир">
          {preview.charges.map(charge => {
            const cancelled = charge.kept.cancelled || charge.removed.cancelled;
            const keep = choices.charges[charge.key] || charge.keep;
            // The administrator's «Какая оплата закрывает…» below decides which of these stays.
            const byPayment = chargeDecidedByPayment(preview, charge);
            return <View key={charge.key} style={ui.row}>
              <Text style={ui.label}>{charge.label}</Text>
              {charge.choose && editable && !cancelled && !byPayment ? <View style={ui.chips}>
                <Chip testID={`merge-charge-${charge.key}-kept`} label={chargeSideLabel(charge.kept)} detail="первая запись" selected={keep === 'kept'} accent={accent} onPress={() => pick('charges', charge.key, 'kept')} />
                <Chip testID={`merge-charge-${charge.key}-removed`} label={chargeSideLabel(charge.removed)} detail="вторая запись" selected={keep === 'removed'} accent={accent} onPress={() => pick('charges', charge.key, 'removed')} />
              </View> : <>
                <Text style={ui.text}>Первая запись: {chargeSideLabel(charge.kept)}</Text>
                <Text style={ui.text}>Вторая запись: {chargeSideLabel(charge.removed)}</Text>
                <Text style={ui.help}>{byPayment ? 'Какой счёт останется, решает выбор оплаты в разделе «Двойная оплата».'
                  : `Останется счёт ${keep === 'removed' ? 'второй' : 'первой'} записи.`}</Text>
              </>}
            </View>;
          })}
        </Section> : null}
        {preview.entries.length ? <Section title="Заявки на один турнир">
          {preview.entries.map(entry => {
            const keep = choices.entries[entry.key] || entry.keep;
            const loss = entryLoss(entry, keep);
            return <View key={entry.key} style={ui.row}>
              <Text style={ui.label}>{entry.label}</Text>
              {editable ? <View style={ui.chips}>
                <Chip testID={`merge-entry-${entry.key}-kept`} label="Заявка первой записи" detail={entrySideLabel(entry.kept)} selected={keep === 'kept'} accent={accent} onPress={() => pick('entries', entry.key, 'kept')} />
                <Chip testID={`merge-entry-${entry.key}-removed`} label="Заявка второй записи" detail={entrySideLabel(entry.removed)} selected={keep === 'removed'} accent={accent} onPress={() => pick('entries', entry.key, 'removed')} />
              </View> : <Text style={ui.text}>Останется заявка {keep === 'removed' ? 'второй' : 'первой'} записи</Text>}
              {loss ? <Text style={ui.help}>{loss}</Text> : null}
            </View>;
          })}
        </Section> : null}
        {preview.attendanceBoth > 0 ? <Section title="Посещения">
          <Text style={ui.text}>Отметки на одних и тех же занятиях: {preview.attendanceBoth}. Останется «был», если он отмечен хотя бы в одной записи.</Text>
        </Section> : null}
        {!preview.sameFamily ? <Section title="Семья">
          <Text style={ui.text}>Семья второй записи объединится с семьёй первой записи: договор, согласие на обработку данных, контакты родителей и привязка VK перейдут к ней.{preview.siblings > 0 ? ` Другие дети этой семьи: ${preview.siblings}.` : ''}</Text>
        </Section> : null}
        {view.paymentMode === 'resolve' ? <Section title="Двойная оплата">{preview.doublePayments.map(doublePayment)}</Section> : null}
      </> : null}
      {savedResult ? <View accessibilityLiveRegion="polite">
        <Notice tone={refreshError ? 'warning' : 'info'} title={savedResult.status === 'merged' ? 'Записи объединены на сервере.' : 'Объединение отправлено администратору.'}
          detail={refreshError ? 'Не удалось загрузить обновлённые данные. Повторите загрузку.' : 'Загружаем обновлённые данные…'} />
        {refreshError ? <Btn testID="merge-refresh" title={busy ? 'Обновляем…' : 'Загрузить результат'} accent={accent} disabled={busy} onPress={() => void retryRefresh(savedResult)} /> : null}
      </View> : null}
      {!savedResult && view.notice ? <Notice tone={problem && !problem.offline ? 'error' : 'warning'} title={view.notice} /> : null}
      {problem ? <Btn testID="merge-reload" title="Загрузить снова" accent={accent} onPress={() => void load()} /> : null}
      {stalePreview ? <Btn testID="merge-refresh-preview" title="Обновить данные для сравнения" accent={accent} onPress={() => void load()} /> : null}
      {sendError ? <Text style={ui.error} accessibilityLiveRegion="polite">{sendError}</Text> : null}
      {!savedResult ? <Btn testID="merge-submit" title={busy ? 'Объединяем…' : view.submitLabel} kind="primary" accent={accent} disabled={needsApproval || stalePreview || !view.canSubmit} onPress={submit} /> : null}
    </ScrollView>
  </View>;
}
