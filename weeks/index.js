import { week1 } from './w1.js';
import { week2 } from './w2.js';
import { week3 } from './w3.js';
import { week4 } from './w4.js';
import { week5 } from './w5.js';
import { week6 } from './w6.js';
import { week7 } from './w7.js';

export const WEEKS = [week1, week2, week3, week4, week5, week6, week7];

export function getWeekById(id) {
  return WEEKS.find((w) => w.id === id) || week1;
}

export function getAllCards() {
  return WEEKS.flatMap((w) => (Array.isArray(w.cards) ? w.cards : []));
}
