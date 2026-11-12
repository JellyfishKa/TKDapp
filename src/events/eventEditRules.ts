// 0.9.1 «Изменить сведения»: pure rules behind src/EventTools.tsx (tournaments and camps), unit-tested.
import { Entity, asText } from '../types';

/** Registration deadline and start are plain YYYY-MM-DD days; the deadline may be the start day itself. */
export function registrationDeadlineProblem(deadlineDay: string, startDay: string): string | null {
  return deadlineDay && startDay && deadlineDay > startDay ? 'Срок заявок должен быть не позже начала' : null;
}

/**
 * What the form does when its event prop changes: a new event is seeded; a newer version of the same event re-seeds
 * only a closed form — an open one keeps what the user typed and shows a notice (web fix 3).
 */
export function versionChangeAction(seeded: { id: unknown; version?: unknown } | null, next: { id: unknown; version?: unknown }, editing: boolean): 'seed' | 'keep' | 'none' {
  if (!seeded || asText(seeded.id) !== asText(next.id)) return 'seed';
  if (asText(seeded.version) === asText(next.version)) return 'none';
  return editing ? 'keep' : 'seed';
}

/** «Новый турнир» / «Новые сборы»: something was typed, so Esc (or Android «Назад») asks before dropping it (web fix 10). */
export function eventFormHasText(form: { name: string; start: string; end: string; place: string; capacity: string }): boolean {
  return Object.values(form).some(value => value.trim() !== '');
}

export type EventEditFields = {
  level: boolean; festival: boolean; paymentRequired: boolean; organizerEmail: boolean; drawSheetHeader: boolean;
  startHint: string; endHint: string;
};

/**
 * Which fields «Изменить сведения» shows. A camp has no tournament level, festival, obligatory payment, organizer
 * e-mail or draw sheet, so those stay hidden there; e-mail needs canEditOrganizerEmail, the draw-sheet header the administrator.
 */
export function eventEditFields(input: { camp: boolean; isAdmin: boolean; canEditOrganizerEmail: boolean }): EventEditFields {
  const tournament = !input.camp;
  return {
    level: tournament, festival: tournament, paymentRequired: tournament,
    organizerEmail: tournament && input.canEditOrganizerEmail, drawSheetHeader: tournament && input.isAdmin,
    startHint: tournament ? 'Результаты на турнире можно отмечать с этого дня.' : 'Первый день сборов.',
    endHint: tournament ? 'Если турнир идёт один день, оставьте пустым.' : 'Последний день сборов. Если сборы идут один день, оставьте пустым.',
  };
}

export function eventChangedNotice(event: Entity): string {
  return `${asText(event.type) === 'camp' ? 'Сборы' : 'Турнир'} изменили на другом устройстве. Проверьте поля перед сохранением.`;
}

export type EventFormValues = {
  title: string; location: string; organizer: string; description: string; deadline: string; startsOn: string; endsOn: string;
  organizerEmail: string; organizerEmailCc: string; region: string; department: string; drawSheetTitle: string;
  level: string; festival: string[]; paymentRequired: boolean;
};
export type EventFormKey = keyof EventFormValues;

/** The form's values as seeded from an event. */
export function eventFormOf(event: Entity, level: string, festival: string[], dateInput: (value: unknown) => string): EventFormValues {
  return {
    title: asText(event.title), location: asText(event.location), organizer: asText(event.organizer), description: asText(event.description),
    deadline: dateInput(event.registrationDeadline), startsOn: dateInput(event.startsOn ?? event.starts_on), endsOn: dateInput(event.endsOn ?? event.ends_on),
    organizerEmail: asText(event.organizerEmail ?? event.organizer_email), organizerEmailCc: asText(event.organizerEmailCc ?? event.organizer_email_cc),
    region: asText(event.region), department: asText(event.department), drawSheetTitle: asText(event.drawSheetTitle),
    level, festival, paymentRequired: event.paymentRequired === true,
  };
}

/**
 * A newer version of the event arrived while the form is open: fields the user did not touch take the new server
 * value, touched ones keep the typed value. `notice` is true only when a touched field differs from the new value.
 */
export function mergeEventForm(form: EventFormValues, touched: ReadonlySet<EventFormKey>, next: EventFormValues): { form: EventFormValues; notice: boolean } {
  const merged = { ...next } as Record<string, unknown>;
  let notice = false;
  for (const key of touched) {
    merged[key] = form[key];
    if (JSON.stringify(form[key]) !== JSON.stringify(next[key])) notice = true;
  }
  return { form: merged as EventFormValues, notice };
}
