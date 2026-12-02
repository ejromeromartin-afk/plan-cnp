import type {
  ImproviseIngredient,
  InventoryCategory,
  NutritionDayPlan,
  SupplementItem,
} from "../types/nutrition";

export const DAILY_KCAL_GOAL = 2150;
export const DAILY_PROT_GOAL = 150;

export const WEEKLY_MENU: NutritionDayPlan[] = [
  {
    "id": "lun",
    "letter": "L",
    "short": "Lun",
    "label": "Lunes",
    "workout": "Carrera en el Turia",
    "workoutIcon": "🏃",
    "tagClass": "tag-run",
    "alert": "🥩 Hoy toca aprovechar el lomo de cerdo descongelado (mitad de bandeja) y la carne picada. Esta noche baja 1 hamburguesa del congelador para el martes.",
    "meals": [
      {
        "key": "desayuno",
        "title": "Desayuno",
        "icon": "☕",
        "options": [
          {
            "name": "Tostada integral + aguacate + huevo + queso Burgos",
            "kcal": 530,
            "prot": 28,
            "items": "Café con leche y poca panela + 1 rebanada pan integral casero (50 g) + ½ aguacate + 2 cubitos queso de Burgos + 1 huevo duro + 1 kiwi.",
            "prep": "Tuesta el pan y monta encima aguacate, queso de Burgos y huevo con sal y pimienta."
          },
          {
            "name": "Tostada pollo 95% + huevo plancha + aguacate",
            "kcal": 535,
            "prot": 31,
            "items": "Café con leche y poca panela + 1 rebanada pan integral casero (50 g) + 50 g pechuga pollo 95% + 1 huevo a la plancha + ½ aguacate.",
            "prep": "Extra de proteína matinal en 3 minutos."
          },
          {
            "name": "Panes sésamo + 2 huevos revueltos + kiwi",
            "kcal": 520,
            "prot": 27,
            "items": "Café con leche y poca panela + 2 panes crujientes con sésamo + revuelto de 2 huevos con 1 cubito queso de Burgos + ½ aguacate + 1 kiwi.",
            "prep": "Revuelto rápido en sartén antiadherente."
          }
        ]
      },
      {
        "key": "comida",
        "title": "Comida",
        "icon": "🥩",
        "options": [
          {
            "name": "Lomo de cerdo + boniato micro + pisto",
            "kcal": 680,
            "prot": 56,
            "items": "260 g lomo de cerdo a la plancha + 250 g boniato al microondas + 180 g pisto congelado salteado.",
            "prep": "Lomo vuelta y vuelta a fuego fuerte (2 min/lado); boniato pinchado 7 min al micro."
          },
          {
            "name": "Pechuga de pollo + boniato + espinacas",
            "kcal": 660,
            "prot": 57,
            "items": "240 g pechuga de pollo a la plancha + 250 g boniato al microondas + 100 g espinacas salteadas con limón + 1 cdta AOVE.",
            "prep": "Saltea las espinacas en la misma sartén del pollo."
          },
          {
            "name": "Contramuslos + boniato + canónigos y tomate",
            "kcal": 685,
            "prot": 53,
            "items": "250 g contramuslo de pollo (Air Fryer/plancha) + 220 g boniato al microondas + 50 g canónigos y 1 tomate con limón.",
            "prep": "Air Fryer 14 min a 200 °C mientras se cocina el boniato."
          }
        ]
      },
      {
        "key": "merienda",
        "title": "Merienda",
        "icon": "🥣",
        "options": [
          {
            "name": "Yogur + crema cacahuete + uvas + queso Burgos",
            "kcal": 270,
            "prot": 16,
            "items": "1 yogur natural + 12 g crema de cacahuete + 130 g uvas sin pepitas + 1 cubito queso de Burgos.",
            "prep": "Combustible limpio antes o después de rodar en el Turia."
          },
          {
            "name": "Yogur + pera + nueces + queso Burgos",
            "kcal": 275,
            "prot": 16,
            "items": "1 yogur natural + 1 pera (180 g) + 12 g nueces + 1 cubito queso de Burgos.",
            "prep": "Sin cocinado, listo en 1 minuto."
          },
          {
            "name": "Panes sésamo + pollo 95% + kiwi",
            "kcal": 265,
            "prot": 18,
            "items": "2 panes crujientes con sésamo + 50 g pechuga pollo 95% + 1 kiwi + 1 yogur natural.",
            "prep": "Alternativa salada alta en proteína."
          }
        ]
      },
      {
        "key": "cena",
        "title": "Cena",
        "icon": "🍳",
        "options": [
          {
            "name": "Carne picada + pisto + huevo plancha + zanahoria",
            "kcal": 670,
            "prot": 54,
            "items": "220 g carne picada vacuno + 200 g pisto congelado + 1 huevo a la plancha + 100 g zanahoria en bastones.",
            "prep": "Dora la carne a fuego fuerte, añade el pisto tapado 8 min y corona con el huevo."
          },
          {
            "name": "Tortilla 3 huevos + pollo ahumado 93% + mozzarella",
            "kcal": 655,
            "prot": 55,
            "items": "Tortilla de 3 huevos con 75 g pechuga ahumada 93% + 70 g mozzarella + 1 tomate y 50 g canónigos con limón.",
            "prep": "Cena ultrarrápida en 5 minutos."
          },
          {
            "name": "Pechuga de pollo + pisto + mozzarella fundida",
            "kcal": 660,
            "prot": 58,
            "items": "220 g pechuga de pollo a la plancha + 200 g pisto congelado + 70 g mozzarella + 100 g zanahoria.",
            "prep": "Funde la mozzarella sobre el pisto caliente al apagar el fuego."
          }
        ]
      }
    ]
  },
  {
    "id": "mar",
    "letter": "M",
    "short": "Mar",
    "label": "Martes",
    "workout": "Fuerza en el Gym",
    "workoutIcon": "🏋️",
    "tagClass": "tag-gym",
    "alert": "🏋️ Día de fuerza y dominadas: buena carga de boniato al mediodía y cena contundente con la hamburguesa de vaca madurada.",
    "meals": [
      {
        "key": "desayuno",
        "title": "Desayuno",
        "icon": "🍳",
        "options": [
          {
            "name": "Tostada integral + aguacate + 2 huevos + queso",
            "kcal": 540,
            "prot": 29,
            "items": "Café con leche y poca panela + 1 rebanada pan integral casero (50 g) + ½ aguacate + 2 huevos revueltos + 1 cubito queso de Burgos.",
            "prep": "Revuelto jugoso en 3 min sobre la tostada con aguacate."
          },
          {
            "name": "Panes sésamo + pollo ahumado 93% + 2 huevos",
            "kcal": 530,
            "prot": 33,
            "items": "Café con leche y poca panela + 2 panes crujientes con sésamo + 50 g pechuga ahumada 93% + 2 huevos a la plancha + 1 kiwi.",
            "prep": "Desayuno muy proteico para día de gimnasio."
          },
          {
            "name": "Tostada integral + queso Burgos + aguacate + pera",
            "kcal": 525,
            "prot": 26,
            "items": "Café con leche y poca panela + 1 rebanada pan integral casero + 2 cubitos queso Burgos + ½ aguacate + 1 huevo duro + 1 pera.",
            "prep": "Montaje directo sin encender fuego."
          }
        ]
      },
      {
        "key": "comida",
        "title": "Comida",
        "icon": "🥩",
        "options": [
          {
            "name": "Lomo de cerdo + boniato + mazorca + tomate",
            "kcal": 690,
            "prot": 56,
            "items": "270 g lomo de cerdo a la plancha + 200 g boniato al microondas + ½ mazorca natural + 1 tomate con sal y limón.",
            "prep": "Buena energía pre-entreno para tirar fuerte en el gym."
          },
          {
            "name": "Contramuslo de pollo + boniato + zanahoria",
            "kcal": 685,
            "prot": 54,
            "items": "260 g contramuslo de pollo (Air Fryer/plancha) + 230 g boniato al microondas + 100 g zanahoria.",
            "prep": "Air Fryer 14 min a 200 °C y boniato 7 min al micro."
          },
          {
            "name": "Pechuga de pollo + boniato + pisto",
            "kcal": 675,
            "prot": 57,
            "items": "240 g pechuga de pollo a la plancha + 250 g boniato al microondas + 180 g pisto congelado.",
            "prep": "Plancha rápida y pisto en sartén tapada."
          }
        ]
      },
      {
        "key": "merienda",
        "title": "Merienda (post-gym)",
        "icon": "💪",
        "options": [
          {
            "name": "Yogur + cacahuete + pera + pollo 95%",
            "kcal": 280,
            "prot": 20,
            "items": "1 yogur natural + 10 g crema de cacahuete + 1 pera + 50 g pechuga pollo 95%.",
            "prep": "Recuperación muscular rápida tras las pesas."
          },
          {
            "name": "Yogur + uvas + queso Burgos + cacahuete",
            "kcal": 285,
            "prot": 18,
            "items": "1 yogur natural + 140 g uvas sin pepitas + 2 cubitos queso de Burgos + 10 g crema de cacahuete.",
            "prep": "Hidratos rápidos y proteína láctea."
          },
          {
            "name": "Panes sésamo + pollo ahumado 93% + yogur",
            "kcal": 275,
            "prot": 22,
            "items": "2 panes crujientes con sésamo + 50 g pechuga ahumada 93% + 1 yogur natural + 1 kiwi.",
            "prep": "Listo en 1 minuto al llegar del gym."
          }
        ]
      },
      {
        "key": "cena",
        "title": "Cena",
        "icon": "🍔",
        "options": [
          {
            "name": "Burger vaca madurada + 2 huevos + ensalada mozzarella",
            "kcal": 650,
            "prot": 52,
            "items": "1 hamburguesa vaca madurada Mercadona (180 g) + 2 huevos a la plancha + 1 tomate, zanahoria y 50 g mozzarella.",
            "prep": "Plancha bien caliente 3 min/lado para la burger y 2 huevos."
          },
          {
            "name": "Carne picada + pisto + mozzarella fundida",
            "kcal": 655,
            "prot": 54,
            "items": "220 g carne picada vacuno + 200 g pisto congelado + 60 g mozzarella fundida encima.",
            "prep": "Todo en una sola sartén en 10 minutos."
          },
          {
            "name": "Salmón + pisto + huevo duro + canónigos",
            "kcal": 660,
            "prot": 51,
            "items": "200 g salmón fresco + 180 g pisto congelado + 1 huevo duro + 50 g canónigos con limón.",
            "prep": "Salmón 10 min en Air Fryer sin añadir aceite."
          }
        ]
      }
    ]
  },
  {
    "id": "mie",
    "letter": "X",
    "short": "Mié",
    "label": "Miércoles",
    "workout": "Carrera en el Turia",
    "workoutIcon": "🏃",
    "tagClass": "tag-run",
    "alert": "⚠️ Prioridad nevera: congela 1 bandeja de pechuga (570 g), 1 de contramuslo (550 g) y 500 g de carne picada. Consume hoy 200 g de salmón fresco.",
    "meals": [
      {
        "key": "desayuno",
        "title": "Desayuno",
        "icon": "☕",
        "options": [
          {
            "name": "Tostada integral completa + aguacate + huevo + kiwi",
            "kcal": 530,
            "prot": 27,
            "items": "Café con leche y poca panela + 1 rebanada pan integral casero (50 g) + ½ aguacate + 2 cubitos queso de Burgos + 1 huevo duro + 1 kiwi.",
            "prep": "Tuesta el pan y monta aguacate, queso y huevo con sal y pimienta."
          },
          {
            "name": "Panes sésamo + pollo 95% + huevo + aguacate",
            "kcal": 520,
            "prot": 30,
            "items": "Café con leche y poca panela + 2 panes crujientes sésamo + 50 g pechuga pollo 95% + 1 huevo + ½ aguacate + 1 kiwi.",
            "prep": "Montaje directo en 2 minutos."
          },
          {
            "name": "Revuelto 2 huevos con espinacas + pan integral",
            "kcal": 535,
            "prot": 29,
            "items": "Café con leche y poca panela + 2 huevos revueltos con 75 g espinacas + 1 rebanada pan integral casero + ½ aguacate + 1 cubito queso Burgos.",
            "prep": "Saltea las espinacas 1 min y cuaja los huevos."
          }
        ]
      },
      {
        "key": "comida",
        "title": "Comida",
        "icon": "🍗",
        "options": [
          {
            "name": "Pechuga de pollo + boniato micro + espinacas",
            "kcal": 650,
            "prot": 56,
            "items": "230 g pechuga de pollo a la plancha + 250 g boniato al microondas + 100 g espinacas salteadas con limón + 1 cdta AOVE.",
            "prep": "Pincha el boniato 7 min al micro; haz la pechuga y saltea las espinacas en la misma sartén."
          },
          {
            "name": "Contramuslo + boniato + canónigos y tomate",
            "kcal": 665,
            "prot": 53,
            "items": "240 g contramuslo de pollo (plancha/Air Fryer) + 220 g boniato al microondas + 50 g canónigos y 1 tomate con limón.",
            "prep": "Air Fryer 13-14 min a 200 °C mientras se hace el boniato."
          },
          {
            "name": "Carne picada + boniato + pisto",
            "kcal": 660,
            "prot": 54,
            "items": "220 g carne picada vacuno salteada + 200 g boniato al microondas + 180 g pisto congelado.",
            "prep": "Dora la carne y añade el pisto tapado 8 min."
          }
        ]
      },
      {
        "key": "merienda",
        "title": "Merienda",
        "icon": "🥣",
        "options": [
          {
            "name": "Yogur + crema de cacahuete + pera + queso Burgos",
            "kcal": 280,
            "prot": 16,
            "items": "1 yogur natural + 12 g crema de cacahuete + 1 pera + 1 cubito queso de Burgos.",
            "prep": "Mezcla la crema de cacahuete en el yogur y acompaña con la pera."
          },
          {
            "name": "Yogur + uvas + 2 cubitos queso de Burgos",
            "kcal": 265,
            "prot": 18,
            "items": "1 yogur natural + 150 g uvas sin pepitas + 2 cubitos queso de Burgos + 8 g nueces.",
            "prep": "Directo de la nevera, ideal pre-carrera."
          },
          {
            "name": "Yogur + pollo 95% + kiwi + nueces",
            "kcal": 275,
            "prot": 19,
            "items": "1 yogur natural + 50 g pechuga pollo 95% + 1 kiwi + 12 g nueces.",
            "prep": "Equilibrada y saciante sin cocinar."
          }
        ]
      },
      {
        "key": "cena",
        "title": "Cena",
        "icon": "🐟",
        "options": [
          {
            "name": "Salmón + pisto + ensalada canónigos con huevo",
            "kcal": 690,
            "prot": 53,
            "items": "200 g salmón fresco (plancha/Air Fryer sin aceite extra) + 200 g pisto congelado + 50 g canónigos, 1 tomate y 1 huevo duro.",
            "prep": "Pisto directo congelado a sartén tapada (8 min); salmón 10 min en Air Fryer a 190 °C."
          },
          {
            "name": "Salmón + espinacas + tomate y mozzarella",
            "kcal": 685,
            "prot": 54,
            "items": "200 g salmón fresco + 100 g espinacas salteadas con limón + 1 tomate en rodajas con 60 g mozzarella.",
            "prep": "Salmón a la plancha o Air Fryer con guarnición fresca."
          },
          {
            "name": "Pechuga de pollo + pisto + 2 huevos plancha",
            "kcal": 675,
            "prot": 58,
            "items": "200 g pechuga de pollo a la plancha + 200 g pisto congelado + 2 huevos a la plancha.",
            "prep": "Opción alternativa si prefieres guardar el salmón para mañana."
          }
        ]
      }
    ]
  },
  {
    "id": "jue",
    "letter": "J",
    "short": "Jue",
    "label": "Jueves",
    "workout": "Fuerza en el Gym",
    "workoutIcon": "🏋️",
    "tagClass": "tag-gym",
    "alert": "🐟 Hoy terminamos los últimos 200 g de salmón fresco (dentro de las 48 h). Buena carga proteica para rendir en pesas y dominadas.",
    "meals": [
      {
        "key": "desayuno",
        "title": "Desayuno",
        "icon": "🍳",
        "options": [
          {
            "name": "Revuelto 2 huevos con espinacas + pan integral",
            "kcal": 540,
            "prot": 30,
            "items": "Café con leche y poca panela + revuelto de 2 huevos con 75 g espinacas + 1 rebanada pan integral casero + ½ aguacate + 1 cubito queso Burgos.",
            "prep": "Saltea espinacas 1 min, añade los 2 huevos batidos y remueve."
          },
          {
            "name": "Tostada pollo ahumado 93% + aguacate + huevo duro",
            "kcal": 535,
            "prot": 32,
            "items": "Café con leche y poca panela + 1 rebanada pan integral casero + 75 g pechuga ahumada 93% + ½ aguacate + 1 huevo duro.",
            "prep": "Montaje rápido en frío sobre pan tostado."
          },
          {
            "name": "Panes sésamo + 2 huevos + queso Burgos + kiwi",
            "kcal": 525,
            "prot": 28,
            "items": "Café con leche y poca panela + 2 panes crujientes sésamo + 2 huevos plancha + 2 cubitos queso Burgos + ½ aguacate + 1 kiwi.",
            "prep": "Alternativa crujiente en 4 minutos."
          }
        ]
      },
      {
        "key": "comida",
        "title": "Comida",
        "icon": "🥩",
        "options": [
          {
            "name": "Carne picada con pisto + boniato micro",
            "kcal": 660,
            "prot": 54,
            "items": "220 g carne picada vacuno salteada con 250 g pisto congelado + 200 g boniato al microondas.",
            "prep": "Dora la carne a fuego fuerte, añade pisto congelado y tapa 8 min."
          },
          {
            "name": "Pechuga de pollo + boniato + tomate y zanahoria",
            "kcal": 650,
            "prot": 57,
            "items": "240 g pechuga de pollo a la plancha + 250 g boniato al microondas + 1 tomate y 100 g zanahoria con limón.",
            "prep": "Plancha rápida y boniato 7 min al micro."
          },
          {
            "name": "Contramuslos + boniato + mazorca",
            "kcal": 675,
            "prot": 53,
            "items": "240 g contramuslo de pollo + 180 g boniato al microondas + ½ mazorca natural.",
            "prep": "Buena gasolina pre-entreno de fuerza."
          }
        ]
      },
      {
        "key": "merienda",
        "title": "Merienda (post-gym)",
        "icon": "💪",
        "options": [
          {
            "name": "Yogur + cacahuete + uvas + pollo 95%",
            "kcal": 290,
            "prot": 21,
            "items": "1 yogur natural + 10 g crema de cacahuete + 130 g uvas sin pepitas + 50 g pechuga pollo 95%.",
            "prep": "Post-entreno con hidrato rápido y proteína limpia."
          },
          {
            "name": "Panes sésamo + pollo 95% + yogur y pera",
            "kcal": 295,
            "prot": 22,
            "items": "2 panes crujientes sésamo + 50 g pechuga pollo 95% + 1 yogur natural + 1 pera.",
            "prep": "Listo en 1 minuto."
          },
          {
            "name": "Yogur + 2 cubitos queso Burgos + pera + nueces",
            "kcal": 280,
            "prot": 19,
            "items": "1 yogur natural + 2 cubitos queso de Burgos + 1 pera + 10 g nueces.",
            "prep": "Opción 100% dulce sin fiambre."
          }
        ]
      },
      {
        "key": "cena",
        "title": "Cena",
        "icon": "🐟",
        "options": [
          {
            "name": "Salmón + boniato + tomate con mozzarella",
            "kcal": 660,
            "prot": 52,
            "items": "200 g salmón fresco (Air Fryer/plancha) + 150 g boniato al microondas + 1 tomate en rodajas con 50 g mozzarella y limón.",
            "prep": "Salmón 10 min en Air Fryer sin aceite; acompaña con tomate y mozzarella."
          },
          {
            "name": "Salmón + pisto + canónigos y queso Burgos",
            "kcal": 650,
            "prot": 51,
            "items": "200 g salmón fresco + 180 g pisto congelado salteado + 50 g canónigos + 1 cubito queso Burgos.",
            "prep": "Más ligera en hidratos si llegas con menos hambre."
          },
          {
            "name": "Pechuga pollo + ensalada mozzarella + huevo duro",
            "kcal": 645,
            "prot": 58,
            "items": "220 g pechuga de pollo a la plancha + 50 g canónigos, 1 tomate, 60 g mozzarella y 1 huevo duro + 1 cdta AOVE.",
            "prep": "Si ya terminaste el salmón el miércoles."
          }
        ]
      }
    ]
  },
  {
    "id": "vie",
    "letter": "V",
    "short": "Vie",
    "label": "Viernes",
    "workout": "Carrera en el Turia",
    "workoutIcon": "🏃",
    "tagClass": "tag-run",
    "alert": "🍗 Hoy estrenamos los contramuslos frescos. Antes de dormir baja 1 hamburguesa de vaca madurada del congelador para el sábado.",
    "meals": [
      {
        "key": "desayuno",
        "title": "Desayuno",
        "icon": "☕",
        "options": [
          {
            "name": "Tostada pollo ahumado 93% + aguacate + queso + kiwi",
            "kcal": 520,
            "prot": 28,
            "items": "Café con leche y poca panela + 1 rebanada pan integral casero + 50 g pechuga ahumada 93% + 2 cubitos queso Burgos + ½ aguacate + 1 kiwi.",
            "prep": "Tuesta el pan y monta todo en 2 minutos."
          },
          {
            "name": "Revuelto 2 huevos + pan integral + aguacate + kiwi",
            "kcal": 525,
            "prot": 26,
            "items": "Café con leche y poca panela + revuelto de 2 huevos + 1 rebanada pan integral casero + ½ aguacate + 1 kiwi.",
            "prep": "Sartén antiadherente a fuego medio, listo en 3 min."
          },
          {
            "name": "Panes sésamo + pollo 95% + huevo duro + pera",
            "kcal": 510,
            "prot": 29,
            "items": "Café con leche y poca panela + 2 panes crujientes sésamo + 50 g pechuga 95% + 1 huevo duro + ½ aguacate + 1 pera.",
            "prep": "Rápido y sin encender fogones."
          }
        ]
      },
      {
        "key": "comida",
        "title": "Comida",
        "icon": "🍗",
        "options": [
          {
            "name": "Contramuslos + boniato micro + zanahoria",
            "kcal": 670,
            "prot": 54,
            "items": "250 g contramuslo de pollo (Air Fryer/plancha) + 250 g boniato al microondas + 100 g zanahoria en bastones con limón.",
            "prep": "Air Fryer 14 min a 200 °C con especias; boniato 7 min al micro."
          },
          {
            "name": "Carne picada + boniato + pisto",
            "kcal": 680,
            "prot": 55,
            "items": "230 g carne picada vacuno salteada + 200 g boniato al microondas + 180 g pisto congelado.",
            "prep": "Ideal para terminar la carne picada fresca."
          },
          {
            "name": "Pechuga de pollo + boniato + mazorca",
            "kcal": 660,
            "prot": 56,
            "items": "230 g pechuga de pollo a la plancha + 200 g boniato al microondas + ½ mazorca natural + 1 tomate.",
            "prep": "Marca el pollo y la media mazorca a la plancha."
          }
        ]
      },
      {
        "key": "merienda",
        "title": "Merienda",
        "icon": "🥜",
        "options": [
          {
            "name": "Yogur + nueces + pera + queso de Burgos",
            "kcal": 280,
            "prot": 16,
            "items": "1 yogur natural + 14 g nueces + 1 pera + 1 cubito queso de Burgos.",
            "prep": "Trocea las nueces sobre el yogur."
          },
          {
            "name": "Yogur + crema cacahuete + uvas + queso Burgos",
            "kcal": 275,
            "prot": 16,
            "items": "1 yogur natural + 12 g crema de cacahuete + 130 g uvas sin pepitas + 1 cubito queso de Burgos.",
            "prep": "Mezcla directa."
          },
          {
            "name": "Yogur + pollo ahumado 93% + kiwi + panes sésamo",
            "kcal": 270,
            "prot": 20,
            "items": "1 yogur natural + 50 g pechuga ahumada 93% + 1 kiwi + 1 pan crujiente con sésamo.",
            "prep": "Extra de proteína antes o después del Turia."
          }
        ]
      },
      {
        "key": "cena",
        "title": "Cena",
        "icon": "🥗",
        "options": [
          {
            "name": "Pechuga + ensalada completa + ½ mazorca",
            "kcal": 680,
            "prot": 56,
            "items": "220 g pechuga de pollo a la plancha + 50 g canónigos, 1 tomate, 60 g mozzarella y 1 huevo duro + ½ mazorca natural a la plancha.",
            "prep": "Marca la pechuga y la media mazorca a la plancha a la vez."
          },
          {
            "name": "Pechuga + pisto + panes sésamo + huevo",
            "kcal": 670,
            "prot": 58,
            "items": "220 g pechuga de pollo a la plancha + 200 g pisto congelado + 1 huevo plancha + 2 panes crujientes sésamo.",
            "prep": "Plancha y sartén tapada para el pisto."
          },
          {
            "name": "Contramuslos + espinacas + tomate mozzarella",
            "kcal": 675,
            "prot": 54,
            "items": "240 g contramuslo de pollo + 100 g espinacas salteadas + 1 tomate con 60 g mozzarella.",
            "prep": "Air Fryer 14 min y ensalada rápida."
          }
        ]
      }
    ]
  },
  {
    "id": "sab",
    "letter": "S",
    "short": "Sáb",
    "label": "Sábado",
    "workout": "Piscina y Sauna",
    "workoutIcon": "🏊",
    "tagClass": "tag-pool",
    "alert": "🍔 Comida de sábado disfrutona y cuadrada: hamburguesa de vaca madurada Mercadona dentro de tus 2.150 kcal.",
    "meals": [
      {
        "key": "desayuno",
        "title": "Desayuno",
        "icon": "🍳",
        "options": [
          {
            "name": "2 huevos plancha + pan integral + aguacate + kiwi",
            "kcal": 510,
            "prot": 26,
            "items": "Café con leche y poca panela + 1 rebanada pan integral casero + ½ aguacate + 2 huevos a la plancha + 1 kiwi.",
            "prep": "Huevos a la plancha en sartén tapada 3 min."
          },
          {
            "name": "Panes sésamo + 2 huevos + queso Burgos + pera",
            "kcal": 505,
            "prot": 28,
            "items": "Café con leche y poca panela + 2 panes crujientes sésamo + 2 cubitos queso Burgos + 2 huevos + 1 pera.",
            "prep": "Rápido y saciante antes de la piscina."
          },
          {
            "name": "Tostada pollo ahumado 93% + huevo + aguacate",
            "kcal": 515,
            "prot": 30,
            "items": "Café con leche y poca panela + 1 rebanada pan integral casero + 50 g pechuga ahumada 93% + 1 huevo duro + ½ aguacate.",
            "prep": "Montaje directo en 2 minutos."
          }
        ]
      },
      {
        "key": "comida",
        "title": "Comida",
        "icon": "🍔",
        "options": [
          {
            "name": "Burger vaca madurada + mazorca + boniato",
            "kcal": 720,
            "prot": 50,
            "items": "1 hamburguesa vaca madurada Mercadona (180 g) + 1 mazorca natural + 200 g boniato al microondas + 50 g canónigos y 1 tomate.",
            "prep": "Plancha fuerte 3 min/lado; mazorca al micro 3 min o marcada en sartén."
          },
          {
            "name": "Contramuslo + boniato + tomate mozzarella",
            "kcal": 700,
            "prot": 55,
            "items": "250 g contramuslo de pollo + 220 g boniato al microondas + 1 tomate con 50 g mozzarella y canónigos.",
            "prep": "Air Fryer 14 min y boniato al micro."
          },
          {
            "name": "Lomo de cerdo + boniato + pisto",
            "kcal": 695,
            "prot": 56,
            "items": "260 g lomo de cerdo a la plancha + 250 g boniato al microondas + 180 g pisto congelado.",
            "prep": "Plancha rápida y pisto salteado."
          }
        ]
      },
      {
        "key": "merienda",
        "title": "Merienda",
        "icon": "🍇",
        "options": [
          {
            "name": "Yogur + uvas + 2 cubitos queso de Burgos",
            "kcal": 260,
            "prot": 18,
            "items": "1 yogur natural + 140 g uvas sin pepitas + 2 cubitos queso de Burgos + 8 g nueces.",
            "prep": "Fresco y ligero tras la piscina y sauna."
          },
          {
            "name": "Yogur + pera + crema cacahuete + queso Burgos",
            "kcal": 270,
            "prot": 16,
            "items": "1 yogur natural + 1 pera + 10 g crema de cacahuete + 1 cubito queso de Burgos.",
            "prep": "Sin preparación."
          },
          {
            "name": "Panes sésamo + pollo 95% + uvas",
            "kcal": 265,
            "prot": 19,
            "items": "2 panes crujientes sésamo + 50 g pechuga pollo 95% + 120 g uvas sin pepitas.",
            "prep": "Picoteo controlado de sábado tarde."
          }
        ]
      },
      {
        "key": "cena",
        "title": "Cena",
        "icon": "🍳",
        "options": [
          {
            "name": "Pechuga de pollo + pisto + huevo plancha",
            "kcal": 660,
            "prot": 58,
            "items": "230 g pechuga de pollo a la plancha + 200 g pisto congelado + 1 huevo a la plancha encima + 50 g canónigos.",
            "prep": "Saltea el pisto y pon el huevo coronando el plato."
          },
          {
            "name": "Carne picada + pisto + huevo + canónigos",
            "kcal": 665,
            "prot": 55,
            "items": "220 g carne picada vacuno + 200 g pisto congelado + 1 huevo plancha + 50 g canónigos.",
            "prep": "Todo en una sartén en 10 minutos."
          },
          {
            "name": "Tortilla 3 huevos con espinacas + pollo ahumado 93%",
            "kcal": 645,
            "prot": 54,
            "items": "Tortilla de 3 huevos con 75 g espinacas y 75 g pechuga ahumada 93% + 60 g mozzarella + 1 tomate.",
            "prep": "Cena rápida alta en proteína."
          }
        ]
      }
    ]
  },
  {
    "id": "dom",
    "letter": "D",
    "short": "Dom",
    "label": "Domingo",
    "workout": "Descanso",
    "workoutIcon": "🛌",
    "tagClass": "tag-rest",
    "alert": "❄️ Antes de acostarte: baja del congelador el lomo de cerdo (560 g) y una bolsa de carne picada a la nevera para tenerlos listos el lunes.",
    "meals": [
      {
        "key": "desayuno",
        "title": "Desayuno",
        "icon": "☕",
        "options": [
          {
            "name": "Tostada pollo 95% + queso Burgos + huevo + pera",
            "kcal": 510,
            "prot": 30,
            "items": "Café con leche y poca panela + 1 rebanada pan integral casero + 50 g pechuga 95% + 2 cubitos queso Burgos + 1 huevo duro + 1 pera.",
            "prep": "Desayuno limpio para día de descanso."
          },
          {
            "name": "Revuelto 2 huevos + panes sésamo + aguacate + kiwi",
            "kcal": 515,
            "prot": 26,
            "items": "Café con leche y poca panela + 2 huevos revueltos + 2 panes crujientes sésamo + ½ aguacate + 1 kiwi.",
            "prep": "Listo en 3 minutos."
          },
          {
            "name": "Tostada integral + aguacate + 2 huevos plancha",
            "kcal": 520,
            "prot": 27,
            "items": "Café con leche y poca panela + 1 rebanada pan integral casero + ½ aguacate + 2 huevos a la plancha + 1 kiwi.",
            "prep": "Clásico de domingo sin complicaciones."
          }
        ]
      },
      {
        "key": "comida",
        "title": "Comida",
        "icon": "🍗",
        "options": [
          {
            "name": "Contramuslos + boniato + espinacas y tomate",
            "kcal": 690,
            "prot": 54,
            "items": "250 g contramuslo de pollo (horno/Air Fryer) + 200 g boniato al microondas + 100 g espinacas salteadas + 1 tomate.",
            "prep": "Air Fryer 14 min a 200 °C; espinacas 2 min en sartén con limón."
          },
          {
            "name": "Pechuga de pollo + boniato + pisto",
            "kcal": 675,
            "prot": 57,
            "items": "240 g pechuga de pollo a la plancha + 250 g boniato al microondas + 180 g pisto congelado.",
            "prep": "Plancha y microondas."
          },
          {
            "name": "Carne picada + boniato + zanahoria y tomate",
            "kcal": 685,
            "prot": 54,
            "items": "230 g carne picada vacuno salteada con especias + 220 g boniato al microondas + 1 tomate y 100 g zanahoria.",
            "prep": "Sartén rápida y boniato al micro."
          }
        ]
      },
      {
        "key": "merienda",
        "title": "Merienda",
        "icon": "🥜",
        "options": [
          {
            "name": "Yogur + cacahuete + nueces + queso de Burgos",
            "kcal": 280,
            "prot": 16,
            "items": "1 yogur natural + 10 g crema de cacahuete + 12 g nueces + 1 cubito queso de Burgos.",
            "prep": "Baja en hidrato y muy saciante para domingo."
          },
          {
            "name": "Yogur + uvas + 2 cubitos queso de Burgos",
            "kcal": 265,
            "prot": 18,
            "items": "1 yogur natural + 150 g uvas sin pepitas + 2 cubitos queso de Burgos.",
            "prep": "Directo de la nevera."
          },
          {
            "name": "Yogur + pera + crema de cacahuete",
            "kcal": 270,
            "prot": 14,
            "items": "1 yogur natural + 1 pera + 15 g crema de cacahuete.",
            "prep": "Sencilla y rápida."
          }
        ]
      },
      {
        "key": "cena",
        "title": "Cena",
        "icon": "🍳",
        "options": [
          {
            "name": "Tortilla pollo ahumado 93% + ensalada mozzarella",
            "kcal": 660,
            "prot": 53,
            "items": "Tortilla de 2 huevos con 100 g pechuga ahumada 93% + 50 g canónigos, 80 g mozzarella y zanahoria + 2 panes crujientes sésamo.",
            "prep": "Trocea el pollo ahumado dentro de los huevos batidos y cuaja la tortilla."
          },
          {
            "name": "Carne picada + pisto + huevo plancha",
            "kcal": 655,
            "prot": 54,
            "items": "220 g carne picada vacuno + 200 g pisto congelado + 1 huevo a la plancha.",
            "prep": "Una sola sartén en 10 minutos."
          },
          {
            "name": "Pechuga de pollo + espinacas + mozzarella + pan sésamo",
            "kcal": 650,
            "prot": 58,
            "items": "220 g pechuga de pollo a la plancha + 100 g espinacas + 60 g mozzarella + 2 panes crujientes sésamo.",
            "prep": "Cena ligera para cerrar la semana en déficit."
          }
        ]
      }
    ]
  }
];

export const SUPPLEMENTS: SupplementItem[] = [
  {
    "id": "creatina",
    "label": "Creatina",
    "time": "Mañana"
  },
  {
    "id": "omega1",
    "label": "Omega-3 (1ª)",
    "time": "Comida"
  },
  {
    "id": "omega2",
    "label": "Omega-3 (2ª)",
    "time": "Cena"
  },
  {
    "id": "vitd3",
    "label": "Vitamina D3",
    "time": "Con comida"
  },
  {
    "id": "espirulina",
    "label": "Espirulina + B12",
    "time": "Mañana / Comida"
  },
  {
    "id": "magnesio",
    "label": "Magnesio",
    "time": "Noche"
  }
];

export const INVENTORY_CATEGORIES: InventoryCategory[] = [
  {
    "id": "cat_prot_frescas",
    "category": "Proteínas frescas",
    "badge": "Prioridad 48 h",
    "items": [
      {
        "id": "inv_salmon",
        "name": "Salmón fresco",
        "qty": "400 g"
      },
      {
        "id": "inv_huevos",
        "name": "Huevos",
        "qty": "20 uds"
      },
      {
        "id": "inv_contramuslo",
        "name": "Contramuslo de pollo",
        "qty": "2 bandejas × 550 g"
      },
      {
        "id": "inv_pechuga",
        "name": "Pechuga de pollo",
        "qty": "2 bandejas × 570 g"
      },
      {
        "id": "inv_picada",
        "name": "Carne picada de vacuno",
        "qty": "1 kg"
      },
      {
        "id": "inv_pollo95",
        "name": "Pechuga de pollo 95%",
        "qty": "100 g"
      },
      {
        "id": "inv_ahumado93",
        "name": "Pechuga de pollo ahumada 93%",
        "qty": "150 g"
      }
    ]
  },
  {
    "id": "cat_congelador",
    "category": "Congelador",
    "badge": "Sacar noche antes",
    "items": [
      {
        "id": "inv_pisto",
        "name": "Pisto congelado",
        "qty": "2 bolsas × 500 g"
      },
      {
        "id": "inv_lomo",
        "name": "Lomo de cerdo congelado",
        "qty": "560 g"
      },
      {
        "id": "inv_burgers",
        "name": "Hamburguesas vaca madurada Mercadona",
        "qty": "2 × 180 g"
      }
    ]
  },
  {
    "id": "cat_verduras_fruta",
    "category": "Verduras y fruta",
    "badge": "Frescos",
    "items": [
      {
        "id": "inv_espinacas",
        "name": "Espinacas",
        "qty": "275 g"
      },
      {
        "id": "inv_canonigos",
        "name": "Brotes de canónigos",
        "qty": "2 bolsas × 100 g"
      },
      {
        "id": "inv_boniato",
        "name": "Boniato microondas",
        "qty": "4 bolsas × 400 g"
      },
      {
        "id": "inv_peras",
        "name": "Peras",
        "qty": "1 kg"
      },
      {
        "id": "inv_uvas",
        "name": "Uvas sin pepitas",
        "qty": "1 kg"
      },
      {
        "id": "inv_aguacates",
        "name": "Aguacates",
        "qty": "4 uds"
      },
      {
        "id": "inv_kiwis",
        "name": "Kiwis",
        "qty": "4 uds"
      },
      {
        "id": "inv_limones",
        "name": "Limones",
        "qty": "Varios"
      },
      {
        "id": "inv_zanahorias",
        "name": "Zanahorias",
        "qty": "1 kg"
      },
      {
        "id": "inv_mazorcas",
        "name": "Mazorcas naturales",
        "qty": "2 uds"
      },
      {
        "id": "inv_tomates",
        "name": "Tomates",
        "qty": "6 uds"
      }
    ]
  },
  {
    "id": "cat_lacteos",
    "category": "Lácteos",
    "badge": "Nevera",
    "items": [
      {
        "id": "inv_mozzarella",
        "name": "Mozzarella",
        "qty": "4 paquetes × 200 g"
      },
      {
        "id": "inv_yogures",
        "name": "Yogures naturales",
        "qty": "8 uds"
      },
      {
        "id": "inv_burgos",
        "name": "Queso de Burgos (cubitos pequeños)",
        "qty": "10 cubitos"
      }
    ]
  },
  {
    "id": "cat_despensa",
    "category": "Despensa y varios",
    "badge": "Secos",
    "items": [
      {
        "id": "inv_pan_int",
        "name": "Pan integral casero",
        "qty": "1 pieza"
      },
      {
        "id": "inv_pan_sesamo",
        "name": "Pan crujiente con semillas de sésamo",
        "qty": "2 paquetes × 240 g"
      },
      {
        "id": "inv_panela",
        "name": "Panela",
        "qty": "Despensa"
      },
      {
        "id": "inv_nueces",
        "name": "Nueces",
        "qty": "Despensa"
      },
      {
        "id": "inv_cacahuete",
        "name": "Crema de cacahuete",
        "qty": "1 bote"
      }
    ]
  }
];

export const IMPROVISE_CATALOG: ImproviseIngredient[] = [
  {
    "id": "pechuga",
    "label": "Pechuga de pollo (crudo)",
    "unit": "g",
    "step": 20,
    "defaultQty": 220,
    "kcalPerUnit": 1.12,
    "protPerUnit": 0.225
  },
  {
    "id": "contramuslo",
    "label": "Contramuslo de pollo (crudo)",
    "unit": "g",
    "step": 20,
    "defaultQty": 250,
    "kcalPerUnit": 1.45,
    "protPerUnit": 0.195
  },
  {
    "id": "salmon",
    "label": "Salmón fresco (crudo)",
    "unit": "g",
    "step": 20,
    "defaultQty": 200,
    "kcalPerUnit": 2.05,
    "protPerUnit": 0.2
  },
  {
    "id": "picada",
    "label": "Carne picada vacuno",
    "unit": "g",
    "step": 20,
    "defaultQty": 220,
    "kcalPerUnit": 1.65,
    "protPerUnit": 0.205
  },
  {
    "id": "lomo",
    "label": "Lomo de cerdo (crudo)",
    "unit": "g",
    "step": 20,
    "defaultQty": 260,
    "kcalPerUnit": 1.36,
    "protPerUnit": 0.21
  },
  {
    "id": "burger",
    "label": "Hamburguesa vaca madurada (180 g)",
    "unit": "ud",
    "step": 1,
    "defaultQty": 1,
    "kcalPerUnit": 388,
    "protPerUnit": 36
  },
  {
    "id": "huevos",
    "label": "Huevo mediano/L",
    "unit": "ud",
    "step": 1,
    "defaultQty": 2,
    "kcalPerUnit": 82,
    "protPerUnit": 7.2
  },
  {
    "id": "pollo95",
    "label": "Pechuga pollo 95% / ahumada 93%",
    "unit": "g",
    "step": 25,
    "defaultQty": 75,
    "kcalPerUnit": 1.05,
    "protPerUnit": 0.21
  },
  {
    "id": "boniato",
    "label": "Boniato microondas",
    "unit": "g",
    "step": 25,
    "defaultQty": 250,
    "kcalPerUnit": 0.86,
    "protPerUnit": 0.016
  },
  {
    "id": "pan_int",
    "label": "Pan integral casero (1 rebanada ≈ 50 g)",
    "unit": "g",
    "step": 10,
    "defaultQty": 50,
    "kcalPerUnit": 2.5,
    "protPerUnit": 0.09
  },
  {
    "id": "pan_sesamo",
    "label": "Pan crujiente sésamo (1 ud ≈ 15 g)",
    "unit": "ud",
    "step": 1,
    "defaultQty": 2,
    "kcalPerUnit": 62,
    "protPerUnit": 1.8
  },
  {
    "id": "mazorca",
    "label": "Mazorca natural",
    "unit": "ud",
    "step": 0.5,
    "defaultQty": 1,
    "kcalPerUnit": 145,
    "protPerUnit": 5
  },
  {
    "id": "pisto",
    "label": "Pisto congelado",
    "unit": "g",
    "step": 25,
    "defaultQty": 200,
    "kcalPerUnit": 0.55,
    "protPerUnit": 0.015
  },
  {
    "id": "espinacas",
    "label": "Espinacas / Canónigos",
    "unit": "g",
    "step": 25,
    "defaultQty": 100,
    "kcalPerUnit": 0.23,
    "protPerUnit": 0.028
  },
  {
    "id": "tomate_zan",
    "label": "Tomate / Zanahoria",
    "unit": "g",
    "step": 25,
    "defaultQty": 150,
    "kcalPerUnit": 0.28,
    "protPerUnit": 0.01
  },
  {
    "id": "mozzarella",
    "label": "Mozzarella",
    "unit": "g",
    "step": 10,
    "defaultQty": 60,
    "kcalPerUnit": 2.5,
    "protPerUnit": 0.18
  },
  {
    "id": "yogur",
    "label": "Yogur natural (125 g)",
    "unit": "ud",
    "step": 1,
    "defaultQty": 1,
    "kcalPerUnit": 78,
    "protPerUnit": 4.5
  },
  {
    "id": "burgos",
    "label": "Cubito queso de Burgos (~60 g)",
    "unit": "ud",
    "step": 1,
    "defaultQty": 1,
    "kcalPerUnit": 48,
    "protPerUnit": 6.8
  },
  {
    "id": "aguacate",
    "label": "Aguacate (½ ud ≈ 75 g)",
    "unit": "g",
    "step": 15,
    "defaultQty": 75,
    "kcalPerUnit": 1.6,
    "protPerUnit": 0.02
  },
  {
    "id": "cacahuete",
    "label": "Crema de cacahuete",
    "unit": "g",
    "step": 5,
    "defaultQty": 15,
    "kcalPerUnit": 6,
    "protPerUnit": 0.25
  },
  {
    "id": "nueces",
    "label": "Nueces",
    "unit": "g",
    "step": 5,
    "defaultQty": 15,
    "kcalPerUnit": 6.54,
    "protPerUnit": 0.15
  },
  {
    "id": "pera",
    "label": "Pera mediana (~180 g)",
    "unit": "ud",
    "step": 1,
    "defaultQty": 1,
    "kcalPerUnit": 102,
    "protPerUnit": 0.7
  },
  {
    "id": "uvas",
    "label": "Uvas sin pepitas",
    "unit": "g",
    "step": 25,
    "defaultQty": 150,
    "kcalPerUnit": 0.69,
    "protPerUnit": 0.007
  },
  {
    "id": "kiwi",
    "label": "Kiwi mediano",
    "unit": "ud",
    "step": 1,
    "defaultQty": 1,
    "kcalPerUnit": 46,
    "protPerUnit": 0.9
  },
  {
    "id": "panela",
    "label": "Panela (1 cdta ≈ 5 g)",
    "unit": "g",
    "step": 5,
    "defaultQty": 5,
    "kcalPerUnit": 3.8,
    "protPerUnit": 0
  }
];
