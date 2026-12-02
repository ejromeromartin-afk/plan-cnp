import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDayNutritionTotals,
  computeImproviseTotals,
  sanitizeNutritionStateForFirestore,
} from './nutritionMath';
import type { NutritionStateData } from '../types/nutrition';

test('computeDayNutritionTotals aggregates completed meals, meal variants, extras, and burned kcal', () => {
  const totals = computeDayNutritionTotals(
    'lun',
    {
      completedMeals: {
        lun_desayuno: true,
        lun_comida: true,
      },
      mealVariants: {
        lun_desayuno: 1, // 535 kcal, 31g prot
        lun_comida: 0, // 680 kcal, 56g prot
      },
      extraMeals: {
        lun: [
          {
            id: 'ex1',
            name: 'Batido post-entreno',
            kcal: 185,
            prot: 28,
            source: 'Manual',
            time: '19:30',
          },
        ],
      },
    },
    { targetKcal: 2150, targetProt: 150, burnedKcal: 420 }
  );

  assert.equal(totals.eatenKcal, 535 + 680 + 185);
  assert.equal(totals.eatenProt, 31 + 56 + 28);
  assert.equal(totals.completedCount, 2);
  assert.equal(totals.burnedKcal, 420);
  assert.equal(totals.netKcal, 1400 - 420);
  assert.equal(totals.remainingKcal, 750);
});

test('computeImproviseTotals sums ingredients accurately', () => {
  const result = computeImproviseTotals([
    { rowId: 'r1', ingredientId: 'pechuga', qty: 200 }, // 224 kcal, 45g P
    { rowId: 'r2', ingredientId: 'huevos', qty: 2 },
  ]);
  assert.ok(result.totalKcal > 220);
  assert.ok(result.totalProt >= 45);
  assert.ok(result.summaryName.startsWith('Plato improvisado:'));
});

test('sanitizeNutritionStateForFirestore enforces schema bounds cleanly', () => {
  const huge: NutritionStateData = {
    completedMeals: { lun_desayuno: true, lun_cena: false },
    mealVariants: { lun_desayuno: 5, lun_cena: 0 },
    extraMeals: {
      lun: [{ id: '1', name: 'x'.repeat(200), kcal: 9999, prot: 500, source: 'Manual', time: '12:00' }],
    },
    supplements: { lun_creatina: true },
    inventoryChecked: { inv_salmon: true },
    customInventory: [{ name: 'Avena', qty: '500 g', cat: 'cat_despensa' }],
    scanHistory: [],
  };
  const clean = sanitizeNutritionStateForFirestore(huge, 'uid_123');
  assert.equal(clean.userId, 'uid_123');
  assert.equal(clean.completedMeals.lun_desayuno, true);
  assert.equal('lun_cena' in clean.completedMeals, false);
  assert.equal(clean.mealVariants.lun_desayuno, 2);
  assert.equal(clean.extraMeals.lun[0].name.length, 120);
  assert.equal(clean.extraMeals.lun[0].kcal, 5000);
});
