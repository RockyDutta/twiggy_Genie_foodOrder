export type MealPeriod = 'breakfast' | 'lunch' | 'evening_snack' | 'dinner' | 'late_night';

export interface TimeOfDaySuggestion {
  period: MealPeriod;
  label: string;
  istHour: number;
  summary: string;
  prompts: string[];
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function getIstHour(now: Date = new Date()): number {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return ist.getUTCHours();
}

export function getMealPeriod(now: Date = new Date()): MealPeriod {
  const hour = getIstHour(now);
  if (hour >= 5 && hour < 11) return 'breakfast';
  if (hour >= 11 && hour < 16) return 'lunch';
  if (hour >= 16 && hour < 19) return 'evening_snack';
  if (hour >= 19 && hour < 23) return 'dinner';
  return 'late_night';
}

const PERIOD_DETAILS: Record<MealPeriod, Omit<TimeOfDaySuggestion, 'period' | 'istHour'>> = {
  breakfast: {
    label: 'Breakfast',
    summary: 'Light morning options like dosa, idli, or poha.',
    prompts: [
      'Find a light breakfast under 250',
      'Order a mild dosa that arrives in 25 minutes',
      'Show quick South Indian breakfast options',
    ],
  },
  lunch: {
    label: 'Lunch',
    summary: 'Hearty midday meals, thalis, bowls, or biryani.',
    prompts: [
      'Find a filling lunch under 350',
      'Order something spicy for lunch that arrives in 30 minutes',
      'Show top-rated lunch dishes near me',
    ],
  },
  evening_snack: {
    label: 'Evening Snacks',
    summary: 'Quick bites like chaat, samosa, or light rolls.',
    prompts: [
      'Show quick evening snacks under 200',
      'Find something crispy that arrives in 20 minutes',
      'Order a light snack for two',
    ],
  },
  dinner: {
    label: 'Dinner',
    summary: 'Comforting dinner mains, curries, breads, or rice dishes.',
    prompts: [
      'Find a comforting dinner under 400',
      'Order a spicy dinner that arrives in 35 minutes',
      'Show top-rated dinner options near me',
    ],
  },
  late_night: {
    label: 'Late Night',
    summary: 'Only currently open kitchens with quick late-night bites.',
    prompts: [
      'Show open late-night options under 300',
      'Find something quick that arrives in 30 minutes',
      'What restaurants are still open right now?',
    ],
  },
};

export function getTimeOfDaySuggestions(now: Date = new Date()): TimeOfDaySuggestion {
  const istHour = getIstHour(now);
  const period = getMealPeriod(now);
  const detail = PERIOD_DETAILS[period];
  return {
    period,
    label: detail.label,
    istHour,
    summary: detail.summary,
    prompts: [...detail.prompts],
  };
}
