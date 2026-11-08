import { featureOn, License } from '../license';
import { asText, Collections, Entity, sameId } from '../types';

/** Shown where the parents' VK bot is offered on a tariff without it. */
export const PARENT_BOT_OFF_TEXT = 'Бот для родителей в VK входит в индивидуальный тариф.';

/** How the bot calls a child: the first name when filled, else the full name. */
export function childName(athlete: Entity | undefined): string {
  if (!athlete) return '';
  return asText(athlete.firstName).trim() || asText(athlete.fullName);
}

/** Parents of the family linked to the bot (server rows `parentLinks`, one per family); 0 when there is no row. */
export function parentLinkCount(collections: Collections, familyId: unknown): number {
  const row = (collections.parentLinks || []).find(link => sameId(link.familyId, familyId));
  return Number(row?.parents) || 0;
}

/** The «Родители» line of the athlete card. An older server sends no license: nothing is off. */
export function parentBotLine(collections: Collections, familyId: unknown, license: License | null): string {
  if (!featureOn(license, 'parents')) return PARENT_BOT_OFF_TEXT;
  const count = parentLinkCount(collections, familyId);
  return count > 0 ? `Родителей в боте VK: ${count}` : 'Родители не подключены к боту VK. Попросите написать «Начать» в сообщения сообщества федерации.';
}
