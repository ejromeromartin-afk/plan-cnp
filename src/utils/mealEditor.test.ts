import test from 'node:test';
import assert from 'node:assert/strict';
import { WEEKLY_MENU } from '../data/nutritionData';
import {
  FOOD_CATALOG,
  searchFoodCatalog,
} from '../data/foodCatalog';
import {
  buildEditableIngredients,
  buildStructuredIngredientsForEditor,
  computeIngredientLineMacros,
  computeMealMacrosFromIngredients,
  createStructuredIngredientFromCatalog,
  estimateIngredientMacros,
  generateTitleFromIngredients,
  getDateMealEditKey,
  getIsoDateForNutritionDay,
  getMealEditKey,
  isMealOptionModified,
  joinMealItems,
  parseBaseOptionToStructuredIngredients,
  recomputeMealFromIngredients,
  resolveEffectiveMealOption,
  resolveMealEditForDate,
  restoreMealOptionInMenu,
  sanitizeCustomFoodsList,
  sanitizeMealEditsMap,
  sanitizeSavedMealsList,
  splitMealItems,
  updateMealOptionInMenu,
} from './mealEditor';

test('splitMealItems and joinMealItems preserve ingredients cleanly', () => {
  const raw =
    'Café con leche y poca panela + 1 rebanada pan integral casero (50 g) + ½ aguacate + 2 cubitos queso de Burgos + 1 huevo duro + 1 kiwi.';
  const parts = splitMealItems(raw);
  assert.equal(parts.length, 6);
  assert.equal(parts[3], '2 cubitos queso de Burgos');
  assert.equal(parts[5], '1 kiwi');
  assert.equal(joinMealItems(parts), raw);
});

test('estimateIngredientMacros estimates queso de Burgos and other common items', () => {
  const oneCube = estimateIngredientMacros('1 cubito queso de Burgos');
  assert.equal(oneCube.kcal, 45);
  assert.equal(oneCube.prot, 4);

  const twoCubes = estimateIngredientMacros('2 cubitos queso de Burgos');
  assert.equal(twoCubes.kcal, 90);
  assert.equal(twoCubes.prot, 8);

  const halfAvocado = estimateIngredientMacros('½ aguacate');
  assert.equal(halfAvocado.kcal, 120);
  assert.equal(halfAvocado.prot, 2);

  const chickenGrams = estimateIngredientMacros('200 g pechuga de pollo a la plancha');
  assert.equal(chickenGrams.kcal, 230);
  assert.equal(chickenGrams.prot, 46);
});

test('recomputeMealFromIngredients calculates EXACT sum of active base + added ingredients and regenerates title without removed items', () => {
  const breakfast = WEEKLY_MENU[0].meals[0].options[0];
  const ingredients = buildEditableIngredients(breakfast);

  // Uncheck aguacate, huevo duro, and kiwi -> keep Café con leche (75/4), Pan integral (125/5), 2 cubitos queso de Burgos (90/8)
  const toggled = ingredients.map((ing) => {
    const low = ing.text.toLowerCase();
    if (low.includes('aguacate') || low.includes('huevo') || low.includes('kiwi')) {
      return { ...ing, included: false };
    }
    return ing;
  });

  const result = recomputeMealFromIngredients(
    breakfast.kcal,
    breakfast.prot,
    toggled,
    breakfast.name
  );

  assert.equal(result.removedCount, 3);
  assert.deepEqual(result.removedItems, ['½ aguacate', '1 huevo duro', '1 kiwi']);
  // Exact sum of active items: 75 + 125 + 90 = 290 kcal, 4 + 5 + 8 = 17 g P (NOT 530 - 243 = 287!)
  assert.equal(result.kcal, 290);
  assert.equal(result.prot, 17);
  // Dynamic title excludes removed foods completely
  const titleLow = result.autoTitle.toLowerCase();
  assert.equal(titleLow.includes('aguacate'), false);
  assert.equal(titleLow.includes('huevo'), false);
  assert.equal(titleLow.includes('kiwi'), false);
  assert.equal(titleLow.includes('café con leche'), true);
  assert.equal(titleLow.includes('pan integral'), true);
  assert.equal(titleLow.includes('queso de burgos'), true);

  // Now add 1 plátano (95 kcal, 1g P) -> exact sum = 385 kcal, 18g P
  const withBanana = [
    ...toggled,
    {
      id: 'added_1',
      text: '1 plátano',
      included: true,
      estKcal: 95,
      estProt: 1,
      isAdded: true,
    },
  ];
  const addedResult = recomputeMealFromIngredients(
    breakfast.kcal,
    breakfast.prot,
    withBanana,
    breakfast.name
  );
  assert.equal(addedResult.kcal, 385);
  assert.equal(addedResult.prot, 18);
  assert.equal(addedResult.addedCount, 1);
  assert.equal(addedResult.autoTitle.toLowerCase().includes('plátano'), true);
});

test('resolveEffectiveMealOption hides fixed base prep when base items are removed and preserves edits on reopen', () => {
  const breakfast = WEEKLY_MENU[0].meals[0].options[0];
  const savedEdit = {
    name: generateTitleFromIngredients([
      'Café con leche y poca panela',
      '1 rebanada pan integral casero (50 g)',
      '2 cubitos queso de Burgos',
    ]),
    customName: false,
    kcal: 290,
    prot: 17,
    items: 'Café con leche y poca panela + 1 rebanada pan integral casero (50 g) + 2 cubitos queso de Burgos.',
    prep: breakfast.prep, // even if stale prep leaked in, resolveEffectiveMealOption hides it when removedItems > 0
    customPrep: false,
    removedItems: ['½ aguacate', '1 huevo duro', '1 kiwi'],
    addedItems: [{ text: '10 g nueces', kcal: 65, prot: 2 }],
  };

  const resolved = resolveEffectiveMealOption(breakfast, savedEdit);
  assert.equal(resolved.isEdited, true);
  assert.equal(resolved.showPrep, false);
  assert.equal(resolved.option.prep, '');
  assert.equal(resolved.option.kcal, 290);
  assert.equal(resolved.option.prot, 17);
  assert.equal(resolved.removedItems.length, 3);
  assert.equal(resolved.addedItems.length, 1);

  // Reopening modal restores all 6 base items (3 unchecked) + 1 added item (checked)
  const reopened = buildEditableIngredients(breakfast, savedEdit);
  assert.equal(reopened.length, 7);
  assert.equal(reopened.filter((i) => !i.isAdded && !i.included).length, 3);
  assert.equal(reopened.filter((i) => i.isAdded && i.included).length, 1);
});

test('sanitizeMealEditsMap and getMealEditKey enforce safe Firestore bounds', () => {
  assert.equal(getMealEditKey('lun', 'desayuno', 0), 'lun_desayuno_0');
  const clean = sanitizeMealEditsMap({
    lun_desayuno_0: {
      name: 'Café con leche + Pan integral',
      kcal: 290,
      prot: 17,
      items: 'Café con leche + Pan integral.',
      prep: '',
      removedItems: ['½ aguacate'],
      addedItems: [{ text: '1 plátano', kcal: 95, prot: 1 }],
    },
  });
  assert.equal(clean.lun_desayuno_0.kcal, 290);
  assert.equal(clean.lun_desayuno_0.removedItems[0], '½ aguacate');
  assert.equal(clean.lun_desayuno_0.addedItems[0].text, '1 plátano');
});

test('updateMealOptionInMenu and restoreMealOptionInMenu work immutably', () => {
  const orig = WEEKLY_MENU[0].meals[0].options[0];
  const edited = {
    ...orig,
    kcal: 440,
    prot: 20,
    items: 'Café con leche + 1 rebanada pan integral casero (50 g) + ½ aguacate + 1 huevo duro + 1 kiwi.',
  };

  const nextMenu = updateMealOptionInMenu(WEEKLY_MENU, 'lun', 'desayuno', 0, edited);
  assert.notEqual(nextMenu, WEEKLY_MENU);
  assert.equal(nextMenu[0].meals[0].options[0].kcal, 440);
  assert.equal(WEEKLY_MENU[0].meals[0].options[0].kcal, orig.kcal);
  assert.equal(isMealOptionModified(nextMenu[0].meals[0].options[0], orig), true);

  const restored = restoreMealOptionInMenu(nextMenu, WEEKLY_MENU, 'lun', 'desayuno', 0);
  assert.equal(restored[0].meals[0].options[0].kcal, orig.kcal);
  assert.equal(isMealOptionModified(restored[0].meals[0].options[0], orig), false);
});

test('local food catalog search finds key requested foods and custom foods offline at 0 €', () => {
  const requiredQueries = [
    'pechuga de pollo',
    'contramuslo',
    'salmón',
    'carne picada',
    'lomo de cerdo',
    'huevo',
    'atún',
    'arroz blanco',
    'boniato',
    'patata',
    'avena',
    'wasa',
    'espinacas',
    'canónigos',
    'aguacate',
    'hummus',
    'burgos',
    'mozzarella',
    'cacahuete',
    'panela',
    'alpro',
    'aceite de oliva',
  ];
  for (const q of requiredQueries) {
    const hits = searchFoodCatalog(q);
    assert.ok(hits.length > 0, `Expected local catalog match for "${q}"`);
  }

  const customFoods = sanitizeCustomFoodsList([
    {
      id: 'cf_batido',
      name: 'Queso fresco batido 0%',
      kcalPer100g: 46,
      protPer100g: 8,
      carbsPer100g: 3.5,
      fatPer100g: 0.1,
      defaultUnit: 'g',
    },
  ]);
  const customHits = searchFoodCatalog('batido', customFoods);
  assert.equal(customHits[0].id, 'cf_batido');
  assert.equal(customHits[0].isCustom, true);
});

test('structured ingredient calculation derives live kcal, P, HC, G with single source of truth', () => {
  const chicken = FOOD_CATALOG.find((f) => f.id === 'pechuga_pollo')!;
  const rice = FOOD_CATALOG.find((f) => f.id === 'arroz_blanco')!;
  const oil = FOOD_CATALOG.find((f) => f.id === 'aceite_oliva')!;

  const ing1 = createStructuredIngredientFromCatalog(chicken, { qty: 200, unit: 'g', id: 'i1' });
  const ing2 = createStructuredIngredientFromCatalog(rice, { qty: 80, unit: 'g', id: 'i2' });
  const ing3 = createStructuredIngredientFromCatalog(oil, { qty: 10, unit: 'g', id: 'i3' });

  // 200g chicken: 224 kcal, 45.6 P, 0 HC, 3.6 G
  assert.equal(ing1.kcal, 224);
  assert.equal(ing1.prot, 45.6);
  assert.equal(ing1.carbs, 0);
  assert.equal(ing1.fat, 3.6);

  // 80g raw rice: 288 kcal, 5.6 P, 63.2 HC, 0.6 G
  assert.equal(ing2.kcal, 288);
  assert.equal(ing2.carbs, 63.2);

  // 10g AOVE: 88 kcal, 0 P, 0 HC, 10 G
  assert.equal(ing3.kcal, 88);
  assert.equal(ing3.fat, 10);

  const meal = computeMealMacrosFromIngredients([ing1, ing2, ing3]);
  assert.equal(meal.kcal, 224 + 288 + 88);
  assert.equal(meal.prot, Math.round(45.6 + 5.6));
  assert.equal(meal.carbs, Math.round(63.2));
  assert.equal(meal.fat, Math.round(3.6 + 0.6 + 10));

  // Changing grams of chicken from 200g -> 250g recalculates live
  const updatedChicken = { ...ing1, qty: 250 };
  const line = computeIngredientLineMacros(updatedChicken);
  assert.equal(line.kcal, 280);
  assert.equal(line.prot, 57);

  // Even if stale/wrong top-level kcal/prot were stored in edit, resolveEffectiveMealOption
  // ALWAYS derives exact macros from `edit.ingredients` (never stale/base values!)
  const baseMeal = WEEKLY_MENU[0].meals[1].options[0];
  const resolved = resolveEffectiveMealOption(baseMeal, {
    name: baseMeal.name,
    kcal: 9999, // deliberately wrong cached value
    prot: 999, // deliberately wrong cached value
    items: 'stale',
    prep: '',
    removedItems: [],
    addedItems: [],
    ingredients: [updatedChicken, ing2, ing3],
  });
  assert.equal(resolved.option.kcal, 280 + 288 + 88);
  assert.equal(resolved.option.prot, Math.round(57 + 5.6));
  assert.equal(resolved.option.carbs, Math.round(63.2));
  assert.equal(resolved.option.fat, Math.round(4.5 + 0.6 + 10));
});

test('date-scoped edits isolate changes to a single calendar date without mutating other weeks', () => {
  const refDate = new Date(2026, 11, 8); // Tue Dec 8, 2026
  const thisTue = getIsoDateForNutritionDay('mar', 0, refDate);
  const nextTue = getIsoDateForNutritionDay('mar', 1, refDate);
  assert.equal(thisTue, '2026-12-08');
  assert.equal(nextTue, '2026-12-15');

  const keyThisTue = getDateMealEditKey(thisTue, 'comida', 0);
  const salmon = FOOD_CATALOG.find((f) => f.id === 'salmon_fresco')!;
  const mealEdits = {
    [keyThisTue]: {
      name: 'Salmón fresco',
      kcal: 412,
      prot: 41,
      carbs: 0,
      fat: 27,
      items: '200 g Salmón fresco (crudo).',
      prep: '',
      removedItems: [],
      addedItems: [],
      dateIso: thisTue,
      ingredients: [createStructuredIngredientFromCatalog(salmon, { qty: 200, unit: 'g', id: 's1' })],
    },
  };

  // Current Tuesday resolves the edit
  const hitToday = resolveMealEditForDate(mealEdits, 'mar', 'comida', 0, thisTue, true);
  assert.ok(hitToday);
  assert.equal(hitToday?.kcal, 412);

  // Next Tuesday does NOT get today's edit!
  const hitNextWeek = resolveMealEditForDate(mealEdits, 'mar', 'comida', 0, nextTue, false);
  assert.equal(hitNextWeek, undefined);
});

test('parseBaseOptionToStructuredIngredients and savedMeals sanitizer work cleanly', () => {
  const baseDinner = WEEKLY_MENU[2].meals[3].options[0]; // Salmón + pisto + ensalada canónigos con huevo
  const parsed = parseBaseOptionToStructuredIngredients(baseDinner);
  assert.ok(parsed.length >= 4);
  assert.ok(parsed.some((i) => i.foodId === 'salmon_fresco' && i.qty === 200));
  assert.ok(parsed.some((i) => i.foodId === 'pisto_congelado' && i.qty === 200));
  assert.ok(parsed.some((i) => i.foodId === 'huevo_entero'));

  const reopened = buildStructuredIngredientsForEditor(baseDinner);
  assert.equal(reopened.length, parsed.length);

  const savedList = sanitizeSavedMealsList([
    {
      id: 'sm_1',
      name: 'Mi bol proteico',
      ingredients: parsed,
      kcal: 1, // wrong cached value should be recomputed!
      prot: 1,
      carbs: 1,
      fat: 1,
      createdAt: '2026-12-08',
    },
  ]);
  assert.equal(savedList.length, 1);
  assert.ok(savedList[0].kcal > 500);
  assert.ok(savedList[0].prot > 45);
});

