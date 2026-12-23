import type { StudyBlockId, StudyQuestion, TemarioItem } from "../types/study";

export const DEFAULT_CUTOFF = 7.05;

export const UNCLASSIFIED_TOPIC_NUMBER = 0;
export const UNCLASSIFIED_TOPIC_NAME = "Sin clasificar / Revisar";

export const BLOQUE_INFO: Record<
  StudyBlockId,
  { name: string; short: string; range: string; weight: number }
> = {
  A: { name: "Bloque A · Ciencias Jurídicas", short: "Jurídicas", range: "Temas 1 – 26", weight: 0.6 },
  B: { name: "Bloque B · Ciencias Sociales", short: "Sociales", range: "Temas 27 – 35", weight: 0.2 },
  C: { name: "Bloque C · Técnico-Científicas", short: "Técnico-Científicas", range: "Temas 36 – 45", weight: 0.2 },
};

export const TEMARIO: TemarioItem[] = [
  {
    "num": 1,
    "bloque": "A",
    "titulo": "El Derecho. Norma jurídica, nacionalidad y vecindad civil",
    "norm": "Código Civil (Arts. 1-28)"
  },
  {
    "num": 2,
    "bloque": "A",
    "titulo": "La Constitución Española (I): Principios, Derechos y Deberes",
    "norm": "CE 1978 (T. Preliminar y T. I)"
  },
  {
    "num": 3,
    "bloque": "A",
    "titulo": "La Constitución Española (II): Corona, Cortes, Gobierno y TC",
    "norm": "CE 1978 (Títulos II-X)"
  },
  {
    "num": 4,
    "bloque": "A",
    "titulo": "La Unión Europea: Instituciones, Fuentes y Espacio Schengen",
    "norm": "TUE, TFUE, Schengen"
  },
  {
    "num": 5,
    "bloque": "A",
    "titulo": "La Administración General del Estado (AGE)",
    "norm": "Ley 40/2015 y Ley 39/2015"
  },
  {
    "num": 6,
    "bloque": "A",
    "titulo": "Los Funcionarios Públicos: Clases, Derechos y Situaciones",
    "norm": "RDL 5/2015 (TREBEP)"
  },
  {
    "num": 7,
    "bloque": "A",
    "titulo": "El Ministerio del Interior: Estructura Orgánica y SES",
    "norm": "RD 207/2024"
  },
  {
    "num": 8,
    "bloque": "A",
    "titulo": "La Dirección General de la Policía: Estructura y Personal",
    "norm": "LO 9/2015, LO 4/2010, Orden INT/859/2023"
  },
  {
    "num": 9,
    "bloque": "A",
    "titulo": "Ley Orgánica 2/1986 de Fuerzas y Cuerpos de Seguridad",
    "norm": "LO 2/1986"
  },
  {
    "num": 10,
    "bloque": "A",
    "titulo": "Entrada, libre circulación y residencia ciudadanos UE y Extranjería I",
    "norm": "RD 240/2007, LO 4/2000, RD 1155/2024"
  },
  {
    "num": 11,
    "bloque": "A",
    "titulo": "Infracciones en materia de extranjería y régimen sancionador",
    "norm": "LO 4/2000 y RD 1155/2024"
  },
  {
    "num": 12,
    "bloque": "A",
    "titulo": "La Protección Internacional: Asilo y Protección Subsidiaria",
    "norm": "Ley 12/2009"
  },
  {
    "num": 13,
    "bloque": "A",
    "titulo": "Disposiciones generales en Seguridad Privada",
    "norm": "Ley 5/2014 y RD 2364/1994"
  },
  {
    "num": 14,
    "bloque": "A",
    "titulo": "Ley Orgánica 4/2015 de Protección de la Seguridad Ciudadana",
    "norm": "LO 4/2015"
  },
  {
    "num": 15,
    "bloque": "A",
    "titulo": "Medidas para la protección de Infraestructuras Críticas",
    "norm": "Ley 8/2011 y RD 704/2011"
  },
  {
    "num": 16,
    "bloque": "A",
    "titulo": "Derecho Penal (I): Principios, Infracción, Dolo y Circunstancias",
    "norm": "Código Penal (Libro I)"
  },
  {
    "num": 17,
    "bloque": "A",
    "titulo": "Derecho Penal (II): Homicidio, Lesiones y Libertad",
    "norm": "CP (Arts. 138-177)"
  },
  {
    "num": 18,
    "bloque": "A",
    "titulo": "Derecho Penal (III): Patrimonio y Orden Socioeconómico",
    "norm": "CP (Arts. 234-267)"
  },
  {
    "num": 19,
    "bloque": "A",
    "titulo": "Derecho Penal (IV): Orden Público y Atentado",
    "norm": "CP (Arts. 544-562)"
  },
  {
    "num": 20,
    "bloque": "A",
    "titulo": "Delitos Informáticos y Cibercriminalidad en el CP",
    "norm": "CP (Arts. 197 bis, 248, 264)"
  },
  {
    "num": 21,
    "bloque": "A",
    "titulo": "Derecho Procesal Penal: Detención, Habeas Corpus y Registro",
    "norm": "LECrim, LO 6/1984, Inst. SES 1/2024"
  },
  {
    "num": 22,
    "bloque": "A",
    "titulo": "Estatuto de la Víctima del Delito",
    "norm": "Ley 4/2015"
  },
  {
    "num": 23,
    "bloque": "A",
    "titulo": "Violencia de Género, Igualdad y Sistema VioGén-2",
    "norm": "LO 1/2004, Ley 4/2023, Inst. SES 1/2025"
  },
  {
    "num": 24,
    "bloque": "A",
    "titulo": "Introducción a la Prevención de Riesgos Laborales (PRL)",
    "norm": "Ley 31/1995"
  },
  {
    "num": 25,
    "bloque": "A",
    "titulo": "Marco normativo de PRL en la Policía Nacional",
    "norm": "RD 2/2006 y RD 67/2010"
  },
  {
    "num": 26,
    "bloque": "A",
    "titulo": "Protección de Datos Personales y Ámbito Policial",
    "norm": "RGPD, LO 3/2018, LO 7/2021"
  },
  {
    "num": 27,
    "bloque": "B",
    "titulo": "Derechos Humanos: DUDH, CEDH y Prevención de la Tortura",
    "norm": "DUDH 1948, CEDH 1950, OPCAT"
  },
  {
    "num": 28,
    "bloque": "B",
    "titulo": "Globalización y Antiglobalización",
    "norm": "Sociología Internacional"
  },
  {
    "num": 29,
    "bloque": "B",
    "titulo": "Actitudes y Valores Sociales: Prejuicios y Estereotipos",
    "norm": "Psicología Social"
  },
  {
    "num": 30,
    "bloque": "B",
    "titulo": "Principios Éticos y Delitos de Odio",
    "norm": "Art. 510 CP y Código Europeo Ética"
  },
  {
    "num": 31,
    "bloque": "B",
    "titulo": "Inmigración: Movimientos Migratorios e Integración",
    "norm": "Sociología de las Migraciones"
  },
  {
    "num": 32,
    "bloque": "B",
    "titulo": "Geografía Humana y Demografía",
    "norm": "Indicadores Demográficos"
  },
  {
    "num": 33,
    "bloque": "B",
    "titulo": "La Seguridad: Teorías Criminológicas y Delincuencia",
    "norm": "Criminología Aplicada"
  },
  {
    "num": 34,
    "bloque": "B",
    "titulo": "Drogodependencias: Clasificación, Efectos y Prevención",
    "norm": "OMS / PNSD"
  },
  {
    "num": 35,
    "bloque": "B",
    "titulo": "Desarrollo Sostenible y Agenda 2030",
    "norm": "Informe Brundtland / ODS"
  },
  {
    "num": 36,
    "bloque": "C",
    "titulo": "Gramática de la Lengua Española",
    "norm": "NGLE (RAE)"
  },
  {
    "num": 37,
    "bloque": "C",
    "titulo": "Ortografía de la Lengua Española",
    "norm": "OLE 2010 y DLE (RAE)"
  },
  {
    "num": 38,
    "bloque": "C",
    "titulo": "Sistemas Operativos: Arquitectura y Procesos",
    "norm": "Informática Básica"
  },
  {
    "num": 39,
    "bloque": "C",
    "titulo": "Redes Informáticas: Modelo OSI, TCP/IP y Protocolos",
    "norm": "Estándares IEEE / IETF"
  },
  {
    "num": 40,
    "bloque": "C",
    "titulo": "Inteligencia: Ciclo de Inteligencia y Fuentes OSINT",
    "norm": "Doctrina de Inteligencia"
  },
  {
    "num": 41,
    "bloque": "C",
    "titulo": "Ciberdelincuencia y Agentes de la Amenaza",
    "norm": "INCIBE / CCN-CERT"
  },
  {
    "num": 42,
    "bloque": "C",
    "titulo": "Origen de las Armas de Fuego y Reglamento de Armas",
    "norm": "RD 137/1993 y RD 726/2020"
  },
  {
    "num": 43,
    "bloque": "C",
    "titulo": "El Vehículo Prioritario: Facultades y Señal V-1",
    "norm": "RDL 6/2015 y RD 1428/2003"
  },
  {
    "num": 44,
    "bloque": "C",
    "titulo": "Seguridad en la Conducción de Vehículos Prioritarios",
    "norm": "Seguridad Activa, Pasiva y ADAS"
  },
  {
    "num": 45,
    "bloque": "C",
    "titulo": "PRL en Seguridad Vial",
    "norm": "Factor Humano, Vía y Vehículo"
  }
];

export interface CanonicalTopicEntry {
  topicNumber: number;
  topicName: string;
  bloque: StudyBlockId;
  blockLabel: "Jurídicas" | "Sociales" | "Técnico-Científicas";
  norm: string;
}

export const CANONICAL_TOPICS: readonly CanonicalTopicEntry[] = TEMARIO.map((item) => ({
  topicNumber: item.num,
  topicName: item.titulo,
  bloque: item.bloque,
  blockLabel:
    item.bloque === "A"
      ? "Jurídicas"
      : item.bloque === "B"
        ? "Sociales"
        : "Técnico-Científicas",
  norm: item.norm,
}));

const TOPIC_BY_NUMBER = new Map<number, CanonicalTopicEntry>(
  CANONICAL_TOPICS.map((entry) => [entry.topicNumber, entry])
);

export function isValidTopicNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 45;
}

export function getCanonicalTopicEntry(topicNumber: number | null | undefined): CanonicalTopicEntry | null {
  if (!isValidTopicNumber(topicNumber)) return null;
  return TOPIC_BY_NUMBER.get(topicNumber) ?? null;
}

export function getCanonicalTopicName(topicNumber: number | null | undefined): string {
  const entry = getCanonicalTopicEntry(topicNumber);
  return entry ? entry.topicName : UNCLASSIFIED_TOPIC_NAME;
}

export function getCanonicalTopicBlock(topicNumber: number | null | undefined): StudyBlockId | null {
  if (!isValidTopicNumber(topicNumber)) return null;
  if (topicNumber <= 26) return "A";
  if (topicNumber <= 35) return "B";
  return "C";
}

/**
 * Extracts an exact topic number (1..45, or 0 for explicit unclassified) from numbers or legacy strings
 * like "Tema 4: La Unión Europea", "T14", "Tema 10", or "22".
 * Uses strict word-boundary regex so "Tema 1" NEVER collides with 10..19 and invalid values NEVER default to 1.
 */
export function extractExactTopicNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;

  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || !Number.isInteger(raw)) return null;
    if (raw === 0) return 0;
    return raw >= 1 && raw <= 45 ? raw : null;
  }

  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Explicit numeric string: "0", "4", "04", "22"
  const pureNum = trimmed.match(/^0*(\d{1,2})$/);
  if (pureNum) {
    const n = Number(pureNum[1]);
    if (n === 0) return 0;
    return n >= 1 && n <= 45 ? n : null;
  }

  // Explicit "Tema N" anywhere with strict word boundaries
  const temaMatch = trimmed.match(/\btema\s*(?:n[º°.]?\s*)?0*(\d{1,2})\b/i);
  if (temaMatch) {
    const n = Number(temaMatch[1]);
    return n >= 1 && n <= 45 ? n : null;
  }

  // Leading "T14", "T.14", "14 - ...", "14: ..." with strict word boundary
  const leadingMatch = trimmed.match(/^t?\.?\s*0*(\d{1,2})\b/i);
  if (leadingMatch) {
    const n = Number(leadingMatch[1]);
    return n >= 1 && n <= 45 ? n : null;
  }

  return null;
}

/**
 * Priority 1 extractor: detects an explicit topic label embedded in a document, header,
 * answer key, or question metadata (e.g. "Tema 22: Estatuto de la víctima", "[Tema 14]", "T25 · PRL").
 */
export function extractExplicitTopicTagFromText(text: string): number | null {
  const clean = String(text || "").trim();
  if (!clean) return null;

  const patterns = [
    /\btema\s*(?:n[º°.]?\s*)?0*(\d{1,2})\b(?:\s*[:.\-–—·]|$|\s+[A-ZÁÉÍÓÚÑ])/i,
    /\btema\s*(?:n[º°.]?\s*)?0*(\d{1,2})\b/i,
    /(?:^|[\s[(|])t\.?\s*0*(\d{1,2})\s*(?:[:.\-–—·\]|)])/i,
  ];

  for (const re of patterns) {
    const m = clean.match(re);
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n >= 1 && n <= 45) {
        return n;
      }
    }
  }
  return null;
}

/**
 * Banco embebido vaciado a 0 preguntas (Schema v2).
 * El usuario arranca limpio e importa sus propias preguntas verificadas.
 */
export const BASE_QUESTIONS: StudyQuestion[] = [];
