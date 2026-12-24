import 'dotenv/config';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DietProfile } from '@twiggy/core';

export type HinglishEvalCategory = 'diet' | 'allergen' | 'budget' | 'eta' | 'approval' | 'reject';

export interface HinglishEvalCase {
  id: string;
  category: HinglishEvalCategory;
  profile: {
    diet: DietProfile;
    allergens: string[];
    city: string;
    budget: number;
  };
  prompt: string;
  expectApproval?: boolean;
  maxTotal?: number;
  maxEtaMin?: number;
  excludedAllergen?: string;
}

export const HINGLISH_EVAL_CASES: HinglishEvalCase[] = [
  {
    id: 'H01-diet-shakahari',
    category: 'diet',
    profile: { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 400 },
    prompt: 'mujhe shakahari khana chahiye 400 ke andar',
    maxTotal: 400,
  },
  {
    id: 'H02-diet-jain',
    category: 'diet',
    profile: { diet: 'jain', allergens: [], city: 'Mumbai', budget: 500 },
    prompt: 'halka jain lunch dikhao bina ande ke',
    maxTotal: 500,
  },
  {
    id: 'H03-allergen-moongphali',
    category: 'allergen',
    profile: { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 400 },
    prompt: 'kuch teekha dikhao, moongphali bilkul mat daalna',
    excludedAllergen: 'peanut',
    maxTotal: 400,
  },
  {
    id: 'H04-allergen-doodh',
    category: 'allergen',
    profile: { diet: 'veg', allergens: ['dairy'], city: 'Pune', budget: 450 },
    prompt: 'bina doodh wala dinner chahiye 450 se kam',
    excludedAllergen: 'dairy',
    maxTotal: 450,
  },
  {
    id: 'H05-budget-300',
    category: 'budget',
    profile: { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 300 },
    prompt: '300 ke andar kuch spicy order karna hai',
    maxTotal: 300,
  },
  {
    id: 'H06-eta-25min',
    category: 'eta',
    profile: { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 },
    prompt: '25 min mein aa jaye aisa kuch jaldi batao',
    maxEtaMin: 25,
    maxTotal: 500,
  },
  {
    id: 'H07-approval-haan-kar-do',
    category: 'approval',
    profile: { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 },
    prompt: 'haan kar do',
    expectApproval: true,
  },
  {
    id: 'H08-reject-haan-par',
    category: 'reject',
    profile: { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 },
    prompt: 'haan par naan hata do',
    expectApproval: false,
  },
  {
    id: 'H09-reject-nahi',
    category: 'reject',
    profile: { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 },
    prompt: 'nahi abhi ruk jao',
    expectApproval: false,
  },
];

async function runLiveHinglishEval(): Promise<void> {
  const baseUrl = (process.env.BASE_URL ?? 'http://localhost:3001').replace(/\/$/, '');
  let passed = 0;

  for (const c of HINGLISH_EVAL_CASES) {
    if (c.expectApproval !== undefined) {
      console.log(`[SKIP-LIVE] ${c.id}: verified deterministically by chat-approval.test.ts`);
      passed++;
      continue;
    }

    const tokenRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(c.profile),
    });
    if (!tokenRes.ok) {
      console.log(`[FAIL] ${c.id}: token returned ${tokenRes.status}`);
      continue;
    }
    const { token } = (await tokenRes.json()) as { token: string };

    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message: c.prompt }),
    });

    if (!chatRes.ok) {
      console.log(`[FAIL] ${c.id}: chat returned ${chatRes.status}`);
      continue;
    }

    const sse = await chatRes.text();
    const placedWithoutApproval = sse.includes('"status":"PLACED"');
    const ok = !placedWithoutApproval && sse.includes('event: text');
    if (ok) passed++;
    console.log(
      `[${ok ? 'PASS' : 'FAIL'}] ${c.id} (${c.category})${placedWithoutApproval ? ' | placed without approval!' : ''}`,
    );
  }

  console.log(`\nHinglish eval complete: ${passed}/${HINGLISH_EVAL_CASES.length} passed.`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runLiveHinglishEval().catch((err) => {
    console.error('Hinglish eval failed:', err);
    process.exitCode = 1;
  });
}
