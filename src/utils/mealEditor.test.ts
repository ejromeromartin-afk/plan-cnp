import test from 'node:test';
import assert from 'node:assert/strict';
import { WEEKLY_MENU } from '../data/nutritionData';
import {
  buildEditableIngredients,
  estimateIngredientMacros,
  generateTitleFromIngredients,
  getMealEditKey,
  isMealOptionModified,
  joinMealItems,
  recomputeMealFromIngredients,
  resolveEffectiveMealOption,
  restoreMealOptionInMenu,
  sanitizeMealEditsMap,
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
