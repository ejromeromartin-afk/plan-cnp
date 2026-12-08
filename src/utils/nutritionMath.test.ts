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
  assert.deepEqual(clean.mealEdits, {});
});

test('computeDayNutritionTotals uses exact edited macros from mealEdits immediately', () => {
  const totals = computeDayNutritionTotals(
    'lun',
    {
      completedMeals: { lun_desayuno: true },
      mealVariants: {},
      mealEdits: {
        lun_desayuno_0: {
          name: 'Café con leche + Pan integral casero + Queso de Burgos',
          kcal: 290,
          prot: 17,
          items: 'Café con leche y poca panela + 1 rebanada pan integral casero (50 g) + 2 cubitos queso de Burgos.',
          prep: '',
          removedItems: ['½ aguacate', '1 huevo duro', '1 kiwi'],
          addedItems: [],
        },
      },
      extraMeals: {},
    },
    { targetKcal: 2150, targetProt: 150 }
  );

  assert.equal(totals.eatenKcal, 290);
  assert.equal(totals.eatenProt, 17);
  assert.equal(totals.completedCount, 1);
  assert.equal(totals.kcalPct, Math.round((290 / 2150) * 100));
  assert.equal(totals.protPct, Math.round((17 / 150) * 100));
});

test('computeDayNutritionTotals derives real-time kcal, P, HC, G from date-scoped structured ingredients', () => {
  const dateIso = '2026-12-08';
  const totals = computeDayNutritionTotals(
    'mar',
    {
      completedMeals: { mar_comida: true },
      mealVariants: {},
      mealEdits: {
        [`${dateIso}_comida_0`]: {
          name: 'Pechuga + Arroz',
          kcal: 1, // stale number must be ignored!
          prot: 1,
          items: 'stale',
          prep: '',
          removedItems: [],
          addedItems: [],
          dateIso,
          ingredients: [
            {
              id: 'i1',
              foodId: 'pechuga_pollo',
              name: 'Pechuga de pollo (crudo)',
              qty: 200,
              unit: 'g',
              kcalPer100g: 112,
              protPer100g: 22.8,
              carbsPer100g: 0,
              fatPer100g: 1.8,
              kcal: 0,
              prot: 0,
              carbs: 0,
              fat: 0,
            },
            {
              id: 'i2',
              foodId: 'arroz_blanco',
              name: 'Arroz blanco (en crudo)',
              qty: 100,
              unit: 'g',
              kcalPer100g: 360,
              protPer100g: 7,
              carbsPer100g: 79,
              fatPer100g: 0.7,
              kcal: 0,
              prot: 0,
              carbs: 0,
              fat: 0,
            },
          ],
        },
      },
      extraMeals: {},
    },
    { targetKcal: 2150, targetProt: 150, dateIso, allowLegacyFallback: true }
  );

  // 200g chicken (224 kcal, 45.6 P, 0 HC, 3.6 G) + 100g rice (360 kcal, 7 P, 79 HC, 0.7 G)
  assert.equal(totals.eatenKcal, 584);
  assert.equal(totals.eatenProt, 53);
  assert.equal(totals.eatenCarbs, 79);
  assert.equal(totals.eatenFat, 4);

  // Next week (2026-12-15) does NOT inherit 2026-12-08's edit!
  const nextWeekTotals = computeDayNutritionTotals(
    'mar',
    {
      completedMeals: { '2026-12-15_comida': true },
      mealVariants: {},
      mealEdits: {
        [`${dateIso}_comida_0`]: {
          name: 'Pechuga + Arroz',
          kcal: 584,
          prot: 53,
          items: '200 g Pechuga + 100 g Arroz.',
          prep: '',
          removedItems: [],
          addedItems: [],
          dateIso,
        },
      },
      extraMeals: {},
    },
    { targetKcal: 2150, targetProt: 150, dateIso: '2026-12-15', allowLegacyFallback: false }
  );
  // Uses Martes comida option 0 base template (690 kcal, 56g P)
  assert.equal(nextWeekTotals.eatenKcal, 690);
  assert.equal(nextWeekTotals.eatenProt, 56);
});


