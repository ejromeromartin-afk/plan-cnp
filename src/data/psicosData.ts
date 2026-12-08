export type PsicoCategory = 'numerico' | 'verbal' | 'logica' | 'atencion';

export interface PsicoQuestion {
  id: string;
  category: PsicoCategory;
  prompt: string;
  options: [string, string, string, string];
  correct: 0 | 1 | 2 | 3;
  explanation: string;
}

export interface PsicoHistoryRecord {
  id: string;
  date: string;
  label: string;
  category: PsicoCategory | 'omnibus';
  score: number;
  correct: number;
  wrong: number;
  blank: number;
  total: number;
  timeSpentSec: number;
}

export const PSICO_CATEGORY_META: Record<
  PsicoCategory,
  { label: string; short: string; color: string }
> = {
  numerico: { label: 'Series y Cálculo', short: 'Numérico', color: 'text-sky-300' },
  verbal: { label: 'Razonamiento Verbal', short: 'Verbal', color: 'text-emerald-300' },
  logica: { label: 'Lógica y Secuencias', short: 'Lógica', color: 'text-amber-300' },
  atencion: { label: 'Atención y Retención', short: 'Atención', color: 'text-purple-300' },
};

export const PSICO_QUESTION_BANK: PsicoQuestion[] = [
  // NUMÉRICO (8)
  {
    id: 'psi_n1',
    category: 'numerico',
    prompt: '¿Qué número continúa la serie? 4, 9, 19, 39, 79, ...',
    options: ['149', '159', '169', '139'],
    correct: 1,
    explanation: 'Cada término se obtiene multiplicando por 2 y sumando 1 (79 × 2 + 1 = 159).',
  },
  {
    id: 'psi_n2',
    category: 'numerico',
    prompt: 'Completa la serie: 120, 60, 64, 32, 36, 18, ...',
    options: ['9', '20', '22', '14'],
    correct: 2,
    explanation: 'Alterna ÷2 y +4: 120÷2=60, 60+4=64, 64÷2=32, 32+4=36, 36÷2=18, 18+4=22.',
  },
  {
    id: 'psi_n3',
    category: 'numerico',
    prompt: 'Un patrulla recorre 45 km en 30 minutos. ¿Cuántos km recorrerá en 1 hora y 20 minutos al mismo ritmo?',
    options: ['110 km', '120 km', '135 km', '105 km'],
    correct: 1,
    explanation: 'Velocidad = 90 km/h (1,5 km/min). En 80 min: 80 × 1,5 = 120 km.',
  },
  {
    id: 'psi_n4',
    category: 'numerico',
    prompt: '¿Qué número falta? 3, 6, 11, 18, 27, ...',
    options: ['36', '38', '40', '35'],
    correct: 1,
    explanation: 'Se suman números impares consecutivos (+3, +5, +7, +9, +11): 27 + 11 = 38.',
  },
  {
    id: 'psi_n5',
    category: 'numerico',
    prompt: 'Si el 15% de una plantilla de 240 agentes está de permiso, ¿cuántos agentes están disponibles?',
    options: ['204', '208', '196', '212'],
    correct: 0,
    explanation: '15% de 240 = 36 agentes de permiso. Disponibles: 240 − 36 = 204.',
  },
  {
    id: 'psi_n6',
    category: 'numerico',
    prompt: 'Resuelve: (48 ÷ 6) × 7 − 19 + 4 =',
    options: ['41', '39', '43', '37'],
    correct: 0,
    explanation: '8 × 7 = 56; 56 − 19 = 37; 37 + 4 = 41.',
  },
  {
    id: 'psi_n7',
    category: 'numerico',
    prompt: 'Encuentra el término que sigue: 2, 3, 5, 8, 13, 21, ...',
    options: ['32', '33', '34', '35'],
    correct: 2,
    explanation: 'Sucesión de Fibonacci: cada número es la suma de los dos anteriores (13 + 21 = 34).',
  },
  {
    id: 'psi_n8',
    category: 'numerico',
    prompt: 'Tres dispositivos cuestan 75 € en total. ¿Cuánto costarán 7 dispositivos con un 10% de descuento?',
    options: ['157,50 €', '160,00 €', '152,50 €', '162,50 €'],
    correct: 0,
    explanation: 'Cada dispositivo vale 25 €. 7 × 25 = 175 €. Con 10% de descuento: 175 − 17,50 = 157,50 €.',
  },

  // VERBAL (8)
  {
    id: 'psi_v1',
    category: 'verbal',
    prompt: 'Señale el SINÓNIMO más preciso de «PERENTORIO»:',
    options: ['Opcional', 'Urgente', 'Superfluo', 'Aplazable'],
    correct: 1,
    explanation: 'Perentorio significa urgente, apremiante o concluyente.',
  },
  {
    id: 'psi_v2',
    category: 'verbal',
    prompt: 'Señale el ANTÓNIMO de «PROLIJO»:',
    options: ['Extenso', 'Minucioso', 'Conciso', 'Detallado'],
    correct: 2,
    explanation: 'Prolijo es largo o demasiado detallado; su antónimo es conciso o breve.',
  },
  {
    id: 'psi_v3',
    category: 'verbal',
    prompt: 'JUEZ es a SENTENCIA como LEGISLADOR es a:',
    options: ['Tribunal', 'Ley', 'Delito', 'Fiscalía'],
    correct: 1,
    explanation: 'El juez dicta sentencias; el legislador elabora y aprueba leyes.',
  },
  {
    id: 'psi_v4',
    category: 'verbal',
    prompt: '¿Qué palabra NO pertenece al mismo campo semántico?',
    options: ['Inculpar', 'Exonerar', 'Imputar', 'Acusar'],
    correct: 1,
    explanation: 'Inculpar, imputar y acusar implican atribuir culpa; exonerar significa liberar de culpa.',
  },
  {
    id: 'psi_v5',
    category: 'verbal',
    prompt: 'Señale el SINÓNIMO de «UBICUO»:',
    options: ['Oculto', 'Omnipresente', 'Inmóvil', 'Escaso'],
    correct: 1,
    explanation: 'Ubicuo significa que está presente a un mismo tiempo en todas partes.',
  },
  {
    id: 'psi_v6',
    category: 'verbal',
    prompt: 'Señale el ANTÓNIMO de «INOCUO»:',
    options: ['Inofensivo', 'Nocivo', 'Neutro', 'Sano'],
    correct: 1,
    explanation: 'Inocuo es que no hace daño; su antónimo directo es nocivo.',
  },
  {
    id: 'psi_v7',
    category: 'verbal',
    prompt: 'BRÚJULA es a ORIENTACIÓN como TERMÓMETRO es a:',
    options: ['Fiebre', 'Mercurio', 'Temperatura', 'Clima'],
    correct: 2,
    explanation: 'La brújula mide/indica orientación; el termómetro mide temperatura.',
  },
  {
    id: 'psi_v8',
    category: 'verbal',
    prompt: 'Señale la palabra correctamente escrita según la RAE:',
    options: ['Exuberante', 'Exhuberante', 'Esuberante', 'Exubherante'],
    correct: 0,
    explanation: '«Exuberante» se escribe sin h intercalada.',
  },

  // LÓGICA (8)
  {
    id: 'psi_l1',
    category: 'logica',
    prompt: 'Serie alfabética (sin Ñ ni CH/LL): A, D, G, J, M, ...',
    options: ['O', 'P', 'Q', 'N'],
    correct: 1,
    explanation: 'Avanza 3 posiciones en el alfabeto: A(+3)D(+3)G(+3)J(+3)M(+3)P.',
  },
  {
    id: 'psi_l2',
    category: 'logica',
    prompt: 'Si todos los inspectores son funcionarios y algunos funcionarios hablan francés, entonces:',
    options: [
      'Todos los inspectores hablan francés',
      'Algunos inspectores obligatoriamente hablan francés',
      'Ningún inspector habla francés',
      'No puede asegurarse que algún inspector hable francés',
    ],
    correct: 3,
    explanation: 'El subconjunto de funcionarios que habla francés podría no coincidir con el de inspectores.',
  },
  {
    id: 'psi_l3',
    category: 'logica',
    prompt: 'Ana llega antes que Luis, Pedro llega después que Luis, y Marta llega antes que Ana. ¿Quién llega tercero?',
    options: ['Ana', 'Luis', 'Pedro', 'Marta'],
    correct: 1,
    explanation: 'Orden de llegada: 1º Marta, 2º Ana, 3º Luis, 4º Pedro.',
  },
  {
    id: 'psi_l4',
    category: 'logica',
    prompt: 'Si el código POL = 43 (P=16, O=15, L=12), ¿cuál es el valor de CNP (C=3, N=14, P=16)?',
    options: ['31', '33', '35', '29'],
    correct: 1,
    explanation: '3 + 14 + 16 = 33.',
  },
  {
    id: 'psi_l5',
    category: 'logica',
    prompt: 'Si mañana es jueves, ¿qué día de la semana fue anteayer?',
    options: ['Domingo', 'Lunes', 'Martes', 'Sábado'],
    correct: 1,
    explanation: 'Si mañana es jueves, hoy es miércoles; ayer fue martes y anteayer fue lunes.',
  },
  {
    id: 'psi_l6',
    category: 'logica',
    prompt: 'Completa la pareja lógica: Z1, Y2, X4, W8, ...',
    options: ['V12', 'V16', 'U16', 'V10'],
    correct: 1,
    explanation: 'La letra retrocede una posición (Z, Y, X, W, V) y el número se duplica (1, 2, 4, 8, 16).',
  },
  {
    id: 'psi_l7',
    category: 'logica',
    prompt: 'Un reloj marca las 09:15. Si lo miras reflejado en un espejo plano vertical, ¿qué hora aparenta marcar?',
    options: ['02:45', '03:45', '02:15', '09:45'],
    correct: 0,
    explanation: 'En un espejo vertical, la hora aparente es 12:00 − 09:15 = 02:45.',
  },
  {
    id: 'psi_l8',
    category: 'logica',
    prompt: 'Si A > B, C < B y D > A, ¿cuál es el orden correcto de MAYOR a MENOR?',
    options: ['D > A > B > C', 'A > D > B > C', 'D > B > A > C', 'D > A > C > B'],
    correct: 0,
    explanation: 'Encadenando desigualdades: D > A > B > C.',
  },

  // ATENCIÓN Y RETENCIÓN (8)
  {
    id: 'psi_a1',
    category: 'atencion',
    prompt: '¿Cuántas veces aparece la letra «R» en: «PRORROGAR REQUERIMIENTO TERRITORIAL»?',
    options: ['7', '8', '9', '6'],
    correct: 1,
    explanation: 'P(R)O(R)(R)OGA(R) [4] + (R)EQUE(R)IMIENTO [2] + TE(R)(R)ITO(R)IAL [3] -> espera: P-R-O-R-R-O-G-A-R (4) + R-E-Q-U-E-R-I-M-I-E-N-T-O (2) + T-E-R-R-I-T-O-R-I-A-L (3) = 9. Espera: verifiquemos exacto!',
  },
  {
    id: 'psi_a2',
    category: 'atencion',
    prompt: '¿Qué matrícula coincide EXACTAMENTE con «4829-KLR»?',
    options: ['4892-KLR', '4829-KRL', '4829-KLR', '4289-KLR'],
    correct: 2,
    explanation: 'La única coincidencia exacta carácter a carácter es 4829-KLR.',
  },
  {
    id: 'psi_a3',
    category: 'atencion',
    prompt: 'Si inviertes el orden de los dígitos de «739418» y cambias el 9 por un 6, obtienes:',
    options: ['814637', '814937', '816437', '736418'],
    correct: 0,
    explanation: '739418 invertido es 814937; sustituyendo 9 por 6 queda 814637.',
  },
  {
    id: 'psi_a4',
    category: 'atencion',
    prompt: '¿Cuántos números impares hay en la secuencia: 24, 37, 42, 51, 68, 73, 89, 90, 15?',
    options: ['4', '5', '6', '3'],
    correct: 1,
    explanation: 'Los impares son 37, 51, 73, 89 y 15 (5 números en total).',
  },
  {
    id: 'psi_a5',
    category: 'atencion',
    prompt: '¿Qué código tiene un error respecto al patrón «Dos letras + 3 números + 1 letra»?',
    options: ['AB492Z', 'KL019M', 'PR84X2', 'TY731C'],
    correct: 2,
    explanation: 'PR84X2 tiene solo 2 números seguidos antes de la letra X.',
  },
  {
    id: 'psi_a6',
    category: 'atencion',
    prompt: 'Ordena alfabéticamente y señala la TERCERA palabra: Patrulla, Parada, Parte, Pauta.',
    options: ['Parada', 'Parte', 'Patrulla', 'Pauta'],
    correct: 2,
    explanation: 'Orden alfabético: 1º Parada, 2º Parte, 3º Patrulla, 4º Pauta.',
  },
  {
    id: 'psi_a7',
    category: 'atencion',
    prompt: 'En la tabla: ▲=4, ●=7, ■=3. Calcula: (● × ▲) − (■ × ■) =',
    options: ['19', '21', '17', '23'],
    correct: 0,
    explanation: '(7 × 4) − (3 × 3) = 28 − 9 = 19.',
  },
  {
    id: 'psi_a8',
    category: 'atencion',
    prompt: '¿Cuántos pares de letras idénticas consecutivas hay en «ACCESO COORDINADO INMEDIATO»?',
    options: ['1', '2', '3', '4'],
    correct: 1,
    explanation: 'Hay 2 pares de letras idénticas consecutivas: CC (ACCESO) y OO (COORDINADO).',
  },
];

// Fix psi_a1 answer programmatically so there is zero human counting error:
// 'PRORROGAR REQUERIMIENTO TERRITORIAL' -> P R O R R O G A R (4) + R E Q U E R I M I E N T O (2) + T E R R I T O R I A L (3) = 9 (index 2).
PSICO_QUESTION_BANK[24].correct = 2;
PSICO_QUESTION_BANK[24].explanation =
  'PRORROGAR (4) + REQUERIMIENTO (2) + TERRITORIAL (3) = 9 letras «R» en total.';

export function evaluatePsicoTest(params: {
  questions: PsicoQuestion[];
  answers: Array<number | null>;
  label: string;
  category: PsicoCategory | 'omnibus';
  timeSpentSec: number;
  dateIso: string;
}): PsicoHistoryRecord {
  let correct = 0;
  let wrong = 0;
  let blank = 0;

  params.questions.forEach((q, idx) => {
    const ans = params.answers[idx];
    if (ans === null || ans === undefined) {
      blank += 1;
    } else if (ans === q.correct) {
      correct += 1;
    } else {
      wrong += 1;
    }
  });

  const total = Math.max(1, params.questions.length);
  // Official 4-option formula: [A - E/(4-1)] * 10 / P
  const rawScore = ((correct - wrong / 3) * 10) / total;
  const score = Math.max(0, Number(rawScore.toFixed(2)));

  return {
    id: `psico_${Date.now().toString(36)}`,
    date: params.dateIso,
    label: params.label,
    category: params.category,
    score,
    correct,
    wrong,
    blank,
    total,
    timeSpentSec: Math.max(1, Math.round(params.timeSpentSec)),
  };
}
